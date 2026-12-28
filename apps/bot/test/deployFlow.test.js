'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHandlers } = require('../src/handlers');
const { createCatalog } = require('../src/catalog');
const { createOfferCatalog, offerCode } = require('../src/offers');
const { createCommerce } = require('../src/commerce');
const { createSupport } = require('../src/support');
const { createRepos } = require('../src/repos');
const { createDeployments } = require('../src/deployments');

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

function setupBotPurchase({ deployRunner, envFields = [], hostCapacity = null } = {}) {
  const repos = createRepos();
  const bot = repos.add({
    name: 'Store Bot',
    description: 'A demo store bot used for testing deployment',
    repositoryUrl: 'https://github.com/escrrowtel-lang/Vault-new-store-bot',
    envFields,
  });
  repos.setEnabled(bot.id, true);
  const variation = repos.addVariation(bot.id, { name: 'Small', cpu: 0.5, ramMb: 512, diskMb: 2048 });
  repos.setVariationPrice(bot.id, variation.id, '1m', 29900);
  const code = offerCode(bot.id, variation.id);

  const catalog = createOfferCatalog({ base: createCatalog(), repos });
  const commerce = createCommerce({ catalog });
  const api = fakeApi();
  const support = createSupport();
  const deployments = createDeployments();
  const h = createHandlers({
    ownerId: OWNER, api, catalog, commerce, support, repos, deployments, deployRunner, hostCapacity, startedAt: 0, now: () => 42000,
  });
  return { h, api, commerce, repos, bot, variation, code, deployments };
}

function fakeDeployRunner(impl) {
  return { deploy: impl || (async (args) => ({ containerName: `vault-bot-${args.deploymentId}`, hostPort: 20000 })) };
}

test('a bot with no env fields deploys immediately once marked paid, no questions asked', async () => {
  const calls = [];
  const deployRunner = fakeDeployRunner(async (args) => {
    calls.push(args);
    return { containerName: 'vault-bot-1', hostPort: 20001 };
  });
  const { h, api, commerce, code, deployments } = setupBotPurchase({ deployRunner, envFields: [] });

  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].plan, { code, cpu: 0.5, ramMb: 512, diskMb: 2048 });
  assert.deepEqual(calls[0].env, {});
  const live = api.calls.find((c) => c.m === 'send' && /is live now/.test(c.text));
  assert.ok(live);
  assert.equal(deployments.listByCustomer(CUSTOMER)[0].status, 'running');
});

test('a bot with env fields asks for each one, in order, with its video link, before deploying', async () => {
  const captured = [];
  const deployRunner = fakeDeployRunner(async (args) => {
    captured.push(args);
    return { containerName: 'vault-bot-1', hostPort: 20002 };
  });
  const envFields = [
    { key: 'BOT_TOKEN', label: 'Bot token', required: true, secret: true, helpVideoUrl: 'https://example.com/token-video' },
    { key: 'ADMIN_ID', label: 'Admin ID', required: false, secret: false },
  ];
  const { h, api, commerce, code } = setupBotPurchase({ deployRunner, envFields });

  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  const firstPrompt = api.calls.find((c) => c.m === 'send' && /ready to configure/.test(c.text));
  assert.ok(firstPrompt);
  assert.match(firstPrompt.text, /Send a value for Bot token/);
  assert.match(firstPrompt.text, /token-video/);

  await h.handleUpdate(msg(CUSTOMER, '123456:ABCDEF'));
  const secondPrompt = api.calls.find((c) => c.m === 'send' && /Admin ID/.test(c.text));
  assert.ok(secondPrompt);

  await h.handleUpdate(msg(CUSTOMER, 'skip'));
  assert.equal(captured.length, 1);
  assert.deepEqual(captured[0].env, { BOT_TOKEN: '123456:ABCDEF' });
  const live = api.calls.find((c) => c.m === 'send' && /is live now/.test(c.text));
  assert.ok(live);
});

