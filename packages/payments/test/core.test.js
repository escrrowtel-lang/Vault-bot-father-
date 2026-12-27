'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseUpiEmail,
  senderOk,
  signBinanceQuery,
  parseBinanceSubmission,
  checkBinancePayTransaction,
  DepositError,
} = require('../src/core');

test('parseUpiEmail: reads amount and transaction id from a real-shaped notice', () => {
  const subject = 'Payment received';
  const body = 'You have received \u20b9500.00 from a customer.\nTransaction ID: ABC123XYZ999\nUTR number: 310987654321';
  const parsed = parseUpiEmail(subject, body);
  assert.deepEqual(parsed, { amountPaise: 50000, txn: 'ABC123XYZ999', utr: '310987654321' });
});

test('parseUpiEmail: a UTR alone identifies the payment when no separate Transaction ID is present', () => {
  const body = 'Received \u20b91,234.50.\nUTR: 410000000099';
  const parsed = parseUpiEmail('Payment received', body);
  assert.deepEqual(parsed, { amountPaise: 123450, txn: '410000000099', utr: '410000000099' });
});

test('parseUpiEmail: returns null for an unrelated email', () => {
  assert.equal(parseUpiEmail('Weekly newsletter', 'Check out our new features!'), null);
});

test('parseUpiEmail: returns null when there is a reference but no readable amount', () => {
  assert.equal(parseUpiEmail('Update', 'Transaction ID: ABC123XYZ999, status pending'), null);
});

test('parseUpiEmail: rejects a zero or unparsable amount', () => {
  assert.equal(parseUpiEmail('Payment received', 'Received \u20b90.00.\nTransaction ID: ABC123XYZ999'), null);
});

test('senderOk: requires both the sender keyword and a DKIM pass', () => {
  assert.equal(senderOk('FamApp <noreply@famapp.in>', 'dkim=pass header.i=@famapp.in', 'famapp'), true);
  assert.equal(senderOk('FamApp <noreply@famapp.in>', 'dkim=fail header.i=@famapp.in', 'famapp'), false);
  assert.equal(senderOk('Someone Else <x@example.com>', 'dkim=pass', 'famapp'), false);
  assert.equal(senderOk('FamApp <noreply@famapp.in>', 'dkim=pass', ''), false);
});

test('signBinanceQuery: deterministic HMAC-SHA256 hex', () => {
  const sig = signBinanceQuery('topsecret', 'startTime=1&endTime=2');
  assert.match(sig, /^[0-9a-f]{64}$/);
  assert.equal(sig, signBinanceQuery('topsecret', 'startTime=1&endTime=2'));
  assert.notEqual(sig, signBinanceQuery('different', 'startTime=1&endTime=2'));
});

test('parseBinanceSubmission: accepts a bare transaction id, and the legacy two-part form', () => {
  assert.deepEqual(parseBinanceSubmission('987654321012345678'), { payer: '', txn: '987654321012345678' });
  assert.deepEqual(parseBinanceSubmission('123456789 987654321012345678'), { payer: '123456789', txn: '987654321012345678' });
});

test('parseBinanceSubmission: rejects non-numeric or malformed input', () => {
  assert.throws(() => parseBinanceSubmission('not-a-number'), DepositError);
  assert.throws(() => parseBinanceSubmission('1 2 3'), DepositError);
  assert.throws(() => parseBinanceSubmission('123'), DepositError);
  assert.throws(() => parseBinanceSubmission(''), DepositError);
});

function sampleTx(overrides = {}) {
  return {
    orderType: 'PAY',
    currency: 'USDT',
    amount: '5.00',
    payerInfo: { binanceId: '111222333' },
    receiverInfo: { binanceId: '999888777' },
    transactionTime: 1_700_000_100_000,
    ...overrides,
  };
}

test('checkBinancePayTransaction: matches when every field lines up', () => {
  const reason = checkBinancePayTransaction(sampleTx(), {
    expectedUsdtCents: 500,
    payerId: '111222333',
    payId: '999888777',
    notBeforeMs: 1_700_000_000_000,
  });
  assert.equal(reason, null);
});

test('checkBinancePayTransaction: payer id is optional (not every customer sends it)', () => {
  const reason = checkBinancePayTransaction(sampleTx(), {
    expectedUsdtCents: 500,
    payerId: '',
    payId: '999888777',
    notBeforeMs: 1_700_000_000_000,
  });
  assert.equal(reason, null);
});

test('checkBinancePayTransaction: rejects a mismatched amount, receiver, order type or stale transaction', () => {
  assert.match(
    checkBinancePayTransaction(sampleTx({ amount: '4.99' }), { expectedUsdtCents: 500, payId: '999888777', notBeforeMs: 0 }),
    /amount does not match/,
  );
  assert.match(
    checkBinancePayTransaction(sampleTx({ receiverInfo: { binanceId: 'someone-else' } }), {
      expectedUsdtCents: 500, payId: '999888777', notBeforeMs: 0,
    }),
    /not sent to the shop/,
  );
  assert.match(
    checkBinancePayTransaction(sampleTx({ orderType: 'OTHER' }), { expectedUsdtCents: 500, payId: '999888777', notBeforeMs: 0 }),
    /not a payment to the shop/,
  );
  assert.match(
    checkBinancePayTransaction(sampleTx({ transactionTime: 100 }), {
      expectedUsdtCents: 500, payId: '999888777', notBeforeMs: 1_700_000_000_000,
    }),
    /older than your deposit/,
  );
});
