'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCatalog } = require('../src/catalog');
const { createCommerce } = require('../src/commerce');
const { findStaleOrders, runUnpaidReminders } = require('../src/reminders');
const menus = require('../src/menus');

const HOUR = 3_600_000;
const NOW = new Date('2026-12-22T12:00:00Z');

function setup(createdAt) {
  const catalog = createCatalog({ prices: { 'pro:1m': 129900 } });
  const commerce = createCommerce({ catalog, clock: () => createdAt });
  const sent = [];
  const api = { sendMessage: async (chatId, text, markup) => sent.push({ chatId, text, markup }) };
  return { catalog, commerce, sent, api };
}

test('only open orders older than the threshold are stale', () => {
  const { commerce } = setup(new Date(NOW.getTime() - 7 * HOUR));
  commerce.createPurchase({ customerId: '42', planCode: 'pro', durationCode: '1m' });
  assert.equal(findStaleOrders(commerce.listOpenOrders(), NOW, 6).length, 1);
  assert.equal(findStaleOrders(commerce.listOpenOrders(), NOW, 8).length, 0);
});

test('reminder goes once per unpaid order with the exact amount', async () => {
  const { catalog, commerce, sent, api } = setup(new Date(NOW.getTime() - 7 * HOUR));
  const order = commerce.createPurchase({ customerId: '42', planCode: 'pro', durationCode: '1m' });
  const reminded = new Set();
  await runUnpaidReminders({ commerce, api, catalog, now: NOW, reminded, hours: 6 });
  await runUnpaidReminders({ commerce, api, catalog, now: NOW, reminded, hours: 6 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, 42);
  assert.ok(sent[0].text.includes(catalog.formatPrice(order.payableAmountPaise)));
});

test('customer My orders screen shows only that customer open orders', () => {
  const { catalog, commerce } = setup(NOW);
  commerce.createPurchase({ customerId: '42', planCode: 'pro', durationCode: '1m' });
  commerce.createPurchase({ customerId: '99', planCode: 'pro', durationCode: '1m' });
  const mine = commerce.listOpenOrders().filter((o) => String(o.customerId) === '42');
  const screen = menus.myOrdersMenu(mine, catalog);
  assert.match(screen.text, /Order #1/);
  assert.doesNotMatch(screen.text, /Order #2/);
  assert.match(menus.myOrdersMenu([], catalog).text, /no unpaid orders/);
});

test('customer main menu has My orders', () => {
  const data = menus.mainMenu({ isOwner: false }).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(data.includes('orders'));
});
