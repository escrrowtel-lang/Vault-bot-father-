'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBinancePay } = require('../src/binancePay');
const { PaymentError } = require('../src/core');

function fakeFetch(handler) {
  return async (url, opts) => handler(url, opts);
}

test('createBinancePay: configured() reflects whether credentials are present', () => {
  assert.equal(createBinancePay({ apiKey: '', apiSecret: '' }).configured(), false);
  assert.equal(createBinancePay({ apiKey: 'k', apiSecret: 's' }).configured(), true);
});

test('fetchPayTransactions: signs the request and returns the row list on success', async () => {
  let seenUrl = null;
  let seenHeaders = null;
  const pay = createBinancePay({
    apiKey: 'my-key',
    apiSecret: 'my-secret',
    baseUrl: 'https://api.binance.com',
    fetchImpl: fakeFetch(async (url, opts) => {
      seenUrl = String(url);
      seenHeaders = opts.headers;
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: '000000', data: [{ orderId: '1', amount: '5.00' }] }),
      };
    }),
  });

  const rows = await pay.fetchPayTransactions(1000, 2000);
  assert.deepEqual(rows, [{ orderId: '1', amount: '5.00' }]);
  assert.match(seenUrl, /^https:\/\/api\.binance\.com\/sapi\/v1\/pay\/transactions\?/);
  assert.match(seenUrl, /signature=[0-9a-f]{64}$/);
  assert.equal(seenHeaders['X-MBX-APIKEY'], 'my-key');
});

test('fetchPayTransactions: rejects when Binance reports a non-success code', async () => {
  const pay = createBinancePay({
    apiKey: 'k',
    apiSecret: 's',
    fetchImpl: fakeFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: '400002', msg: 'bad signature', success: false }),
    })),
  });
  await assert.rejects(() => pay.fetchPayTransactions(0, 1), PaymentError);
});

test('fetchPayTransactions: rejects on a non-200 HTTP response', async () => {
  const pay = createBinancePay({
    apiKey: 'k',
    apiSecret: 's',
    fetchImpl: fakeFetch(async () => ({ ok: false, status: 418, json: async () => ({}) })),
  });
  await assert.rejects(() => pay.fetchPayTransactions(0, 1), PaymentError);
});

test('fetchPayTransactions: wraps a network failure as PaymentError instead of leaking it raw', async () => {
  const pay = createBinancePay({
    apiKey: 'k',
    apiSecret: 's',
    fetchImpl: fakeFetch(async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    }),
  });
  await assert.rejects(() => pay.fetchPayTransactions(0, 1), PaymentError);
});

test('fetchPayTransactions: filters out non-object rows in a malformed data array', async () => {
  const pay = createBinancePay({
    apiKey: 'k',
    apiSecret: 's',
    fetchImpl: fakeFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: '000000', data: [{ orderId: '1' }, null, 'junk', { orderId: '2' }] }),
    })),
  });
  const rows = await pay.fetchPayTransactions(0, 1);
  assert.deepEqual(rows, [{ orderId: '1' }, { orderId: '2' }]);
});
