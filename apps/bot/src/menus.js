'use strict';

// Every screen is a text message plus an inline keyboard. Callback data stays under Telegram's 64-byte limit.
const btn = (text, data) => ({ text, callback_data: data });

function mainMenu({ isOwner }) {
  const rows = [
    [btn('Plans', 'plans')],
    [btn('My licences', 'licences'), btn('Support', 'support')],
  ];
  if (isOwner) rows.push([btn('Owner: prices', 'owner:prices')]);
  return {
    text: 'Vault BotFather. Choose an option below.',
    reply_markup: { inline_keyboard: rows },
  };
}

function plansMenu(catalog) {
  const rows = catalog.listPlans().map((p) => [
    btn(p.enabled ? p.name : `${p.name} (contact owner)`, `plan:${p.code}`),
  ]);
  rows.push([btn('Back', 'home')]);
  return { text: 'Choose a hosting plan:', reply_markup: { inline_keyboard: rows } };
}

function planMenu(catalog, planCode) {
  const plan = catalog.getPlan(planCode);
  if (!plan) return plansMenu(catalog);
  if (!plan.enabled) {
    return {
      text: `${plan.name}: custom plan. Contact the owner for details.`,
      reply_markup: { inline_keyboard: [[btn('Back to plans', 'plans')]] },
    };
  }
  const resources = `${plan.cpu} vCPU, ${plan.ramMb} MB RAM, ${plan.diskMb} MB disk`;
  const durations = catalog.durationsFor(planCode);
  const rows = durations.map((d) => [
    btn(`${d.label}: ${catalog.formatPrice(d.pricePaise)}`, `dur:${planCode}:${d.code}`),
  ]);
  rows.push([btn('Back to plans', 'plans')]);
  return {
    text: `${plan.name}\n${resources}\n\nPick a rental duration:`,
    reply_markup: { inline_keyboard: rows },
  };
}

function durationMenu(catalog, planCode, durationCode) {
  const plan = catalog.getPlan(planCode);
  const duration = catalog.durationsFor(planCode).find((d) => d.code === durationCode);
  if (!plan || !duration) return plansMenu(catalog);
  const priced = duration.pricePaise !== null;
  const text = priced
    ? `${plan.name}, ${duration.label}: ${catalog.formatPrice(duration.pricePaise)}\n\nPurchase is not open yet. Payments come in a later stage.`
    : `${plan.name}, ${duration.label}: price not set yet. Please check again later.`;
  return {
    text,
    reply_markup: { inline_keyboard: [[btn('Back', `plan:${planCode}`)], [btn('Home', 'home')]] },
  };
}

function licencesMenu() {
  return {
    text: 'You have no licences yet.',
    reply_markup: { inline_keyboard: [[btn('Plans', 'plans'), btn('Home', 'home')]] },
  };
}

function supportMenu() {
  return {
    text: 'Support is coming in a later stage. For now, message the owner directly.',
    reply_markup: { inline_keyboard: [[btn('Home', 'home')]] },
  };
}

function ownerPricesMenu(catalog) {
  const lines = [];
  const rows = [];
  for (const p of catalog.listPlans()) {
    if (!p.enabled) continue;
    const parts = catalog.durationsFor(p.code).map((d) => `${d.code}: ${catalog.formatPrice(d.pricePaise)}`);
    lines.push(`${p.name}: ${parts.join(' | ')}`);
    rows.push([btn(`Edit ${p.name}`, `plan:${p.code}`)]);
  }
  rows.push([btn('Home', 'home')]);
  return {
    text: `Prices (owner view)\n\n${lines.join('\n')}`,
    reply_markup: { inline_keyboard: rows },
  };
}

module.exports = {
  mainMenu,
  plansMenu,
  planMenu,
  durationMenu,
  licencesMenu,
  supportMenu,
  ownerPricesMenu,
};
