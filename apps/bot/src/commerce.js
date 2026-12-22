'use strict';

const { computeExpiry, computeRenewalExpiry, DURATIONS } = require('../../../packages/licensing/src');

class CommerceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
  }
}

/**
 * Orders, manual payment confirmation and licences. Payments are confirmed only by the owner
 * (PAYMENT_PROVIDER=none), never by an unverified claim from the customer.
 * In-memory for now; the same contract will be backed by Postgres once migrations are approved.
 * @param {{ catalog: object, clock?: () => Date }} deps
 */
function createCommerce({ catalog, clock = () => new Date() }) {
  let seq = 0;
  const purchases = new Map();
  const licences = new Map();

  function priceFor(planCode, durationCode) {
    const plan = catalog.getPlan(planCode);
    if (!plan || !plan.enabled) throw new CommerceError('plan_unavailable', 'This plan is not available.');
    if (!DURATIONS[durationCode]) throw new CommerceError('bad_duration', 'Unknown duration.');
    const price = catalog.durationsFor(planCode).find((d) => d.code === durationCode).pricePaise;
    if (price === null) throw new CommerceError('price_not_set', 'Price is not set yet.');
    return price;
  }

  /** Creates (or returns the existing open) order for a new licence. */
  function createPurchase({ customerId, planCode, durationCode }) {
    const amountPaise = priceFor(planCode, durationCode);
    const open = [...purchases.values()].find(
      (p) => p.customerId === customerId && p.planCode === planCode && p.durationCode === durationCode &&
        p.kind === 'new' && p.status === 'awaiting_payment',
    );
    if (open) return { ...open, reused: true };
    const purchase = {
      id: ++seq,
      customerId,
      kind: 'new',
      planCode,
      durationCode,
      licenceId: null,
      amountPaise,
      status: 'awaiting_payment',
      createdAt: clock(),
    };
    purchases.set(purchase.id, purchase);
    return { ...purchase, reused: false };
  }

  /** Creates a renewal order for an existing licence owned by the same customer. */
  function createRenewal({ customerId, licenceId, durationCode }) {
    const licence = licences.get(licenceId);
    if (!licence || licence.customerId !== customerId) throw new CommerceError('not_found', 'Licence not found.');
    if (licence.durationCode === 'lifetime') throw new CommerceError('lifetime', 'Lifetime licences do not renew.');
    const amountPaise = priceFor(licence.planCode, durationCode);
    const purchase = {
      id: ++seq,
      customerId,
      kind: 'renewal',
      planCode: licence.planCode,
      durationCode,
      licenceId,
      amountPaise,
      status: 'awaiting_payment',
      createdAt: clock(),
    };
    purchases.set(purchase.id, purchase);
    return { ...purchase, reused: false };
  }

  /** Owner-only in the caller. Marks an order paid and grants or extends the licence. */
  function markPaid(purchaseId) {
    const purchase = purchases.get(purchaseId);
    if (!purchase) throw new CommerceError('not_found', 'Order not found.');
    if (purchase.status !== 'awaiting_payment') {
      throw new CommerceError('not_open', `Order is already ${purchase.status}.`);
    }
    const now = clock();
    let licence;
    if (purchase.kind === 'new') {
      licence = {
        id: `lic-${purchase.id}`,
        customerId: purchase.customerId,
        planCode: purchase.planCode,
        durationCode: purchase.durationCode,
        startsAt: now,
        expiresAt: computeExpiry(now, purchase.durationCode),
        status: 'active',
      };
      licences.set(licence.id, licence);
      purchase.licenceId = licence.id;
    } else {
      licence = licences.get(purchase.licenceId);
      licence.expiresAt = computeRenewalExpiry({
        currentExpiresAt: licence.expiresAt,
        now,
        durationCode: purchase.durationCode,
      });
      licence.status = 'active';
    }
    purchase.status = 'paid';
    purchase.paidAt = now;
    return { purchase: { ...purchase }, licence: { ...licence } };
  }

  function getPurchase(id) {
    const p = purchases.get(id);
    return p ? { ...p } : null;
  }

  function listLicences(customerId) {
    return [...licences.values()]
      .filter((l) => l.customerId === customerId)
      .map((l) => ({ ...l }));
  }

  const listAllLicences = () => [...licences.values()].map((l) => ({ ...l }));

  return { createPurchase, createRenewal, markPaid, getPurchase, listLicences, listAllLicences };
}

module.exports = { createCommerce, CommerceError };
