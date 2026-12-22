'use strict';

// Rental durations. Prices are NOT defined here; they live in plan_durations and are
// edited in the Owner Panel.
const DURATIONS = Object.freeze({
  '15d': Object.freeze({ code: '15d', label: '15 Days', unit: 'days', amount: 15 }),
  '1m': Object.freeze({ code: '1m', label: '1 Month', unit: 'months', amount: 1 }),
  '3m': Object.freeze({ code: '3m', label: '3 Months', unit: 'months', amount: 3 }),
  '6m': Object.freeze({ code: '6m', label: '6 Months', unit: 'months', amount: 6 }),
  '1y': Object.freeze({ code: '1y', label: '1 Year', unit: 'months', amount: 12 }),
  lifetime: Object.freeze({ code: 'lifetime', label: 'Lifetime', unit: 'lifetime', amount: null }),
});

const DURATION_CODES = Object.freeze(Object.keys(DURATIONS));

// Calendar months are counted on the Indian wall clock (IST, UTC+05:30, no DST), which is
// the clock customers see. Month-end dates clamp: 31 Jan + 1 month = 28/29 Feb.
const PLATFORM_UTC_OFFSET_MINUTES = 330;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

function assertDuration(code) {
  const d = DURATIONS[code];
  if (!d) throw new RangeError(`unknown duration code: ${code}`);
  return d;
}

/**
 * Adds calendar months using wall-clock fields in the platform offset.
 * @param {Date} date
 * @param {number} months
 * @param {number} [offsetMinutes]
 * @returns {Date}
 */
function addCalendarMonths(date, months, offsetMinutes = PLATFORM_UTC_OFFSET_MINUTES) {
  const wall = new Date(date.getTime() + offsetMinutes * MS_PER_MINUTE);
  const year = wall.getUTCFullYear();
  const targetMonth = wall.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(wall.getUTCDate(), lastDay);
  const shifted = new Date(
    Date.UTC(
      year,
      targetMonth,
      day,
      wall.getUTCHours(),
      wall.getUTCMinutes(),
      wall.getUTCSeconds(),
      wall.getUTCMilliseconds(),
    ),
  );
  return new Date(shifted.getTime() - offsetMinutes * MS_PER_MINUTE);
}

/**
 * Expiry for a new purchase starting at `startsAt`. Returns null for lifetime.
 * @param {Date} startsAt
 * @param {string} durationCode
 * @returns {Date|null}
 */
function computeExpiry(startsAt, durationCode) {
  const d = assertDuration(durationCode);
  if (d.unit === 'lifetime') return null;
  if (d.unit === 'days') return new Date(startsAt.getTime() + d.amount * MS_PER_DAY);
  return addCalendarMonths(startsAt, d.amount);
}

/**
 * Expiry after a successful renewal.
 *  - Renewing before expiry extends the existing expiry date.
 *  - Renewing after expiry (or with no expiry yet) counts from the renewal moment.
 * @param {{ currentExpiresAt: Date|null, now: Date, durationCode: string }} args
 * @returns {Date|null} null for lifetime
 */
function computeRenewalExpiry({ currentExpiresAt, now, durationCode }) {
  const d = assertDuration(durationCode);
  if (d.unit === 'lifetime') return null;
  const base = currentExpiresAt && currentExpiresAt.getTime() > now.getTime() ? currentExpiresAt : now;
  return computeExpiry(base, durationCode);
}

function isLifetime(durationCode) {
  return assertDuration(durationCode).unit === 'lifetime';
}

module.exports = {
  DURATIONS,
  DURATION_CODES,
  PLATFORM_UTC_OFFSET_MINUTES,
  addCalendarMonths,
  computeExpiry,
  computeRenewalExpiry,
  isLifetime,
};
