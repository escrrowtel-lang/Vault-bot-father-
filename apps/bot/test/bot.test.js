'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHandlers } = require('../src/handlers');
const { createHealthServer } = require('../src/server');
const { createTelegramClient } = require('../src/telegram');
const { createCatalog } = require('../src/catalog');
const { createCommerce, CommerceError } = require('../src/commerce');
const { createTemplates, TemplateError, REPO_URL } = require('../src/templates');
const { createSupport, SupportError } = require('../src/support');
const { findExpiring, runExpiryReminders } = require('../src/expiry');
const { createRepos, RepoError } = require('../src/repos');
const menus = require('../src/menus');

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

function setup({ withPrice = true, ownerId = OWNER, clock } = {}) {
  const catalog = createCatalog(withPrice ? { prices: { 'pro:1m': 129900, 'pro:1y': 999900 } } : {});
  const commerce = createCommerce({ catalog, clock });
  const api = fakeApi();
  const templates = createTemplates();
  const support = createSupport();
  const repos = createRepos();
  const h = createHandlers({ ownerId, api, catalog, commerce, templates, support, repos, startedAt: 0, now: () => 42000 });
  return { h, api, catalog, commerce, templates, support, repos };
}

test('/start shows customer menu to anyone, owner gets extra button', async () => {
  const { h, api } = setup();
  await h.handleUpdate(msg(999, '/start'));
  assert.deepEqual(buttons(api.calls[0].reply_markup), ['plans', 'bots', 'licences', 'orders', 'support']);
  await h.handleUpdate(msg(Number(OWNER), '/start'));
  assert.ok(buttons(api.calls[1].reply_markup).includes('owner:prices'));
});

test('/health is owner-only', async () => {
  const { h, api } = setup();
  assert.equal((await h.handleUpdate(msg(999, '/health'))).handled, false);
  await h.handleUpdate(msg(Number(OWNER), '/health'));
  assert.match(api.calls[0].text, /uptime 42s/);
});

test('no owner configured means no owner features', async () => {
  const { h, api } = setup({ ownerId: null });
  await h.handleUpdate(msg(1, '/start'));
  assert.equal(buttons(api.calls[0].reply_markup).includes('owner:prices'), false);
  assert.equal((await h.handleUpdate(cb(1, 'owner:prices'))).handled, false);
});

test('plans -> plan -> duration navigation edits the same message', async () => {
  const { h, api } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'plans'));
  assert.match(api.calls[1].text, /Choose a hosting plan/);
  await h.handleUpdate(cb(CUSTOMER, 'plan:starter'));
  assert.ok(buttons(api.calls[3].reply_markup).includes('dur:starter:1m'));
  await h.handleUpdate(cb(CUSTOMER, 'dur:starter:1m'));
  assert.match(api.calls[5].text, /price not set yet/);
});

test('buy creates an order, tells the customer and notifies the owner', async () => {
  const { h, api, commerce } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'dur:pro:1m'));
  assert.ok(buttons(api.calls[1].reply_markup).includes('buy:pro:1m'));

  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const orderScreen = api.calls.find((c) => c.m === 'edit' && /Order #1 created/.test(c.text));
  assert.ok(orderScreen, 'customer sees order screen');
  assert.match(orderScreen.text, /₹1,299/);
  const ownerMsg = api.calls.find((c) => c.m === 'send' && c.chatId === Number(OWNER));
  assert.ok(ownerMsg, 'owner notified');
  assert.ok(buttons(ownerMsg.reply_markup).includes('paid:1'));
  assert.equal(commerce.getPurchase(1).status, 'awaiting_payment');
});

test('repeated buy reuses the open order instead of creating another', async () => {
  const { h, commerce } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  assert.equal(commerce.listLicences(String(CUSTOMER)).length, 0);
  assert.equal(commerce.getPurchase(2), null);
});

test('owner marks paid: customer notified and licence active', async () => {
  const t0 = new Date('2026-12-22T10:00:00Z');
  const { h, api, commerce } = setup({ clock: () => t0 });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  api.calls.length = 0;
  await h.handleUpdate(cb(Number(OWNER), 'paid:1'));

  const toCustomer = api.calls.find((c) => c.m === 'send' && String(c.chatId) === String(CUSTOMER));
  assert.ok(toCustomer, 'customer notified');
  assert.match(toCustomer.text, /Payment confirmed/);
  const lic = commerce.listLicences(String(CUSTOMER))[0];
  assert.equal(lic.status, 'active');
  assert.equal(lic.expiresAt.toISOString().slice(0, 10), '2027-01-22');
});

