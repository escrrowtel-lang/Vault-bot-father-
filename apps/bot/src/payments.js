'use strict';

/**
 * Automatic payment matching for orders.
 * A payment source returns incoming transactions: { id, amountPaise, receivedAt }.
 * An order is confirmed only when exactly one unused transaction has the order's payable amount,
 * arrived after the order was created, and no other open order shares that amount.
 * Anything ambiguous is left for the owner to resolve manually. Nothing is confirmed on a guess.
 */

function matchPayments({ openOrders, transactions, usedTxIds }) {
  const matches = [];
  const ambiguous = [];
  const amountCount = new Map();
  for (const o of openOrders) {
    amountCount.set(o.payableAmountPaise, (amountCount.get(o.payableAmountPaise) || 0) + 1);
  }

  for (const order of openOrders) {
    if (amountCount.get(order.payableAmountPaise) > 1) {
      ambiguous.push(order.id);
      continue;
    }
    const candidates = transactions.filter(
      (t) =>
        !usedTxIds.has(t.id) &&
        t.amountPaise === order.payableAmountPaise &&
        t.receivedAt.getTime() >= order.createdAt.getTime(),
    );
    if (candidates.length === 1) {
      matches.push({ orderId: order.id, txId: candidates[0].id });
    } else if (candidates.length > 1) {
      ambiguous.push(order.id);
    }
  }
  return { matches, ambiguous };
}

/**
 * One verification pass: fetch transactions, confirm exact matches, remember used transactions.
 * @param {{ commerce: object, source: { fetchTransactions: () => Promise<Array> },
 *           usedTxIds: Set<string>, onConfirmed?: (order: object) => Promise<void> }} deps
 */
async function runAutoConfirm({ commerce, source, usedTxIds, onConfirmed }) {
  const transactions = await source.fetchTransactions();
  const { matches, ambiguous } = matchPayments({
    openOrders: commerce.listOpenOrders(),
    transactions,
    usedTxIds,
  });
  const confirmed = [];
  for (const m of matches) {
    usedTxIds.add(m.txId);
    const { purchase, licence } = commerce.markPaid(m.orderId);
    confirmed.push({ orderId: m.orderId, txId: m.txId, licenceId: licence.id });
    if (onConfirmed) await onConfirmed({ purchase, licence });
  }
  return { confirmed, ambiguous };
}

module.exports = { matchPayments, runAutoConfirm };
