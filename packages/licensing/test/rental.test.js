'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/index');

const at = (iso) => new Date(iso);

test('15 days adds exactly 15 x 24 hours', () => {
  const exp = L.computeExpiry(at('2026-12-22T00:00:00Z'), '15d');
  assert.equal(exp.toISOString(), '2027-01-06T00:00:00.000Z');
});

test('1 month, 3 months, 6 months and 1 year use calendar months on the IST clock', () => {
  const start = at('2026-11-15T10:00:00+05:30');
  assert.equal(L.computeExpiry(start, '1m').toISOString(), at('2026-12-15T10:00:00+05:30').toISOString());
  assert.equal(L.computeExpiry(start, '3m').toISOString(), at('2027-02-15T10:00:00+05:30').toISOString());
  assert.equal(L.computeExpiry(start, '6m').toISOString(), at('2027-05-15T10:00:00+05:30').toISOString());
  assert.equal(L.computeExpiry(start, '1y').toISOString(), at('2027-11-15T10:00:00+05:30').toISOString());
});

test('month-end dates clamp to the last day of the target month', () => {
  const exp = L.computeExpiry(at('2026-01-31T10:00:00+05:30'), '1m');
  assert.equal(exp.toISOString(), at('2026-02-28T10:00:00+05:30').toISOString());
});

test('1 year from 29 Feb in a leap year clamps to 28 Feb', () => {
  const exp = L.computeExpiry(at('2028-02-29T09:00:00+05:30'), '1y');
  assert.equal(exp.toISOString(), at('2029-02-28T09:00:00+05:30').toISOString());
});

test('lifetime has no expiry', () => {
  assert.equal(L.computeExpiry(at('2026-12-22T00:00:00Z'), 'lifetime'), null);
  assert.equal(L.isLifetime('lifetime'), true);
  assert.equal(L.isLifetime('1m'), false);
});

test('renewing before expiry extends the existing expiry, not the renewal date', () => {
  const exp = L.computeRenewalExpiry({
    currentExpiresAt: at('2027-01-10T00:00:00+05:30'),
    now: at('2026-12-22T12:00:00+05:30'),
    durationCode: '1m',
  });
  assert.equal(exp.toISOString(), at('2027-02-10T00:00:00+05:30').toISOString());
});

test('renewing after expiry counts from the renewal moment', () => {
  const now = at('2026-12-22T12:00:00Z');
  const exp = L.computeRenewalExpiry({
    currentExpiresAt: at('2026-12-01T00:00:00Z'),
    now,
    durationCode: '15d',
  });
  assert.equal(exp.toISOString(), at('2027-01-06T12:00:00Z').toISOString());
});

test('unknown duration codes are rejected', () => {
  assert.throws(() => L.computeExpiry(new Date(), '2y'), RangeError);
});

test('list price: a promo price applies only inside its window', () => {
  const row = {
    pricePaise: 100000,
    promoPricePaise: 80000,
    promoEndsAt: at('2026-12-31T23:59:59Z'),
  };
  assert.equal(L.effectiveListPrice(row, at('2026-12-22T00:00:00Z')), 80000);
  assert.equal(L.effectiveListPrice(row, at('2027-01-02T00:00:00Z')), 100000);
});

test('unpriced durations cannot be sold', () => {
  assert.throws(
    () => L.effectiveListPrice({ pricePaise: null }, new Date()),
    (err) => err.code === 'NOT_PRICED',
  );
});

test('percentage promo rounds the discount down to the paisa', () => {
  const r = L.applyPromo({
    listPaise: 9999,
    now: at('2026-12-22T00:00:00Z'),
    promo: promo({ discountType: 'percent', discountValue: 10 }),
  });
  assert.deepEqual(r, { listPaise: 9999, discountPaise: 999, finalPaise: 9000 });
});

test('fixed promo never drives the price below zero', () => {
  const r = L.applyPromo({
    listPaise: 5000,
    now: at('2026-12-22T00:00:00Z'),
    promo: promo({ discountType: 'fixed_paise', discountValue: 99999 }),
  });
  assert.equal(r.finalPaise, 0);
  assert.equal(r.discountPaise, 5000);
});

test('promo validity is enforced: disabled, not started, expired, exhausted', () => {
  const now = at('2026-12-22T00:00:00Z');
  const codeOf = (err) => {
    try {
      L.applyPromo({ listPaise: 100, now, promo: err });
      return null;
    } catch (e) {
      return e.code;
    }
  };
  assert.equal(codeOf(promo({ isEnabled: false })), 'PROMO_DISABLED');
  assert.equal(codeOf(promo({ validFrom: at('2027-01-01T00:00:00Z') })), 'PROMO_NOT_STARTED');
  assert.equal(codeOf(promo({ expiresAt: at('2026-12-01T00:00:00Z') })), 'PROMO_EXPIRED');
  assert.equal(codeOf(promo({ maxRedemptions: 5, redemptionCount: 5 })), 'PROMO_EXHAUSTED');
});

test('formatInr renders paise as rupees with Indian grouping', () => {
  const s = L.formatInr(149900);
  assert.ok(s.includes('1,499.00'), s);
  assert.ok(s.includes('₹'), s);
  assert.throws(() => L.formatInr(-1));
});

function promo(overrides) {
  return {
    isEnabled: true,
    discountType: 'percent',
    discountValue: 10,
    validFrom: at('2026-01-01T00:00:00Z'),
    expiresAt: null,
    maxRedemptions: null,
    redemptionCount: 0,
    ...overrides,
  };
}