test('non-owner cannot mark paid', async () => {
  const { h, commerce } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  const r = await h.handleUpdate(cb(CUSTOMER, 'paid:1'));
  assert.equal(r.handled, false);
  assert.equal(commerce.getPurchase(1).status, 'awaiting_payment');
});

test('marking the same order paid twice is refused', async () => {
  const { h, commerce } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  await h.handleUpdate(cb(Number(OWNER), 'paid:1'));
  const again = await h.handleUpdate(cb(Number(OWNER), 'paid:1'));
  assert.equal(again.handled, false);
  assert.equal(again.reason, 'not_open');
  assert.equal(commerce.listLicences(String(CUSTOMER)).length, 1);
});

test('renewal extends the existing licence from its expiry when still active', async () => {
  let now = new Date('2026-12-01T00:00:00Z');
  const { h, api, commerce } = setup({ clock: () => now });
  await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  await h.handleUpdate(cb(Number(OWNER), 'paid:1'));
  const licId = commerce.listLicences(String(CUSTOMER))[0].id;
  const before = commerce.listLicences(String(CUSTOMER))[0].expiresAt;

  await h.handleUpdate(cb(CUSTOMER, 'licences'));
  assert.ok(buttons(api.calls.at(-1).reply_markup).includes(`renew:${licId}`));
  await h.handleUpdate(cb(CUSTOMER, `rbuy:${licId}:1m`));
  await h.handleUpdate(cb(Number(OWNER), 'paid:2'));

  const after = commerce.listLicences(String(CUSTOMER))[0].expiresAt;
  assert.equal(after.toISOString().slice(0, 10), '2027-02-01');
  assert.ok(after > before);
});

test('renewal of another customer licence is refused', async () => {
  const { commerce } = setup();
  commerce.createPurchase({ customerId: 'A', planCode: 'pro', durationCode: '1m' });
  commerce.markPaid(1);
  const licId = commerce.listLicences('A')[0].id;
  assert.throws(() => commerce.createRenewal({ customerId: 'B', licenceId: licId, durationCode: '1m' }), CommerceError);
});

test('ordering a plan without a price is refused cleanly', async () => {
  const { h, api } = setup({ withPrice: false });
  const r = await h.handleUpdate(cb(CUSTOMER, 'buy:pro:1m'));
  assert.equal(r.reason, 'price_not_set');
  assert.match(api.calls.at(-1).text, /Price is not set yet/);
});

test('enterprise is marked custom and cannot be ordered', async () => {
  const { h, api } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'plan:enterprise'));
  assert.match(api.calls.at(-1).text, /custom plan/);
  const r = await h.handleUpdate(cb(CUSTOMER, 'buy:enterprise:1m'));
  assert.equal(r.reason, 'plan_unavailable');
});

test('owner price view shows set prices in INR', async () => {
  const { catalog } = setup();
  catalog.setPrice('standard', '3m', 250000);
  const owner = menus.ownerPricesMenu(catalog);
  assert.match(owner.text, /Standard: .*3m: ₹2,500/);
});

test('setPrice rejects non-integer paise and unknown durations', () => {
  const cat = createCatalog();
  assert.throws(() => cat.setPrice('pro', '1m', 1299.5), RangeError);
  assert.throws(() => cat.setPrice('pro', '2y', 100), RangeError);
});

test('unknown callback is not handled and sends nothing', async () => {
  const { h, api } = setup();
  const r = await h.handleUpdate(cb(1, 'bogus:data'));
  assert.equal(r.handled, false);
  assert.equal(api.calls.filter((c) => c.m === 'edit').length, 0);
});

