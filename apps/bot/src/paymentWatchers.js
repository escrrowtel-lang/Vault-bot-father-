'use strict';

const payments = require('../../../packages/payments/src');

/**
 * Wires `packages/payments` into `commerce`:
 *  - an automatic UPI "payment received" email watcher that settles the matching open
 *    order the moment the owner's inbox gets the notice (no owner click needed);
 *  - a function to verify a customer-submitted Binance transaction id against the shop's
 *    own, signed Binance Pay history, and settle the order only when every field matches.
 * Either method is simply off (no watcher started, submissions refused with a plain
 * message) until its config is fully set — nothing here assumes both are configured.
 * @param {{
 *   config: {
 *     upiId: string|null, upiMailHost: string, upiMailUser: string|null,
 *     upiMailAppPassword: string|null, upiMailSender: string,
 *     binancePayId: string|null, binanceApiKey: string|null, binanceApiSecret: string|null,
 *     binanceApiBaseUrl: string, inrPerUsdt: number|null,
 *   },
 *   commerce: object,
 *   logger?: { warn?: Function, info?: Function },
 *   notifyPaid?: (purchase: object, licence: object) => (void|Promise<void>),
 *   createWatcher?: typeof payments.createUpiMailWatcher,
 *   createBinancePay?: typeof payments.createBinancePay,
 * }} deps
 */
function createPaymentWatchers({
  config,
  commerce,
  logger,
  notifyPaid,
  createWatcher = payments.createUpiMailWatcher,
  createBinancePay = payments.createBinancePay,
}) {
  const upiConfigured = Boolean(config.upiId && config.upiMailUser && config.upiMailAppPassword);
  const binanceConfigured = Boolean(
    config.binancePayId && config.binanceApiKey && config.binanceApiSecret && config.inrPerUsdt,
  );

  /** Finds the one open order whose exact payable amount matches, and settles it. */
  async function settleByAmount(amountPaise) {
    const order = commerce.listOpenOrders().find((o) => o.payableAmountPaise === amountPaise);
    if (!order) return null;
    const result = commerce.markPaid(order.id);
    if (notifyPaid) await notifyPaid(result.purchase, result.licence);
    return result;
  }

  const upiWatcher = createWatcher({
    host: config.upiMailHost,
    user: config.upiMailUser,
    appPassword: config.upiMailAppPassword,
    senderKeyword: config.upiMailSender,
    onPayment: async (parsed) => {
      try {
        const settled = await settleByAmount(parsed.amountPaise);
        if (!settled) {
          logger?.warn?.('upi payment received but no matching open order', { amountPaise: parsed.amountPaise });
        }
      } catch (err) {
        logger?.warn?.('upi auto-settle failed', { error: err.message });
      }
    },
    onError: (err) => logger?.warn?.('upi mail watcher error', { error: err.message }),
  });

  const binancePay = createBinancePay({
    apiKey: config.binanceApiKey,
    apiSecret: config.binanceApiSecret,
    baseUrl: config.binanceApiBaseUrl,
  });

  /** How much USDT (in cents) an order's INR amount is worth at the owner's set rate. */
  function usdtCentsFor(order) {
    if (!config.inrPerUsdt) return null;
    const usdt = order.payableAmountPaise / 100 / config.inrPerUsdt;
    return Math.round(usdt * 100);
  }

  /**
   * Verifies a customer-submitted Binance transaction id against the shop's own Pay
   * history and, only on a full match, settles the order.
   * @returns {Promise<{ok:true, purchase:object, licence:object}|{ok:false, reason:string}>}
   */
  async function submitBinanceTxn(orderId, text) {
    if (!binanceConfigured) return { ok: false, reason: 'Binance Pay is not set up yet. Ask the owner.' };
    const order = commerce.getPurchase(orderId);
    if (!order || order.status !== 'awaiting_payment') {
      return { ok: false, reason: 'That order is no longer open.' };
    }
    const expectedUsdtCents = usdtCentsFor(order);
    if (expectedUsdtCents === null) {
      return { ok: false, reason: 'Binance Pay is not set up yet. Ask the owner.' };
    }
    let submission;
    try {
      submission = payments.parseBinanceSubmission(text);
    } catch (err) {
      return { ok: false, reason: err.message };
    }
    const notBeforeMs = order.createdAt instanceof Date ? order.createdAt.getTime() : Date.now() - 24 * 60 * 60 * 1000;
    let rows;
    try {
      rows = await binancePay.fetchPayTransactions(notBeforeMs - 60_000, Date.now());
    } catch (err) {
      logger?.warn?.('binance history fetch failed', { error: err.message });
      return { ok: false, reason: 'Could not reach Binance right now. Please try again in a minute.' };
    }
    const tx = rows.find((r) => String(r.orderId || r.transactionId || '') === submission.txn);
    if (!tx) {
      return {
        ok: false,
        reason: "That transaction wasn't found yet. It can take a minute to show up — try again shortly.",
      };
    }
    const problem = payments.checkBinancePayTransaction(tx, {
      expectedUsdtCents,
      payerId: submission.payer,
      payId: config.binancePayId,
      notBeforeMs,
    });
    if (problem) return { ok: false, reason: problem };
    const result = commerce.markPaid(order.id);
    if (notifyPaid) await notifyPaid(result.purchase, result.licence);
    return { ok: true, ...result };
  }

  /** Starts the background UPI poll loop (no-op, returns a no-op stop, if not configured). */
  function start() {
    if (!upiConfigured) return () => {};
    return upiWatcher.start();
  }

  /** Owner diagnostic: tries the real IMAP login right now and says exactly why it fails. */
  function testUpiConnection() {
    return payments.testUpiMailConnection({
      host: config.upiMailHost,
      user: config.upiMailUser,
      appPassword: config.upiMailAppPassword,
    });
  }

  return {
    upiConfigured,
    binanceConfigured,
    upiId: config.upiId,
    binancePayId: config.binancePayId,
    usdtCentsFor,
    submitBinanceTxn,
    start,
    testUpiConnection,
  };
}

module.exports = { createPaymentWatchers };
