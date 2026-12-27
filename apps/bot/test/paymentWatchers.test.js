'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPaymentWatchers } = require('../src/paymentWatchers');

function fakeCommerce(initialOrders = []) {
  const purchases = new Map(initialOrders.map((o) => [o.id, { ...o }]));
  const paidIds = [];
  return {
    listOpenOrders: () => [...purchases.values()].filter((o) => o.status === 'awaiting_payment').map((o) => ({ ...o })),
    getPurchase: (id) => (purchases.has(id) ? { ...purchases.get(id) } : null),
    markPaid: (id) => {
      const p = purchases.get(id);
      if (!p || p.status !== 'awaiting_payment') throw new Error('not open');
      p.status = 'paid';
      paidIds.push(id);
      return { purchase: { ...p }, licence: { id: `lic-${id}`, expiresAt: null } };
    },
    paidIds,
  };
}

function order(overrides = {}) {
  return {
    id: 1,
    customerId: 'cust-1',
    planCode: 'basic',
    durationCode: '1m',
    amountPaise: 50000,
    payableAmountPaise: 50007,
    status: 'awaiting_payment',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

const baseConfig = () => ({
  upiId: null,
  upiMailHost: 'imap.gmail.com',
  upiMailUser: null,
  upiMailAppPassword: null,
  upiMailSender: 'famapp',
  binancePayId: null,
  binanceApiKey: null,
  binanceApiSecret: null,
  binanceApiBaseUrl: 'https://api.binance.com',
  inrPerUsdt: null,
});

test('upiConfigured / binanceConfigured reflect whether each method has everything it needs', () => {
  const commerce = fakeCommerce();
  const w1 = createPaymentWatchers({ config: baseConfig(), commerce });
  assert.equal(w1.upiConfigured, false);
  assert.equal(w1.binanceConfigured, false);

  const w2 = createPaymentWatchers({
    config: { ...baseConfig(), upiId: 'shop@upi', upiMailUser: 'a@b.com', upiMailAppPassword: 'x' },
    commerce,
  });
  assert.equal(w2.upiConfigured, true);

  const w3 = createPaymentWatchers({
    config: { ...baseConfig(), binancePayId: '999', binanceApiKey: 'k', binanceApiSecret: 's', inrPerUsdt: 90 },
    commerce,
  });
  assert.equal(w3.binanceConfigured, true);
});

test('UPI onPayment settles the one open order with a matching exact amount', async () => {
  const commerce = fakeCommerce([order({ id: 1, payableAmountPaise: 50007 })]);
  let capturedOnPayment;
  const notified = [];
  createPaymentWatchers({
    config: { ...baseConfig(), upiId: 'shop@upi', upiMailUser: 'a@b.com', upiMailAppPassword: 'x' },
    commerce,
    notifyPaid: (purchase, licence) => notified.push({ purchase, licence }),
    createWatcher: (opts) => {
      capturedOnPayment = opts.onPayment;
      return { configured: () => true, start: () => () => {} };
    },
  });

  await capturedOnPayment({ amountPaise: 50007, txn: 'ABC123XYZ999', utr: null });
  assert.deepEqual(commerce.paidIds, [1]);
  assert.equal(notified.length, 1);
  assert.equal(notified[0].purchase.id, 1);
});

test('UPI onPayment logs a warning and settles nothing when no order matches the amount', async () => {
  const commerce = fakeCommerce([order({ id: 1, payableAmountPaise: 50007 })]);
  let capturedOnPayment;
  const warnings = [];
  createPaymentWatchers({
    config: { ...baseConfig(), upiId: 'shop@upi', upiMailUser: 'a@b.com', upiMailAppPassword: 'x' },
    commerce,
    logger: { warn: (msg, meta) => warnings.push({ msg, meta }) },
    createWatcher: (opts) => {
      capturedOnPayment = opts.onPayment;
      return { configured: () => true, start: () => () => {} };
    },
  });

  await capturedOnPayment({ amountPaise: 99999, txn: 'X', utr: null });
  assert.deepEqual(commerce.paidIds, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].msg, /no matching open order/);
});

test('start(): a no-op when UPI is not configured, the real watcher start() otherwise', () => {
  const commerce = fakeCommerce();
  const w1 = createPaymentWatchers({ config: baseConfig(), commerce, createWatcher: () => ({ configured: () => false, start: () => { throw new Error('should not be called'); } }) });
  const stop1 = w1.start();
  assert.equal(typeof stop1, 'function');
  stop1(); // must not throw

  let started = false;
  const w2 = createPaymentWatchers({
    config: { ...baseConfig(), upiId: 'shop@upi', upiMailUser: 'a@b.com', upiMailAppPassword: 'x' },
    commerce,
    createWatcher: () => ({ configured: () => true, start: () => { started = true; return () => {}; } }),
  });
  w2.start();
  assert.equal(started, true);
});

test('submitBinanceTxn: refuses when Binance Pay is not configured', async () => {
  const commerce = fakeCommerce([order()]);
  const w = createPaymentWatchers({ config: baseConfig(), commerce });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, false);
  assert.match(res.reason, /not set up/);
});