test('health endpoint returns non-sensitive JSON and 404 elsewhere', async () => {
  const state = { startedAt: Date.now() - 5000, lastPollAt: Date.now() - 1000, lastUpdateAt: null, pollErrors: 2 };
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

test('owner sets a price by text: rupees converted to paise, no float math', async () => {
  const { h, api, catalog } = setup({ withPrice: false });
  await h.handleUpdate(cb(Number(OWNER), 'owner:plan:basic'));
  assert.ok(buttons(api.calls.at(-1).reply_markup).includes('setp:basic:1m'));
  await h.handleUpdate(cb(Number(OWNER), 'setp:basic:1m'));
  await h.handleUpdate(msg(Number(OWNER), '499.50'));
  assert.equal(catalog.durationsFor('basic').find((d) => d.code === '1m').pricePaise, 49950);
});

test('invalid price input keeps the prompt open; /cancel clears it', async () => {
  const { h, api, catalog } = setup({ withPrice: false });
  await h.handleUpdate(cb(Number(OWNER), 'setp:basic:1m'));
  const bad = await h.handleUpdate(msg(Number(OWNER), '12.345'));
  assert.equal(bad.reason, 'invalid-price');
  await h.handleUpdate(msg(Number(OWNER), '/cancel'));
  await h.handleUpdate(msg(Number(OWNER), '500'));
  assert.equal(catalog.durationsFor('basic').find((d) => d.code === '1m').pricePaise, null);
});

test('non-owner cannot start or complete a price edit', async () => {
  const { h, catalog } = setup({ withPrice: false });
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'setp:basic:1m'))).handled, false);
  await h.handleUpdate(msg(CUSTOMER, '500'));
  assert.equal(catalog.durationsFor('basic').find((d) => d.code === '1m').pricePaise, null);
});

test('template url must be a GitHub repo URL', () => {
  const t = createTemplates();
  assert.throws(() => t.add({ name: 'Shop', repositoryUrl: 'https://gitlab.com/a/b' }), TemplateError);
  assert.throws(() => t.add({ name: 'Shop', repositoryUrl: 'https://github.com/a/b/tree/main' }), TemplateError);
  assert.equal(REPO_URL.test('https://github.com/escrrowtel-lang/shop-bot'), true);
});

test('template lifecycle: only approved templates can be published', () => {
  const t = createTemplates();
  const item = t.add({ name: 'Shop', repositoryUrl: 'https://github.com/a/shop' });
  assert.throws(() => t.publish(item.id), (e) => e.code === 'not_approved');
  t.review(item.id, 'approved');
  assert.equal(t.publish(item.id).published, true);
  t.review(item.id, 'rejected');
  assert.equal(t.get(item.id).published, false);
});

test('owner adds a template by text, approves and publishes; customer cannot', async () => {
  const { h, api, templates } = setup();
  await h.handleUpdate(cb(Number(OWNER), 'tpl:add'));
  await h.handleUpdate(msg(Number(OWNER), 'Shop Bot | https://github.com/a/shop'));
  const t = templates.list()[0];
  assert.equal(t.reviewStatus, 'pending');
  await h.handleUpdate(cb(Number(OWNER), `tplrev:${t.id}:approved`));
  await h.handleUpdate(cb(Number(OWNER), `tplpub:${t.id}:on`));
  assert.equal(templates.get(t.id).published, true);

  const denied = await h.handleUpdate(cb(CUSTOMER, `tplpub:${t.id}:off`));
  assert.equal(denied.handled, false);
  assert.equal(templates.get(t.id).published, true);
});

test('bad template input is reported and the prompt stays open', async () => {
  const { h, api, templates } = setup();
  await h.handleUpdate(cb(Number(OWNER), 'tpl:add'));
  const r = await h.handleUpdate(msg(Number(OWNER), 'Shop | https://example.com/x'));
  assert.equal(r.reason, 'bad_url');
  assert.equal(templates.list().length, 0);
  assert.match(api.calls.at(-1).text, /GitHub repository URL/);
});

test('customer support: write, owner gets ticket, owner replies, customer sees reply', async () => {
  const { h, api, support } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'sup:new'));
  await h.handleUpdate(msg(CUSTOMER, 'My bot is offline'));
  const t = support.listOpen()[0];
  assert.equal(t.messages[0].text, 'My bot is offline');
  assert.ok(api.calls.some((c) => c.m === 'send' && c.chatId === Number(OWNER) && /ticket #1/.test(c.text)));

  await h.handleUpdate(msg(Number(OWNER), `/reply ${t.id} Restarting it now`));
  const toCustomer = api.calls.find((c) => c.m === 'send' && String(c.chatId) === String(CUSTOMER) && /Reply on ticket/.test(c.text));
  assert.ok(toCustomer, 'customer got reply');
  assert.equal(support.get(t.id).messages.at(-1).from, 'owner');
});

