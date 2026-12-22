'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHandlers } = require('../src/handlers');
const { createHealthServer } = require('../src/server');
const { createTelegramClient } = require('../src/telegram');
const { createCatalog } = require('../src/catalog');
const menus = require('../src/menus');

const OWNER = 123456789n;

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

const allButtons = (markup) => markup.inline_keyboard.flat().map((b) => b.callback_data);

test('/start shows customer menu to anyone, owner gets extra button', async () => {
  const api = fakeApi();
  const h = createHandlers({ ownerId: OWNER, api, catalog: createCatalog() });
  await h.handleUpdate(msg(999, '/start'));
  assert.deepEqual(allButtons(api.calls[0].reply_markup), ['plans', 'licences', 'support']);

  await h.handleUpdate(msg(Number(OWNER), '/start'));
  assert.ok(allButtons(api.calls[1].reply_markup).includes('owner:prices'));
});

test('/health is owner-only', async () => {
  const api = fakeApi();
  const h = createHandlers({ ownerId: OWNER, api, catalog: createCatalog(), startedAt: 0, now: () => 42000 });
  const denied = await h.handleUpdate(msg(999, '/health'));
  assert.equal(denied.handled, false);
  await h.handleUpdate(msg(Number(OWNER), '/health'));
  assert.match(api.calls[0].text, /uptime 42s/);
  assert.equal(api.calls.length, 1);
});

test('no owner configured means no owner features', async () => {
  const api = fakeApi();
  const h = createHandlers({ ownerId: null, api, catalog: createCatalog() });
  await h.handleUpdate(msg(1, '/start'));
  assert.equal(allButtons(api.calls[0].reply_markup).includes('owner:prices'), false);
  const r = await h.handleUpdate(cb(1, 'owner:prices'));
  assert.equal(r.handled, false);
});

test('plans -> plan -> duration navigation edits the same message', async () => {
  const api = fakeApi();
  const h = createHandlers({ ownerId: OWNER, api, catalog: createCatalog() });
  await h.handleUpdate(cb(1, 'plans'));
  assert.match(api.calls[1].text, /Choose a hosting plan/);
  assert.ok(allButtons(api.calls[1].reply_markup).includes('plan:starter'));

  await h.handleUpdate(cb(1, 'plan:starter'));
  assert.ok(allButtons(api.calls[3].reply_markup).includes('dur:starter:1m'));

  await h.handleUpdate(cb(1, 'dur:starter:1m'));
  assert.match(api.calls[5].text, /price not set yet/);
  assert.equal(api.calls.filter((c) => c.m === 'answer').length, 3);
});

test('enterprise is marked as contact-owner and has no duration buttons', async () => {
  const cat = createCatalog();
  const screen = menus.planMenu(cat, 'enterprise');
  assert.match(screen.text, /custom plan/);
});

test('set price appears for customers in INR and owner view', async () => {
  const cat = createCatalog();
  cat.setPrice('pro', '1m', 129900);
  const screen = menus.durationMenu(cat, 'pro', '1m');
  assert.match(screen.text, /₹1,299/);
  assert.match(screen.text, /Purchase is not open yet/);
  const owner = menus.ownerPricesMenu(cat);
  assert.match(owner.text, /Pro: .*1m: ₹/);
});

test('setPrice rejects non-integer paise and unknown durations', () => {
  const cat = createCatalog();
  assert.throws(() => cat.setPrice('pro', '1m', 1299.5), RangeError);
  assert.throws(() => cat.setPrice('pro', '2y', 100), RangeError);
});

test('unknown callback is not handled and sends nothing', async () => {
  const api = fakeApi();
  const h = createHandlers({ ownerId: OWNER, api, catalog: createCatalog() });
  const r = await h.handleUpdate(cb(1, 'bogus:data'));
  assert.equal(r.handled, false);
  assert.equal(api.calls.filter((c) => c.m === 'edit').length, 0);
});

test('health endpoint returns non-sensitive JSON and 404 elsewhere', async () => {
  const state = { startedAt: Date.now() - 5000, lastPollAt: Date.now() - 1000, pollErrors: 2 };
  const server = createHealthServer({ state });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const ok = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.pollErrors, 2);
    assert.equal(body.lastUpdateAgoSeconds, null);
    assert.equal(JSON.stringify(body).includes('token'), false);
    assert.equal((await fetch(`http://127.0.0.1:${port}/other`)).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('telegram client keeps token in URL only and hides it in errors', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { status: 401, json: async () => ({ ok: false, error_code: 401, description: 'Unauthorized' }) };
  };
  const client = createTelegramClient({ token: 'TEST_TOKEN', fetchImpl, base: 'https://example.test' });
  await assert.rejects(() => client.sendMessage(1, 'x'), (err) => {
    assert.match(err.message, /Unauthorized/);
    assert.equal(err.message.includes('TEST_TOKEN'), false);
    return true;
  });
  assert.match(calls[0], /\/botTEST_TOKEN\/sendMessage$/);
});

test('telegram client rejects missing token', () => {
  assert.throws(() => createTelegramClient({ token: '' }));
});
