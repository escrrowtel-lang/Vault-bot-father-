'use strict';

const { DURATION_CODES } = require('../../../packages/licensing/src');

// Offer codes for bot variations look like "bot-<repoId>-<variationId>". They reuse the same
// plan, price, order and licence flows as the global plans, so nothing else needs to change.
const CODE = /^bot-(\d+)-(\d+)$/;

/**
 * Wraps the global catalog so bot variations behave like plans.
 * @param {{ base: object, repos: object }} deps
 */
function createOfferCatalog({ base, repos }) {
  function variationOf(code) {
    const m = CODE.exec(String(code || ''));
    if (!m) return null;
    const r = repos.get(Number(m[1]));
    const v = r && r.variations.find((x) => x.id === Number(m[2]));
    return r && v ? { repo: r, variation: v } : null;
  }

  function getPlan(code) {
    if (!CODE.test(String(code || ''))) return base.getPlan(code);
    const found = variationOf(code);
    if (!found) return null;
    const { repo, variation: v } = found;
    return {
      code,
      name: `${repo.name} (${v.name})`,
      cpu: v.cpu,
      ramMb: v.ramMb,
      diskMb: v.diskMb,
      maxUsers: v.maxUsers,
      enabled: repo.enabled && v.enabled,
    };
  }

  function durationsFor(code) {
    if (!CODE.test(String(code || ''))) return base.durationsFor(code);
    const found = variationOf(code);
    const prices = found ? found.variation.prices : {};
    return DURATION_CODES.map((d) => ({
      code: d,
      label: base.durationsFor('starter').find((x) => x.code === d).label,
      pricePaise: prices[d] ?? null,
    }));
  }

  function setPrice(code, durationCode, paise) {
    if (!CODE.test(String(code || ''))) return base.setPrice(code, durationCode, paise);
    const m = CODE.exec(code);
    repos.setVariationPrice(Number(m[1]), Number(m[2]), durationCode, paise);
  }

  return {
    listPlans: base.listPlans,
    getPlan,
    durationsFor,
    setPrice,
    formatPrice: base.formatPrice,
  };
}

const offerCode = (repoId, variationId) => `bot-${repoId}-${variationId}`;

module.exports = { createOfferCatalog, offerCode, CODE };
