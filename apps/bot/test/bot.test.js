'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createHandlers } = require('../src/handlers');
const { createHealthServer } = require('../src/server');
const { createTelegramClient } = require('../src/telegram');

const OWNER = 123456789n;

function fakeSender() {
  const sent = [];
  return { sent, sendMessage: async (chatId, text) => { sent.push({ chatId, text }); } };
}

const update = (fromId, text) => ({
  update_id: 1,
  message: { text, chat: { id: 555 }, from: { id: fromId } },
});

test('owner /start gets a reply', async () => {
  const s = fakeSender();
  const h = createHandlers({ ownerId: OWNER, sendMessage: s.sendMessage });
  const r = await h.handleUpdate(update(Number(OWNER), '/start'));
  assert.equal(r.handled, true);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].chatId, 555);
});

test('non-owner messages are ignored and get no reply', async () => {
  const s = fakeSender();
  const h = createHandlers({ ownerId: OWNER, sendMessage: s.sendMessage });
  const r = await h.handleUpdate(update(999, '/start'));
  assert.equal(r.handled, false);
  assert.equal(r.reason, 'not-owner');
  assert.equal(s.sent.length, 0);
});

test('no owner configured means nobody is served', async () => {
  const s = fakeSender();
  const h = createHandlers({ ownerId: null, sendMessage: s.sendMessage });
  const r = await h.handleUpdate(update(1, '/start'));
  assert.equal(r.handled, false);
  assert.equal(s.sent.length, 0);
});

test('/health reports uptime and handles @botname suffix', async () => {
  const s = fakeSender();
  let t = 1000000;
  const h = createHandlers({ ownerId: OWNER, sendMessage: s.sendMessage, now: () => t, startedAt: 1000000 - 42000 });
  await h.handleUpdate(update(Number(OWNER), '/health@VaultBot'));
  assert.match(s.sent[0].text, /uptime 42s/);
});

test('unknown command gets a short hint', async () => {
  const s = fakeSender();
  const h = createHandlers({ ownerId: OWNER, sendMessage: s.sendMessage });
  await h.handleUpdate(update(Number(OWNER), '/nope'));
  assert.match(s.sent[0].text, /Unknown command/);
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
    assert.equal(JSON.stringify(body).includes('token'), false);

    const miss = await fetch(`http://127.0.0.1:${port}/other`);
    assert.equal(miss.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('telegram client sends token only in URL and surfaces API errors without it', async () => {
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