function binanceConfig(overrides = {}) {
  return {
    ...baseConfig(),
    binancePayId: '999888777',
    binanceApiKey: 'k',
    binanceApiSecret: 's',
    inrPerUsdt: 90,
    ...overrides,
  };
}

test('submitBinanceTxn: refuses for an order that is not open', async () => {
  const commerce = fakeCommerce([order({ id: 1, status: 'paid' })]);
  const w = createPaymentWatchers({ config: binanceConfig(), commerce });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, false);
  assert.match(res.reason, /no longer open/);
});

test('submitBinanceTxn: refuses malformed submissions with the parser\'s own message', async () => {
  const commerce = fakeCommerce([order()]);
  const w = createPaymentWatchers({ config: binanceConfig(), commerce });
  const res = await w.submitBinanceTxn(1, 'not-a-number');
  assert.equal(res.ok, false);
  assert.match(res.reason, /Binance transaction ID/);
});

test('submitBinanceTxn: reports an unreachable Binance API without crashing', async () => {
  const commerce = fakeCommerce([order()]);
  const w = createPaymentWatchers({
    config: binanceConfig(),
    commerce,
    createBinancePay: () => ({
      configured: () => true,
      fetchPayTransactions: async () => {
        throw new Error('timeout');
      },
    }),
  });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, false);
  assert.match(res.reason, /Could not reach Binance/);
});

test('submitBinanceTxn: reports when the transaction id is not found in Binance history', async () => {
  const commerce = fakeCommerce([order()]);
  const w = createPaymentWatchers({
    config: binanceConfig(),
    commerce,
    createBinancePay: () => ({ configured: () => true, fetchPayTransactions: async () => [{ orderId: 'other-id' }] }),
  });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, false);
  assert.match(res.reason, /wasn't found yet/);
});

test('submitBinanceTxn: reports a field mismatch (e.g. wrong amount) without settling the order', async () => {
  const commerce = fakeCommerce([order({ id: 1, payableAmountPaise: 9000 })]); // 90 INR -> 1.00 USDT at rate 90
  const w = createPaymentWatchers({
    config: binanceConfig(),
    commerce,
    createBinancePay: () => ({
      configured: () => true,
      fetchPayTransactions: async () => [{
        orderId: '987654321012345678',
        orderType: 'PAY',
        currency: 'USDT',
        amount: '2.00', // wrong: order expects 1.00 USDT
        receiverInfo: { binanceId: '999888777' },
        transactionTime: Date.now(),
      }],
    }),
  });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, false);
  assert.match(res.reason, /amount does not match/);
  assert.deepEqual(commerce.paidIds, []);
});

test('submitBinanceTxn: settles the order and notifies on a full match', async () => {
  const commerce = fakeCommerce([order({ id: 1, payableAmountPaise: 9000 })]); // 1.00 USDT at rate 90
  const notified = [];
  const w = createPaymentWatchers({
    config: binanceConfig(),
    commerce,
    notifyPaid: (purchase, licence) => notified.push({ purchase, licence }),
    createBinancePay: () => ({
      configured: () => true,
      fetchPayTransactions: async () => [{
        orderId: '987654321012345678',
        orderType: 'PAY',
        currency: 'USDT',
        amount: '1.00',
        receiverInfo: { binanceId: '999888777' },
        transactionTime: Date.now(),
      }],
    }),
  });
  const res = await w.submitBinanceTxn(1, '987654321012345678');
  assert.equal(res.ok, true);
  assert.equal(res.purchase.status, 'paid');
  assert.deepEqual(commerce.paidIds, [1]);
  assert.equal(notified.length, 1);
});

test('usdtCentsFor: null without a conversion rate, otherwise converts INR paise to USDT cents', () => {
  const commerce = fakeCommerce();
  const w1 = createPaymentWatchers({ config: baseConfig(), commerce });
  assert.equal(w1.usdtCentsFor(order({ payableAmountPaise: 9000 })), null);

  const w2 = createPaymentWatchers({ config: binanceConfig({ inrPerUsdt: 90 }), commerce });
  assert.equal(w2.usdtCentsFor(order({ payableAmountPaise: 9000 })), 100); // 90 INR @ 90/USDT = 1.00 USDT = 100 cents
});