test('customer text without a support prompt is not stored as a ticket', async () => {
  const { h, support } = setup();
  await h.handleUpdate(msg(CUSTOMER, 'hello there'));
  assert.equal(support.listOpen().length, 0);
});

test('owner /close stops replies; non-owner cannot use /reply', async () => {
  const { h, support } = setup();
  await h.handleUpdate(cb(CUSTOMER, 'sup:new'));
  await h.handleUpdate(msg(CUSTOMER, 'Question'));
  await h.handleUpdate(msg(Number(OWNER), '/close 1'));
  assert.equal(support.get(1).status, 'closed');
  const r = await h.handleUpdate(msg(Number(OWNER), '/reply 1 late reply'));
  assert.equal(r.reason, 'closed');
  assert.equal((await h.handleUpdate(msg(CUSTOMER, '/reply 1 hi'))).handled, true);
  assert.equal(support.get(1).messages.some((m) => m.text === 'hi'), false);
});

test('support rejects empty and oversized messages', () => {
  const s = createSupport();
  assert.throws(() => s.open({ customerId: 1, text: '   ' }), SupportError);
  assert.throws(() => s.open({ customerId: 1, text: 'x'.repeat(2001) }), SupportError);
});

test('findExpiring selects active, non-lifetime licences within the window only', () => {
  const now = new Date('2026-12-22T00:00:00Z');
  const day = 86_400_000;
  const licences = [
    { id: 'a', status: 'active', expiresAt: new Date(now.getTime() + 2 * day) },
    { id: 'b', status: 'active', expiresAt: new Date(now.getTime() + 10 * day) },
    { id: 'c', status: 'active', expiresAt: null },
    { id: 'd', status: 'expired', expiresAt: new Date(now.getTime() + 1 * day) },
  ];
  assert.deepEqual(findExpiring(licences, now, 3).map((l) => l.id), ['a']);
});

test('expiry reminders are sent once per licence per expiry date', async () => {
  const now = new Date('2026-12-22T00:00:00Z');
  const commerce = { listAllLicences: () => [
    { id: 'lic-1', customerId: '42', status: 'active', expiresAt: new Date(now.getTime() + 86_400_000) },
  ] };
  const sent = [];
  const api = { sendMessage: async (chatId, text) => sent.push({ chatId, text }) };
  const reminded = new Set();
  await runExpiryReminders({ commerce, api, now, reminded });
  await runExpiryReminders({ commerce, api, now, reminded });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, 42);
});

test('security: invalid duration in price callback is refused without changing state', async () => {
  const { h, api, catalog } = setup({ withPrice: false });
  const r = await h.handleUpdate(cb(Number(OWNER), 'setp:basic:2y'));
  assert.equal(r.handled, false);
  await h.handleUpdate(msg(Number(OWNER), '500'));
  assert.equal(catalog.durationsFor('basic').every((d) => d.pricePaise === null), true);
});

test('security: network errors never include the token or request URL', async () => {
  const fetchImpl = async () => { const e = new TypeError('fetch failed'); e.name = 'TypeError'; throw e; };
  const client = createTelegramClient({ token: 'SECRET_TOKEN_123', fetchImpl, base: 'https://example.test' });
  await assert.rejects(() => client.getUpdates({ offset: 0 }), (err) => {
    assert.equal(err.message.includes('SECRET_TOKEN_123'), false);
    assert.equal(err.message.includes('example.test'), false);
    return true;
  });
});

test('security: non-owner cannot reach owner-only callbacks or commands', async () => {
  const { h, api } = setup();
  for (const data of ['owner:prices', 'owner:plan:starter', 'owner:templates', 'tplpub:1:on', 'paid:1', 'setp:basic:1m']) {
    assert.equal((await h.handleUpdate(cb(CUSTOMER, data))).handled, false, data);
  }
  assert.equal((await h.handleUpdate(msg(CUSTOMER, '/expiring'))).handled, true);
  assert.equal(api.calls.some((c) => c.m === 'send' && /No licences|ticket/.test(c.text || '')), false);
});

const { matchPayments, runAutoConfirm } = require('../src/payments');
const { suffixFor } = require('../src/commerce');

