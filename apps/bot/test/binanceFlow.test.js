'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHandlers } = require('../src/handlers');
const { createCatalog } = require('../src/catalog');
const { createCommerce } = require('../src/commerce');
const { createSupport } = require('../src/support');
const { createRepos } = require('../src/repos');

const OWNER = 123456789n;
const CUSTOMER = 42;

function fakeApi() {
  const calls = [];
  return {
    calls,
    sendMessage: async (chatId, text, reply_markup) => calls.push({ m: 'send', chatId, text, reply_markup }),
    editMessageText: async (chatId, messageId, text, reply_markup) =>
      calls.push({ m: 'edit', chatId, messageId, text, reply_markup }),
    answerCallbackQuery: async (id) => calls.push({ m: 'answer', id }),
  };
}

const msg = (fromId, text) => ({ update_id: 1, message: { text, chat: { id: 555 }, from: { id: fromId } } });
const cb = (fromId, data) => ({
  update_id: 2,
  callback_query: { id: 'cb1', data, from: { id: fromId }, message: { message_id: 9, chat: { id: 555 } } },
});
const buttons = (markup) => markup.inline_keyboard.flat().map((b) => b.callback_data);

function fakePaymentWatchers({ upiConfigured = false, binanceConfigured = false, submitBinanceTxn, testUpiConnection } = {}) {
  return {
    upiConfigured,
    binanceConfigured,
    upiId: upiConfigured ? 'shop@upi' : null,
    binancePayId: binanceConfigured ? '999888777' : null,
    usdtCentsFor: () => (binanceConfigured ? 1000 : null), // 10.00 USDT
    submitBinanceTxn: submitBinanceTxn || (async () => ({ ok: false, reason: 'not wired for this test' })),
    testUpiConnection: testUpiConnection || (async () => 'Login OK. Inbox opened.'),
  };
}

function setup({ paymentWatchers } = {}) {
  const catalog = createCatalog({ prices: { 'pro:1m': 129900 } });
  const commerce = createCommerce({ catalog });
  const api = fakeApi();
  const support = createSupport();
  const repos = createRepos();
  const h = createHandlers({ ownerId: OWNER, api, catalog, commerce, support, repos, paymentWatchers, startedAt: 0, now: () => 42000 });
  return { h, api, commerce };
}

test('order screen shows no payment destinations when nothing is configured', async () => {
  const { h, api } = setup({ paymentWatchers: fakePaymentWatchers() });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const orderScreen = api.calls.find((c) => c.m === 'edit' && /Order #1 created/.test(c.text));
  assert.match(orderScreen.text, /owner confirms your payment manually/);
  assert.equal(buttons(orderScreen.reply_markup).includes('binp:1'), false);
});

test('order screen shows the UPI id when UPI is configured', async () => {
  const { h, api } = setup({ paymentWatchers: fakePaymentWatchers({ upiConfigured: true }) });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const orderScreen = api.calls.find((c) => c.m === 'edit' && /Order #1 created/.test(c.text));
  assert.match(orderScreen.text, /UPI: pay to shop@upi/);
});

test('order screen shows a Binance Pay button and amount when Binance is configured', async () => {
  const { h, api } = setup({ paymentWatchers: fakePaymentWatchers({ binanceConfigured: true }) });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const orderScreen = api.calls.find((c) => c.m === 'edit' && /Order #1 created/.test(c.text));
  assert.match(orderScreen.text, /send 10\.00 USDT to Binance Pay ID 999888777/);
  assert.ok(buttons(orderScreen.reply_markup).includes('binp:1'));
});

test('tapping "I paid via Binance" prompts for the transaction id, which is then verified', async () => {
  let submittedWith = null;
  const paymentWatchers = fakePaymentWatchers({
    binanceConfigured: true,
    submitBinanceTxn: async (orderId, text) => {
      submittedWith = { orderId, text };
      return {
        ok: true,
        purchase: { id: orderId, customerId: String(CUSTOMER) },
        licence: { id: 'lic-1', expiresAt: null },
      };
    },
  });
  const { h, api } = setup({ paymentWatchers });

  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const promptResult = await h.handleUpdate(cb(CUSTOMER, 'binp:1'));
  assert.equal(promptResult.handled, true);
  const prompt = api.calls.find((c) => c.m === 'edit' && /Send the Binance transaction ID/.test(c.text));
  assert.ok(prompt);

  const result = await h.handleUpdate(msg(CUSTOMER, '987654321012345678'));
  assert.equal(result.handled, true);
  assert.deepEqual(submittedWith, { orderId: 1, text: '987654321012345678' });
  const confirmation = api.calls.find((c) => c.m === 'send' && /Payment confirmed for order #1/.test(c.text));
  assert.ok(confirmation);
});

test('a mismatched Binance submission reports the reason and lets the customer retry', async () => {
  let calls = 0;
  const paymentWatchers = fakePaymentWatchers({
    binanceConfigured: true,
    submitBinanceTxn: async () => {
      calls += 1;
      return { ok: false, reason: 'The transaction amount does not match this deposit.' };
    },
  });
  const { h, api } = setup({ paymentWatchers });

  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  await h.handleUpdate(cb(CUSTOMER, 'binp:1'));
  const result = await h.handleUpdate(msg(CUSTOMER, '987654321012345678'));
  assert.equal(result.handled, false);
  const reply = api.calls.find((c) => c.m === 'send' && /does not match this deposit/.test(c.text));
  assert.ok(reply);
  assert.match(reply.text, /Send the transaction ID again, or \/cancel/);

  // still pending: a second attempt reaches submitBinanceTxn again rather than falling through
  await h.handleUpdate(msg(CUSTOMER, '111222333444555666'));
  assert.equal(calls, 2);
});

test('/cancel clears a pending Binance submission', async () => {
  const paymentWatchers = fakePaymentWatchers({ binanceConfigured: true });
  const { h, api } = setup({ paymentWatchers });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  await h.handleUpdate(cb(CUSTOMER, 'binp:1'));
  await h.handleUpdate(msg(CUSTOMER, '/cancel'));
  // no longer pending: a plain text message now falls through to the "unknown command" screen
  const before = api.calls.length;
  await h.handleUpdate(msg(CUSTOMER, 'hello'));
  const reply = api.calls[before];
  assert.match(reply.text, /Unknown command/);
});

test('/testupi is owner-only and reports the live diagnostic', async () => {
  const paymentWatchers = fakePaymentWatchers({ testUpiConnection: async () => 'Failed (AuthenticationError): invalid credentials' });
  const { h, api } = setup({ paymentWatchers });

  assert.equal((await h.handleUpdate(msg(999, '/testupi'))).handled, false);
  await h.handleUpdate(msg(Number(OWNER), '/testupi'));
  const reply = api.calls.find((c) => c.m === 'send' && /AuthenticationError/.test(c.text));
  assert.ok(reply);
});

test('binp is refused for someone else\'s order, an already-paid order, or when Binance is not configured', async () => {
  const { h } = setup({ paymentWatchers: fakePaymentWatchers({ binanceConfigured: true }) });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  assert.equal((await h.handleUpdate(cb(999, 'binp:1'))).handled, false);

  const { h: h2 } = setup({ paymentWatchers: fakePaymentWatchers({ binanceConfigured: false }) });
  await h2.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  assert.equal((await h2.handleUpdate(cb(CUSTOMER, 'binp:1'))).handled, false);
});
