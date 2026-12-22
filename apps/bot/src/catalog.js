'use strict';

const { DURATIONS, DURATION_CODES, formatInr } = require('../../../packages/licensing/src');

// Mirrors the seed in migrations/0006_seed_plans.sql. Prices are unset until the Owner sets them;
// once the database is wired (after migrations are approved) this store is replaced by Postgres.
const PLAN_SEED = [
  { code: 'starter', name: 'Starter', cpu: 0.25, ramMb: 256, diskMb: 1024, enabled: true },
  { code: 'basic', name: 'Basic', cpu: 0.5, ramMb: 512, diskMb: 2048, enabled: true },
  { code: 'standard', name: 'Standard', cpu: 1, ramMb: 2048, diskMb: 5120, enabled: true },
  { code: 'pro', name: 'Pro', cpu: 2, ramMb: 4096, diskMb: 10240, enabled: true },
  { code: 'business', name: 'Business', cpu: 3, ramMb: 6144, diskMb: 20480, enabled: true },
  { code: 'premium', name: 'Premium', cpu: 4, ramMb: 8192, diskMb: 30720, enabled: true },
  { code: 'enterprise', name: 'Enterprise', cpu: null, ramMb: null, diskMb: null, enabled: false },
];

/**
 * In-memory catalog. prices map: `${planCode}:${durationCode}` -> paise (integer).
 * @param {{ prices?: Record<string, number> }} [opts]
 */
function createCatalog({ prices = {} } = {}) {
  const priceMap = new Map(Object.entries(prices));

  function priceOf(planCode, durationCode) {
    return priceMap.has(`${planCode}:${durationCode}`) ? priceMap.get(`${planCode}:${durationCode}`) : null;
  }

  function setPrice(planCode, durationCode, paise) {
    if (!DURATIONS[durationCode]) throw new RangeError(`unknown duration: ${durationCode}`);
    if (!Number.isInteger(paise) || paise < 0) throw new RangeError('price must be a non-negative integer (paise)');
    priceMap.set(`${planCode}:${durationCode}`, paise);
  }

  function getPlan(code) {
    return PLAN_SEED.find((p) => p.code === code) || null;
  }

  function listPlans() {
    return PLAN_SEED.map((p) => ({ ...p }));
  }

  function durationsFor(planCode) {
    return DURATION_CODES.map((code) => ({
      code,
      label: DURATIONS[code].label,
      pricePaise: priceOf(planCode, code),
    }));
  }

  function formatPrice(paise) {
    return paise === null ? 'price not set' : formatInr(paise);
  }

  return { listPlans, getPlan, durationsFor, setPrice, formatPrice };
}

/**
 * Parses "1299" or "1299.5" or "1299.50" rupees into integer paise. Returns null if invalid or zero.
 * Never uses floating point arithmetic for money.
 */
function parseRupeesToPaise(text) {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] || '0').padEnd(2, '0'));
  return paise > 0 ? paise : null;
}

module.exports = { createCatalog, PLAN_SEED, parseRupeesToPaise };