test('auto payment: exact amount after order time confirms the order once', async () => {
  const t0 = new Date('2026-12-22T10:00:00Z');
  const { commerce } = setup({ clock: () => t0 });
  const order = commerce.createPurchase({ customerId: '42', planCode: 'pro', durationCode: '1m' });
  const used = new Set();
  const source = { fetchTransactions: async () => [
    { id: 'tx-1', amountPaise: order.payableAmountPaise, receivedAt: new Date(t0.getTime() + 60_000) },
  ] };
  const r1 = await runAutoConfirm({ commerce, source, usedTxIds: used });
  assert.equal(r1.confirmed.length, 1);
  assert.equal(commerce.getPurchase(order.id).status, 'paid');
  const r2 = await runAutoConfirm({ commerce, source, usedTxIds: used });
  assert.equal(r2.confirmed.length, 0, 'same transaction is never credited twice');
});

test('auto payment: wrong amount, older transfer, or near-miss does not confirm', () => {
  const t0 = new Date('2026-12-22T10:00:00Z');
  const order = { id: 5, payableAmountPaise: 129905, createdAt: t0 };
  const txs = [
    { id: 'a', amountPaise: 129900, receivedAt: new Date(t0.getTime() + 1000) },
    { id: 'b', amountPaise: 129905, receivedAt: new Date(t0.getTime() - 1000) },
  ];
  const { matches } = matchPayments({ openOrders: [order], transactions: txs, usedTxIds: new Set() });
  assert.equal(matches.length, 0);
});

test('auto payment: two open orders with the same payable amount are never auto-confirmed', () => {
  const t0 = new Date('2026-12-22T10:00:00Z');
  const orders = [
    { id: 1, payableAmountPaise: 129902, createdAt: t0 },
    { id: 2, payableAmountPaise: 129902, createdAt: t0 },
  ];
  const txs = [{ id: 'x', amountPaise: 129902, receivedAt: new Date(t0.getTime() + 1000) }];
  const r = matchPayments({ openOrders: orders, transactions: txs, usedTxIds: new Set() });
  assert.equal(r.matches.length, 0);
  assert.deepEqual(r.ambiguous.sort(), [1, 2]);
});

test('payable amount adds 1 to 98 paise so orders are distinguishable', () => {
  for (let id = 1; id < 300; id++) {
    const s = suffixFor(id);
    assert.ok(s >= 1 && s <= 98, `id ${id} gave ${s}`);
  }
});

test('bots: owner adds a bot; customers see name and description only, never the repo URL', async () => {
  const { h, api, repos } = setup();
  await h.handleUpdate(cb(Number(OWNER), 'repo:add'));
  await h.handleUpdate(msg(Number(OWNER), 'Helper Bot'));
  await h.handleUpdate(msg(Number(OWNER), 'Handles simple support questions for customers.'));
  await h.handleUpdate(msg(Number(OWNER), 'https://github.com/owner/helper-bot'));
  await h.handleUpdate(msg(Number(OWNER), 'none'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:save'));
  const r = repos.listOwner()[0];
  assert.equal(r.enabled, false);

  await h.handleUpdate(cb(CUSTOMER, 'bots'));
  assert.match(api.calls.at(-1).text, /No bots available yet/);

  await h.handleUpdate(cb(Number(OWNER), `repoen:${r.id}:on`));
  await h.handleUpdate(cb(CUSTOMER, 'bots'));
  const listing = api.calls.at(-1);
  assert.match(listing.text, /Helper Bot/);
  assert.equal(listing.text.includes('github.com'), false);
  assert.equal(JSON.stringify(listing.reply_markup).includes('github.com'), false);

  await h.handleUpdate(cb(CUSTOMER, `bot:${r.id}`));
  assert.equal(JSON.stringify(api.calls.at(-1)).includes('github.com'), false);
});

test('bots: owner view shows the repo URL and env fields; hidden bots are not listed', async () => {
  const { repos } = setup();
  const r = repos.add({
    name: 'Helper Bot',
    description: 'Simple helper',
    repositoryUrl: 'https://github.com/owner/helper-bot',
    envFields: [{ key: 'BOT_TOKEN', label: 'Bot token', secret: true }],
  });
  assert.equal(repos.listPublic().length, 0);
  assert.equal(repos.get(r.id).envFields[0].secret, true);
});

test('bots: invalid repo URL and env names are refused', () => {
  const repos = createRepos();
  assert.throws(() => repos.add({ name: 'X Bot', description: 'Something', repositoryUrl: 'https://gitlab.com/a/b' }), RepoError);
  assert.throws(() => repos.add({
    name: 'X Bot', description: 'Something', repositoryUrl: 'https://github.com/a/b',
    envFields: [{ key: 'bad key; rm' }],
  }), RepoError);
});

test('bots: non-owner cannot register or show a bot', async () => {
  const { h, repos } = setup();
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'repo:add'))).handled, false);
  repos.add({ name: 'Helper Bot', description: 'Simple helper', repositoryUrl: 'https://github.com/a/b' });
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'orepo:1'))).handled, false);
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'repoen:1:on'))).handled, false);
});