test('a required env field with no value is refused and the wizard does not advance', async () => {
  const { h, api, commerce, code } = setupBotPurchase({
    deployRunner: fakeDeployRunner(),
    envFields: [{ key: 'BOT_TOKEN', label: 'Bot token', required: true, secret: true }],
  });
  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));
  await h.handleUpdate(msg(CUSTOMER, ''));
  const refusal = api.calls.find((c) => c.m === 'send' && /is required/.test(c.text));
  assert.ok(refusal);
  const liveMessages = api.calls.filter((c) => c.m === 'send' && /is live now/.test(c.text));
  assert.equal(liveMessages.length, 0);
});

test('a failed deployment tells the customer and notifies the owner, and the deployment record says failed', async () => {
  const deployRunner = fakeDeployRunner(async () => {
    throw new Error('docker build failed: no Dockerfile found');
  });
  const { h, api, commerce, code, deployments } = setupBotPurchase({ deployRunner, envFields: [] });
  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  const customerMsg = api.calls.find((c) => c.m === 'send' && c.chatId === CUSTOMER && /Deployment failed/.test(c.text));
  assert.ok(customerMsg);
  assert.match(customerMsg.text, /no Dockerfile found/);
  const ownerMsg = api.calls.find((c) => c.m === 'send' && c.chatId === Number(OWNER) && /Deployment #/.test(c.text));
  assert.ok(ownerMsg);
  assert.equal(deployments.listByCustomer(CUSTOMER)[0].status, 'failed');
});

test('a purchase is declined with no deployment when the host has no spare capacity', async () => {
  const deployRunner = fakeDeployRunner();
  const hostCapacity = { totalCpu: 1, totalRamMb: 1024, reserveCpu: 0.5, reserveMemoryMb: 600 };
  // available = 1 - 0.5 = 0.5 CPU, 1024 - 600 = 424 MB; this variation needs 0.5 CPU / 512 MB, so RAM is short.
  const { h, api, commerce, code, deployments } = setupBotPurchase({ deployRunner, envFields: [], hostCapacity });

  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  assert.equal(deployments.listByCustomer(CUSTOMER).length, 0, 'no deployment record should be created');
  const customerMsg = api.calls.find((c) => c.m === 'send' && c.chatId === CUSTOMER && /no server capacity/.test(c.text));
  assert.ok(customerMsg);
  const ownerMsg = api.calls.find((c) => c.m === 'send' && c.chatId === Number(OWNER) && /No host capacity/.test(c.text));
  assert.ok(ownerMsg);
});

test('a purchase deploys normally when host capacity is configured and there is enough headroom', async () => {
  const calls = [];
  const deployRunner = fakeDeployRunner(async (args) => {
    calls.push(args);
    return { containerName: 'vault-bot-1', hostPort: 20003 };
  });
  const hostCapacity = { totalCpu: 8, totalRamMb: 16384, reserveCpu: 0.5, reserveMemoryMb: 1024 };
  const { h, api, commerce, code } = setupBotPurchase({ deployRunner, envFields: [], hostCapacity });

  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: code, durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  assert.equal(calls.length, 1);
  const live = api.calls.find((c) => c.m === 'send' && /is live now/.test(c.text));
  assert.ok(live);
});

test('a plain (non-bot) hosting-plan purchase never starts a deployment or env wizard', async () => {
  const deployRunner = fakeDeployRunner();
  const repos = createRepos();
  const catalog = createCatalog({ prices: { 'pro:1m': 129900 } }); // plain catalog plan, no offer wrapping needed here
  const commerce = createCommerce({ catalog });
  const api = fakeApi();
  const support = createSupport();
  const deployments = createDeployments();
  const h = createHandlers({ ownerId: OWNER, api, catalog, commerce, support, repos, deployments, deployRunner, startedAt: 0, now: () => 42000 });

  const order = commerce.createPurchase({ customerId: CUSTOMER, planCode: 'pro', durationCode: '1m' });
  await h.handleUpdate(cb(Number(OWNER), `paid:${order.id}`));

  assert.equal(deployments.listByCustomer(CUSTOMER).length, 0);
  const prompt = api.calls.find((c) => c.m === 'send' && /ready to configure/.test(c.text));
  assert.equal(prompt, undefined);
});
