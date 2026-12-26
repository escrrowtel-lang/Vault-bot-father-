'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCatalog } = require('../src/catalog');
const { createCommerce } = require('../src/commerce');
const { createSupport } = require('../src/support');
const { createRepos } = require('../src/repos');
const { dashboardStats } = require('../src/dashboard');

test('dashboardStats reads live counts and writes nothing', () => {
  const catalog = createCatalog({ prices: { 'pro:1m': 100 } });
  const commerce = createCommerce({ catalog });
  const support = createSupport();
  const repos = createRepos();

  repos.add({ name: 'Bot A', description: 'A bot worth renting out today', repositoryUrl: 'https://github.com/a/b' });
  const bot2 = repos.add({ name: 'Bot B', description: 'Another bot worth renting out', repositoryUrl: 'https://github.com/a/c' });
  repos.setEnabled(bot2.id, true);
  support.open({ customerId: '1', text: 'need help' });
  commerce.createPurchase({ customerId: '1', planCode: 'pro', durationCode: '1m' });

  const stats = dashboardStats({ commerce, support, repos });
  assert.deepEqual(stats, {
    pendingOrders: 1,
    openTickets: 1,
    activeLicences: 0,
    expiringSoon: 0,
    registeredBots: 2,
    visibleBots: 1,
  });

  // Reading stats twice must not change anything (no hidden write/side effect).
  assert.deepEqual(dashboardStats({ commerce, support, repos }), stats);
});

test('dashboardStats uses the injected clock for the expiring-soon window', () => {
  const { computeExpiry } = require('../../../packages/licensing/src');
  const catalog = createCatalog({ prices: { 'pro:1m': 100 } });
  const base = new Date('2026-01-01T00:00:00Z');
  const commerce = createCommerce({ catalog, clock: () => base });
  const support = createSupport();
  const repos = createRepos();

  const order = commerce.createPurchase({ customerId: '1', planCode: 'pro', durationCode: '1m' });
  commerce.markPaid(order.id);
  const expiresAt = computeExpiry(base, '1m');

  const farFromExpiry = dashboardStats({ commerce, support, repos, now: () => base.getTime() });
  assert.equal(farFromExpiry.expiringSoon, 0);

  const nearExpiry = dashboardStats({ commerce, support, repos, now: () => expiresAt.getTime() - 2 * 86_400_000 });
  assert.equal(nearExpiry.expiringSoon, 1);
  assert.equal(nearExpiry.activeLicences, 1);
});