test('wizard: step by step with env fields, buttons for required and secret', async () => {
  const { h, api, repos } = setup();
  await h.handleUpdate(cb(Number(OWNER), 'repo:add'));
  await h.handleUpdate(msg(Number(OWNER), 'Helper Bot'));
  await h.handleUpdate(msg(Number(OWNER), 'Short description'));
  await h.handleUpdate(msg(Number(OWNER), 'https://github.com/owner/helper-bot'));
  await h.handleUpdate(msg(Number(OWNER), 'BOT_TOKEN'));
  await h.handleUpdate(msg(Number(OWNER), '-'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:req:1'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:sec:1'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:more:done'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:save'));
  const r = repos.listOwner()[0];
  assert.deepEqual(r.envFields, [{ key: 'BOT_TOKEN', label: 'BOT_TOKEN', required: true, secret: true }]);
  assert.equal(r.enabled, false);
});

test('wizard: invalid input is re-asked without losing earlier answers', async () => {
  const { h, api, repos } = setup();
  await h.handleUpdate(cb(Number(OWNER), 'repo:add'));
  await h.handleUpdate(msg(Number(OWNER), 'Helper Bot'));
  const bad = await h.handleUpdate(msg(Number(OWNER), 'x'));
  assert.equal(bad.handled, false);
  assert.match(api.calls.at(-1).text, /5 to 2000 characters/);
  await h.handleUpdate(msg(Number(OWNER), 'A proper description here.'));
  await h.handleUpdate(msg(Number(OWNER), 'https://github.com/owner/helper-bot'));
  await h.handleUpdate(msg(Number(OWNER), 'none'));
  await h.handleUpdate(cb(Number(OWNER), 'wiz:save'));
  assert.equal(repos.listOwner()[0].name, 'Helper Bot');
});

test('wizard: non-owner cannot start or continue the form', async () => {
  const { h } = setup();
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'repo:add'))).handled, false);
  assert.equal((await h.handleUpdate(cb(CUSTOMER, 'wiz:save'))).handled, false);
});

const { createOfferCatalog, offerCode } = require('../src/offers');

function setupWithOffers({ clock } = {}) {
  const base = createCatalog();
  const repos = createRepos();
  const catalog = createOfferCatalog({ base, repos });
  const commerce = createCommerce({ catalog, clock });
  const api = fakeApi();
  const h = createHandlers({
    ownerId: OWNER, api, catalog, commerce,
    templates: createTemplates(), support: createSupport(), repos,
    startedAt: 0, now: () => 42000,
  });
  return { h, api, repos, commerce, catalog };
}

test('variations: owner adds one with limits, sets INR price; customer buys it and gets a licence', async () => {
  const t0 = new Date('2026-12-22T10:00:00Z');
  const { h, api, repos, commerce } = setupWithOffers({ clock: () => t0 });
  const r = repos.add({ name: 'Helper Bot', description: 'Simple helper', repositoryUrl: 'https://github.com/a/helper' });
  repos.setEnabled(r.id, true);
  const v = repos.addVariation(r.id, { name: 'Basic', cpu: 0.5, ramMb: 512, diskMb: 2048, maxUsers: 100 });
  const code = offerCode(r.id, v.id);

  await h.handleUpdate(cb(Number(OWNER), `owner:plan:${code}`));
  await h.handleUpdate(cb(Number(OWNER), `setp:${code}:1m`));
  await h.handleUpdate(msg(Number(OWNER), '499'));
  assert.equal(repos.get(r.id).variations[0].prices['1m'], 49900);

  await h.handleUpdate(cb(CUSTOMER, `bot:${r.id}`));
  assert.ok(buttons(api.calls.at(-1).reply_markup).includes(`plan:${code}`));
  await h.handleUpdate(cb(CUSTOMER, `buy:${code}:1m`));
  const order = commerce.listOpenOrders()[0];
  assert.equal(order.planCode, code);
  assert.match(api.calls.at(-1).text, /Pay exactly ₹499/);
  commerce.markPaid(order.id);
  assert.equal(commerce.listLicences(String(CUSTOMER))[0].planCode, code);
});

