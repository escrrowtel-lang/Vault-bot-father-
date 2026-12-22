'use strict';

const DAY_MS = 86_400_000;

/** Licences that are active, not lifetime, and expire within `days` from `now`. */
function findExpiring(licences, now, days = 3) {
  const horizon = now.getTime() + days * DAY_MS;
  return licences.filter(
    (l) => l.status === 'active' && l.expiresAt !== null && l.expiresAt.getTime() > now.getTime() &&
      l.expiresAt.getTime() <= horizon,
  );
}

/**
 * Sends one reminder per licence per expiry date. `reminded` remembers "licenceId@date" keys
 * so repeated runs do not spam the customer.
 */
async function runExpiryReminders({ commerce, api, now, reminded, days = 3 }) {
  const sent = [];
  for (const lic of findExpiring(commerce.listAllLicences(), now, days)) {
    const day = lic.expiresAt.toISOString().slice(0, 10);
    const key = `${lic.id}@${day}`;
    if (reminded.has(key)) continue;
    reminded.add(key);
    await api.sendMessage(
      Number(lic.customerId),
      `Your licence ${lic.id} expires on ${day}. Open My licences to renew.`,
    );
    sent.push(key);
  }
  return sent;
}

module.exports = { findExpiring, runExpiryReminders };
