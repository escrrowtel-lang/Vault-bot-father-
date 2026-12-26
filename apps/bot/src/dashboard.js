'use strict';

const { findExpiring } = require('./expiry');

/**
 * Owner-overview counts: what needs attention right now. Reads existing
 * in-memory state only, writes nothing. Shared by the Telegram "Owner:
 * dashboard" screen and the read-only web admin panel, so the two never
 * drift into reporting different numbers for the same thing.
 * @param {{ commerce: object, support: object, repos: object, now?: () => number }} deps
 */
function dashboardStats({ commerce, support, repos, now = Date.now }) {
  const licences = commerce.listAllLicences();
  const registeredBots = repos.listOwner();
  return {
    pendingOrders: commerce.listOpenOrders().length,
    openTickets: support.listOpen().length,
    activeLicences: licences.filter((l) => l.status === 'active').length,
    expiringSoon: findExpiring(licences, new Date(now()), 7).length,
    registeredBots: registeredBots.length,
    visibleBots: registeredBots.filter((r) => r.enabled).length,
  };
}

module.exports = { dashboardStats };