test('variations: each bot has its own separate prices and limits', () => {
  const repos = createRepos();
  const a = repos.add({ name: 'Bot A', description: 'First bot here', repositoryUrl: 'https://github.com/a/one' });
  const b = repos.add({ name: 'Bot B', description: 'Second bot here', repositoryUrl: 'https://github.com/a/two' });
  repos.addVariation(a.id, { name: 'Small', cpu: 0.25, ramMb: 256, diskMb: 1024 });
  repos.addVariation(b.id, { name: 'Big', cpu: 2, ramMb: 4096, diskMb: 10240 });
  repos.setVariationPrice(a.id, 1, '1m', 10000);
  repos.setVariationPrice(b.id, 1, '1m', 90000);
  assert.equal(repos.get(a.id).variations[0].prices['1m'], 10000);
  assert.equal(repos.get(b.id).variations[0].prices['1m'], 90000);
  assert.equal(repos.get(a.id).variations[0].cpu, 0.25);
  assert.equal(repos.get(b.id).variations[0].cpu, 2);
});

test('variations: disabled bot cannot be ordered even with a known code', async () => {
  const { h, api, repos } = setupWithOffers();
  const r = repos.add({ name: 'Hidden Bot', description: 'Not yet public', repositoryUrl: 'https://github.com/a/h' });
  const v = repos.addVariation(r.id, { name: 'Basic', cpu: 0.5, ramMb: 512, diskMb: 2048 });
  repos.setVariationPrice(r.id, v.id, '1m', 10000);
  const res = await h.handleUpdate(cb(CUSTOMER, `buy:${offerCode(r.id, v.id)}:1m`));
  assert.equal(res.reason, 'plan_unavailable');
});

test('variations: invalid CPU, RAM and disk are refused', () => {
  const repos = createRepos();
  const r = repos.add({ name: 'Bot C', description: 'Some description', repositoryUrl: 'https://github.com/a/c' });
  assert.throws(() => repos.addVariation(r.id, { name: 'X1', cpu: 0, ramMb: 512, diskMb: 2048 }), RepoError);
  assert.throws(() => repos.addVariation(r.id, { name: 'X1', cpu: 1, ramMb: 10, diskMb: 2048 }), RepoError);
  assert.throws(() => repos.addVariation(r.id, { name: 'X1', cpu: 1, ramMb: 512, diskMb: 5 }), RepoError);
});

test('button labels carry no decorative emoji; colour comes from style only', () => {
  const screen = menus.plansMenu(createCatalog());
  assert.equal(screen.reply_markup.inline_keyboard[0][0].text, 'Starter');
  const buy = menus.durationMenu(createCatalog({ prices: { 'pro:1m': 100 } }), 'pro', '1m');
  assert.equal(buy.reply_markup.inline_keyboard[0][0].text, 'Buy');
  assert.equal(buy.reply_markup.inline_keyboard[0][0].style, 'success');
});

test('owner main menu has an Add/edit bots button that opens the bot registry', () => {
  const owner = menus.mainMenu({ isOwner: true });
  const all = owner.reply_markup.inline_keyboard.flat();
  assert.ok(all.some((b) => b.callback_data === 'owner:repos'));
  const customer = menus.mainMenu({ isOwner: false });
  assert.ok(!customer.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'owner:repos'));
});

test('colours: buy is green, cancel is red, browse is blue, and every style is valid', () => {
  const allowed = ['danger', 'success', 'primary'];
  const buy = menus.durationMenu(createCatalog({ prices: { 'pro:1m': 100 } }), 'pro', '1m');
  assert.equal(buy.reply_markup.inline_keyboard[0][0].style, 'success');
  const cancel = menus.askTemplateMenu();
  assert.equal(cancel.reply_markup.inline_keyboard[0][0].style, 'danger');
  const plans = menus.plansMenu(createCatalog());
  assert.equal(plans.reply_markup.inline_keyboard[0][0].style, 'primary');
  for (const m of [buy, cancel, plans, menus.mainMenu({ isOwner: true })]) {
    for (const row of m.reply_markup.inline_keyboard) {
      for (const b of row) if (b.style !== undefined) assert.ok(allowed.includes(b.style), b.style);
    }
  }
});

