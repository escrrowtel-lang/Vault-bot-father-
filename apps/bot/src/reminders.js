'use strict';

const HOUR_MS = 3_600_000;

/** Open orders older than `hours` from `now`. */
function findStaleOrders(orders, now, hours = 6) {
  const cutoff = now.getTime() - hours * HOUR_MS;
  return orders.filter((o) => o.status === 'awaiting_payment' && o.createdAt.getTime() <= cutoff);
}

/**
 * Nudges a customer once per unpaid order. `reminded` holds "order@<id>" keys so repeated runs stay quiet.
 * Uses the exact payable amount, because that amount is what identifies the order.
 */
async function runUnpaidReminders({ commerce, api, catalog, now, reminded, hours = 6 }) {
  const sent = [];
  for (const order of findStaleOrders(commerce.listOpenOrders(), now, hours)) {
    const key = `order@${order.id}`;
    if (reminded.has(key)) continue;
    reminded.add(key);
    const plan = catalog.getPlan(order.planCode);
    const name = plan ? plan.name : order.planCode;
    await api.sendMessage(
      Number(order.customerId),
      `Reminder: order #${order.id} (${name}, ${order.durationCode}) is still unpaid.\n` +
        `Pay exactly ${catalog.formatPrice(order.payableAmountPaise)} to activate it.`,
      { inline_keyboard: [[{ text: 'My orders', callback_data: 'orders', style: 'primary' }]] },
    );
    sent.push(key);
  }
  return sent;
}

module.exports = { findStaleOrders, runUnpaidReminders };
