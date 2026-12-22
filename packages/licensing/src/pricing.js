'use strict';

/** Errors a customer can be shown. Codes are stable; messages are safe to display. */
class PricingError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
  }
}

function assertNonNegativeInt(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PricingError('INVALID_AMOUNT', `${name} must be a non-negative integer in paise`);
  }
}

/**
 * Price a customer sees for a duration before any promo code. A time-limited promotional
 * price replaces the regular price only while it is active.
 * @param {{ pricePaise: number|null, promoPricePaise?: number|null, promoEndsAt?: Date|null }} row
 * @param {Date} now
 * @returns {number} list price in paise
 */
function effectiveListPrice(row, now) {
  if (row.pricePaise === null || row.pricePaise === undefined) {
    throw new PricingError('NOT_PRICED', 'This duration does not have a price yet');
  }
  assertNonNegativeInt(row.pricePaise, 'pricePaise');
  const promoActive =
    row.promoPricePaise !== null &&
    row.promoPricePaise !== undefined &&
    row.promoEndsAt &&
    now.getTime() < row.promoEndsAt.getTime();
  if (promoActive) {
    assertNonNegativeInt(row.promoPricePaise, 'promoPricePaise');
    return row.promoPricePaise;
  }
  return row.pricePaise;
}

/**
 * Checks that a promo code can be used now. Throws PricingError with a specific code.
 * @param {object} promo
 * @param {Date} now
 */
function assertPromoUsable(promo, now) {
  if (!promo.isEnabled) throw new PricingError('PROMO_DISABLED', 'This promo code is not active');
  if (promo.validFrom && now.getTime() < promo.validFrom.getTime()) {
    throw new PricingError('PROMO_NOT_STARTED', 'This promo code is not active yet');
  }
  if (promo.expiresAt && now.getTime() >= promo.expiresAt.getTime()) {
    throw new PricingError('PROMO_EXPIRED', 'This promo code has expired');
  }
  if (promo.maxRedemptions !== null && promo.maxRedemptions !== undefined
      && promo.redemptionCount >= promo.maxRedemptions) {
    throw new PricingError('PROMO_EXHAUSTED', 'This promo code has been fully used');
  }
}

/**
 * Applies a promo to a list price. Percentage discounts round down to the paisa.
 * A discount can never make the price negative.
 * @param {{ listPaise: number, promo?: object|null, now: Date }} args
 * @returns {{ listPaise: number, discountPaise: number, finalPaise: number }}
 */
function applyPromo({ listPaise, promo, now }) {
  assertNonNegativeInt(listPaise, 'listPaise');
  if (!promo) return { listPaise, discountPaise: 0, finalPaise: listPaise };
  assertPromoUsable(promo, now);

  let discountPaise;
  if (promo.discountType === 'percent') {
    if (!Number.isInteger(promo.discountValue) || promo.discountValue <= 0 || promo.discountValue > 100) {
      throw new PricingError('INVALID_PROMO', 'Promo percentage must be between 1 and 100');
    }
    discountPaise = Math.floor((listPaise * promo.discountValue) / 100);
  } else if (promo.discountType === 'fixed_paise') {
    assertNonNegativeInt(promo.discountValue, 'discountValue');
    discountPaise = Math.min(promo.discountValue, listPaise);
  } else {
    throw new PricingError('INVALID_PROMO', 'Unknown promo discount type');
  }
  return { listPaise, discountPaise, finalPaise: listPaise - discountPaise };
}

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

/** Formats paise as a rupee amount for Telegram messages, e.g. 149900 -> "₹1,499.00". */
function formatInr(paise) {
  assertNonNegativeInt(paise, 'paise');
  return INR.format(paise / 100);
}

module.exports = { PricingError, effectiveListPrice, assertPromoUsable, applyPromo, formatInr };