test('owner tapping a menu button leaves an open bot form instead of trapping text', async () => {
  const { h, api, repos } = setup();
  await h.handleUpdate(cb(OWNER, 'repo:add'));
  await h.handleUpdate(cb(OWNER, 'home'));
  api.calls.length = 0;
  await h.handleUpdate(msg(OWNER, 'Some stray text'));
  assert.ok(api.calls.some((c) => c.m === 'send' && /Vault BotFather|Unknown command/.test(c.text)));
  assert.equal(repos.listOwner().length, 0);
});

test('owner /start clears an open variation form', async () => {
  const { h, api } = setup();
  await h.handleUpdate(cb(OWNER, 'var:add:1'));
  await h.handleUpdate(msg(OWNER, '/start'));
  api.calls.length = 0;
  await h.handleUpdate(msg(OWNER, 'Basic | 0.5 | 512 | 2048 | -'));
  assert.ok(api.calls.some((c) => c.m === 'send' && /Unknown command/.test(c.text)));
});

test('owner orders screen lists open orders with a paid button, and only for owner', async () => {
  const { h, api, commerce } = setup();
  commerce.createPurchase({ customerId: '42', planCode: 'pro', durationCode: '1m' });
  await h.handleUpdate(cb(OWNER, 'owner:orders'));
  const shown = api.calls.find((c) => c.m === 'edit');
  assert.match(shown.text, /Open orders/);
  assert.ok(buttons(shown.reply_markup).some((d) => /^paid:/.test(d)));
  await h.handleUpdate(cb(42n, 'owner:orders'));
  assert.ok(!api.calls.filter((c) => c.m === 'edit').slice(1).some((c) => /Open orders/.test(c.text)));
});

test('the owner main menu has an Orders button; customers do not see it', () => {
  const owner = menus.mainMenu({ isOwner: true }).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(owner.includes('owner:orders'));
  const customer = menus.mainMenu({ isOwner: false }).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(!customer.includes('owner:orders'));
});

test('owner main menu now links to bots and dashboard (previously only reachable by raw callback data)', () => {
  const screen = menus.mainMenu({ isOwner: true });
  const data = buttons(screen.reply_markup);
  assert.ok(data.includes('owner:repos'), 'owner:repos should be reachable from the main menu');
  assert.ok(data.includes('owner:dashboard'));
});

test('owner:dashboard is not reachable by a non-owner', async () => {
  const { h } = setup();
  const res = await h.handleUpdate(cb(999, 'owner:dashboard'));
  assert.equal(res.handled, false);
});

test('owner:dashboard reports pending orders, open tickets, active/expiring licences and bot counts', async () => {
  const { computeExpiry } = require('../../../packages/licensing/src');
  const base = new Date('2026-01-01T00:00:00Z');
  const catalog = createCatalog({ prices: { 'pro:1m': 129900, 'pro:1y': 999900 } });
  const commerce = createCommerce({ catalog, clock: () => base });
  const templates = createTemplates();
  const support = createSupport();
  const repos = createRepos();
  const expiresAt = computeExpiry(base, '1m');
  const nowNearExpiry = () => expiresAt.getTime() - 2 * 86_400_000; // 2 days before expiry: inside the 7-day window
  const api = fakeApi();
  const h = createHandlers({
    ownerId: OWNER, api, catalog, commerce, templates, support, repos, startedAt: 0, now: nowNearExpiry,
  });

  const paid = commerce.createPurchase({ customerId: CUSTOMER, planCode: 'pro', durationCode: '1m' });
  commerce.markPaid(paid.id);
  commerce.createPurchase({ customerId: CUSTOMER, planCode: 'pro', durationCode: '1y' }); // stays open
  support.open({ customerId: CUSTOMER, text: 'help please' });
  repos.add({ name: 'Bot A', description: 'A bot worth renting out today', repositoryUrl: 'https://github.com/a/b' });

  await h.handleUpdate(cb(Number(OWNER), 'owner:dashboard'));
  const screen = api.calls.at(-1);
  assert.match(screen.text, /Pending orders: 1/);
  assert.match(screen.text, /Open support tickets: 1/);
  assert.match(screen.text, /Active licences: 1 \(1 expiring within 7 days\)/);
  assert.match(screen.text, /Bots: 1 registered, 0 visible to customers/);
  assert.ok(buttons(screen.reply_markup).includes('owner:dashboard')); // Refresh button
});
