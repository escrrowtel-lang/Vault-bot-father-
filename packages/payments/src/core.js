'use strict';

// Dependency-free payment verification helpers: UPI "payment received" email parsing,
// Binance Pay request signing and transaction matching. No I/O anywhere in this file, so
// every function is unit-testable without a mailbox, Binance, or a database.
//
// Ported from a working reference implementation (a UPI app's payment-notification emails,
// e.g. FamApp/GPay style, and Binance Pay's signed "Get Pay Trade History" API). Amounts are
// kept as integer paise/cents throughout (matching this project's catalog/commerce convention)
// rather than floating-point rupees or USDT, so two amounts are never compared as floats.

const crypto = require('node:crypto');

class DepositError extends Error {
  /** Safe to show to the customer verbatim. */
  constructor(message) {
    super(message);
    this.name = 'DepositError';
  }
}

class PaymentError extends Error {
  /** Provider/infrastructure problem. Log it; never show it to a customer verbatim. */
  constructor(message) {
    super(message);
    this.name = 'PaymentError';
  }
}

// ---- UPI "payment received" email ----

const UPI_AMOUNT_RE = /received\s*\u20b9\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;
const UPI_AMOUNT_ANY_RE = /\u20b9\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/;
const UPI_TXN_RE =
  /(?:Transaction\s*ID|Txn\s*ID|Transaction\s*(?:No|Number|Ref(?:erence)?)|UPI\s*Ref(?:erence)?(?:\s*(?:No|Number))?|Ref(?:erence)?\s*(?:No|Number|ID)|Order\s*ID)\s*\.?\s*[:\-#]?\s*([A-Za-z0-9]{6,40})/i;
const UPI_UTR_RE = /\bUTR\b\s*(?:no\.?|number|ref(?:erence)?)?\s*[:\-]?\s*([A-Za-z0-9]{8,40})/i;

/**
 * Parses a UPI app's "payment received" notification email. Only the amount and a
 * transaction identifier are read; nothing else from the email is kept or returned.
 * @returns {{amountPaise: number, txn: string, utr: string|null}|null} null when this
 *   email is not a payment-received notice (wrong format, or no identifiable amount/ref).
 */
function parseUpiEmail(subject, body) {
  const s = subject || '';
  const b = body || '';
  const amountMatch = UPI_AMOUNT_RE.exec(`${s}\n${b}`) || UPI_AMOUNT_ANY_RE.exec(s);
  const txnMatch = UPI_TXN_RE.exec(b);
  const utrMatch = UPI_UTR_RE.exec(b);
  if (!txnMatch && !utrMatch) return null;
  if (!amountMatch) return null;
  const rupees = Number.parseFloat(amountMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(rupees) || rupees <= 0) return null;
  const amountPaise = Math.round(rupees * 100);
  const utr = utrMatch ? utrMatch[1].toUpperCase() : null;
  const txn = txnMatch ? txnMatch[1].toUpperCase() : utr;
  return { amountPaise, txn, utr };
}

/**
 * The From header must contain the configured sender keyword AND the receiving mail
 * server must have verified DKIM. A plain From header can be forged by anyone; a DKIM
 * pass cannot.
 */
function senderOk(fromHeader, authResults, keyword) {
  const kw = (keyword || '').trim().toLowerCase();
  if (!kw) return false;
  return (fromHeader || '').toLowerCase().includes(kw) && (authResults || '').toLowerCase().includes('dkim=pass');
}

// ---- Binance Pay ----

const PAY_ORDER_TYPES = ['PAY', 'C2C'];

/** HMAC-SHA256 over a Binance query string, uppercase-agnostic lowercase hex (Binance accepts either case). */
function signBinanceQuery(secret, query) {
  return crypto.createHmac('sha256', secret).update(query).digest('hex');
}

/**
 * The customer sends only the Binance transaction ID — the transaction itself (looked up
 * in the shop's own Pay history) is the proof. An old two-part message
 * ("<their Binance ID> <transaction ID>") is still accepted; the first part is informational
 * only and not required to match.
 * @returns {{payer: string, txn: string}}
 */
function parseBinanceSubmission(text) {
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (![1, 2].includes(parts.length) || !parts.every((p) => /^\d+$/.test(p))) {
    throw new DepositError('Send the Binance transaction ID, for example: 987654321012345678');
  }
  const [payer, txn] = parts.length === 1 ? ['', parts[0]] : parts;
  if (txn.length < 6 || txn.length > 40) {
    throw new DepositError("That doesn't look like a Binance transaction ID.");
  }
  return { payer, txn };
}

/**
 * Checks one row from Binance's Pay transaction history against a deposit. Every field must
 * match: order type, currency, amount, the shop's own Binance Pay ID as receiver, and the
 * transaction must not predate the deposit request.
 * @param {object} tx one row from GET /sapi/v1/pay/transactions
 * @param {{expectedUsdtCents: number, payerId?: string, payId: string, notBeforeMs: number}} opts
 * @returns {string|null} null when it matches, otherwise the reason it does not.
 */
function checkBinancePayTransaction(tx, { expectedUsdtCents, payerId, payId, notBeforeMs }) {
  if (!PAY_ORDER_TYPES.includes(String(tx.orderType || ''))) {
    return 'This transaction is not a payment to the shop.';
  }
  if (String(tx.currency || '').toUpperCase() !== 'USDT') {
    return 'The transaction is not in USDT.';
  }
  const received = Number.parseFloat(tx.amount);
  if (!Number.isFinite(received) || received <= 0) return 'The transaction amount could not be read.';
  if (Math.round(received * 100) !== expectedUsdtCents) {
    return 'The transaction amount does not match this deposit.';
  }
  if (payerId && String((tx.payerInfo || {}).binanceId || '') !== payerId) {
    return 'The sending Binance ID does not match the transaction.';
  }
  if (String((tx.receiverInfo || {}).binanceId || '') !== payId) {
    return "The payment was not sent to the shop's Binance Pay ID.";
  }
  const ts = Number.parseInt(tx.transactionTime, 10);
  if (!Number.isFinite(ts)) return 'The transaction time could not be read.';
  if (ts < notBeforeMs) return 'This transaction is older than your deposit request.';
  return null;
}

module.exports = {
  DepositError,
  PaymentError,
  parseUpiEmail,
  senderOk,
  signBinanceQuery,
  parseBinanceSubmission,
  checkBinancePayTransaction,
  PAY_ORDER_TYPES,
};
