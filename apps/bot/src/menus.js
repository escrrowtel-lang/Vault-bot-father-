'use strict';

// Every screen is a text message plus an inline keyboard. Callback data stays under Telegram's 64-byte limit.
// Telegram Bot API 9.4+ colours a button with `style`: "danger" (red), "success" (green), "primary" (blue).
// Only the colour is set here; clients that do not support it show a normal button.
const STYLE_RULES = [
  [/cancel|reject|close|hide|repoen:\d+:off|tplpub:\d+:off|tplrev:\d+:rejected/i, 'danger'],
  [/^(buy|paid|rbuy|tplrev:\d+:approved|tplpub:\d+:on|repoen:\d+:on|wiz:save)$|^(buy|paid|rbuy):/, 'success'],
  [/^(plans|plan|dur|bot|bots|licences|renew|support|sup|owner:prices|owner:plan|setp|var|repo|tpl)/, 'primary'],
];
const styleFor = (text, data) => {
  const hit = STYLE_RULES.find(([re]) => re.test(data) || re.test(text));
  return hit ? hit[1] : undefined;
};
// Colour comes only from `style`; labels carry no decorative emoji.
const btn = (text, data) => {
  const style = styleFor(text, data);
  return style ? { text, callback_data: data, style } : { text, callback_data: data };
};

function mainMenu({ isOwner }) {
  const rows = [
    [btn('Plans', 'plans')],
    [btn('Bots', 'bots')],
    [btn('My licences', 'licences'), btn('My orders', 'orders')],
    [btn('Support', 'support')],
  ];
  if (isOwner) {
    rows.push([btn('Owner: dashboard', 'owner:dashboard')]);
    rows.push([btn('Owner: bots (add / edit)', 'owner:repos'), btn('Owner: orders', 'owner:orders')]);
    rows.push([btn('Owner: prices', 'owner:prices'), btn('Owner: templates', 'owner:templates')]);
  }
  return {
    text: 'Vault BotFather. Choose an option below.',
    reply_markup: { inline_keyboard: rows },
  };
}

/**
 * One-screen overview for the owner: what needs attention right now, plus
 * quick links into the screens that act on each number.
 * @param {{ pendingOrders: number, openTickets: number, activeLicences: number,
 *   expiringSoon: number, registeredBots: number, visibleBots: number }} stats
 */
function ownerDashboardMenu(stats) {
  const lines = [
    `🟡 Pending orders: ${stats.pendingOrders}`,
    `🟠 Open support tickets: ${stats.openTickets}`,
    `🔵 Active licences: ${stats.activeLicences} (${stats.expiringSoon} expiring within 7 days)`,
    `🟣 Bots: ${stats.registeredBots} registered, ${stats.visibleBots} visible to customers`,
  ];
  const rows = [
    [btn('Prices', 'owner:prices'), btn('Templates', 'owner:templates')],
    [btn('Bots', 'owner:repos')],
    [btn('Refresh', 'owner:dashboard')],
    [btn('Home', 'home')],
  ];
  return {
    text: `Owner dashboard\n\n${lines.join('\n')}\n\nUse /tickets and /expiring for the full lists.`,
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
  if (duration.pricePaise === null) {
    return {
      text: `${plan.name}, ${duration.label}: price not set yet. Please check again later.`,
      reply_markup: { inline_keyboard: [[btn('Back', `plan:${planCode}`)], [btn('Home', 'home')]] },
    };
  }
  return {
    text: `${plan.name}, ${duration.label}: ${catalog.formatPrice(duration.pricePaise)}\n\nTap Buy to place an order. The owner confirms payment manually.`,
    reply_markup: {
      inline_keyboard: [
        [btn('Buy', `buy:${planCode}:${durationCode}`)],
        [btn('Back', `plan:${planCode}`)],
        [btn('Home', 'home')],
      ],
    },
  };
}

function orderMenu(order, catalog) {
  const plan = catalog.getPlan(order.planCode);
  return {
    text: `Order #${order.id} created.\n${plan.name}, ${order.durationCode}\n\nPay exactly ${catalog.formatPrice(order.payableAmountPaise)}. The exact amount identifies your order.\nThe licence is activated automatically once payment is received.`,
    reply_markup: { inline_keyboard: [[btn('My licences', 'licences'), btn('Home', 'home')]] },
  };
}

function myOrdersMenu(orders, catalog) {
  if (orders.length === 0) {
    return {
      text: 'You have no unpaid orders.',
      reply_markup: { inline_keyboard: [[btn('Plans', 'plans'), btn('Home', 'home')]] },
    };
  }
  const lines = orders.map((o) => {
    const plan = catalog.getPlan(o.planCode);
    return `Order #${o.id}: ${plan ? plan.name : o.planCode}, ${o.durationCode}\nPay exactly ${catalog.formatPrice(o.payableAmountPaise)}`;
  });
  return {
    text: `Your unpaid orders\n\n${lines.join('\n\n')}\n\nThe licence starts automatically after payment is confirmed.`,
    reply_markup: { inline_keyboard: [[btn('My licences', 'licences'), btn('Home', 'home')]] },
  };
}

function licencesMenu(licences = [], catalog) {
  if (licences.length === 0) {
    return {
      text: 'You have no licences yet.',
      reply_markup: { inline_keyboard: [[btn('Plans', 'plans'), btn('Home', 'home')]] },
    };
  }
  const lines = licences.map((l) => {
    const plan = catalog.getPlan(l.planCode);
    const until = l.expiresAt ? l.expiresAt.toISOString().slice(0, 10) : 'lifetime';
    return `${plan ? plan.name : l.planCode}: ${l.status}, until ${until}`;
  });
  const rows = licences
    .filter((l) => l.durationCode !== 'lifetime')
    .map((l) => [btn(`Renew ${l.planCode} (${l.id})`, `renew:${l.id}`)]);
  rows.push([btn('Home', 'home')]);
  return { text: `Your licences\n\n${lines.join('\n')}`, reply_markup: { inline_keyboard: rows } };
}

function renewMenu(licence, catalog) {
  const rows = catalog.durationsFor(licence.planCode)
    .filter((d) => d.pricePaise !== null && d.code !== 'lifetime')
    .map((d) => [btn(`${d.label}: ${catalog.formatPrice(d.pricePaise)}`, `rbuy:${licence.id}:${d.code}`)]);
  rows.push([btn('Back', 'licences')]);
  return { text: 'Choose a renewal period:', reply_markup: { inline_keyboard: rows } };
}

function ownerConfirmMenu(order) {
  return {
    text: `New order #${order.id} (${order.kind}) from customer ${order.customerId}: ${order.planCode}, ${order.durationCode}, expected ${order.payableAmountPaise} paise.`,
    reply_markup: { inline_keyboard: [[btn('Mark as paid', `paid:${order.id}`)]] },
  };
}

function ownerPlanMenu(catalog, planCode) {
  const plan = catalog.getPlan(planCode);
  if (!plan || !plan.enabled) return ownerPricesMenu(catalog);
  const rows = catalog.durationsFor(planCode).map((d) => [
    btn(`${d.label}: ${catalog.formatPrice(d.pricePaise)} (set)`, `setp:${planCode}:${d.code}`),
  ]);
  rows.push([btn('Back to prices', 'owner:prices')]);
  return { text: `Set prices for ${plan.name} (INR):`, reply_markup: { inline_keyboard: rows } };
}

function askPriceMenu(catalog, planCode, durationCode) {
  const plan = catalog.getPlan(planCode);
  const d = catalog.durationsFor(planCode).find((x) => x.code === durationCode);
  return {
    text: `Send the new price for ${plan.name}, ${d.label}, in rupees (example: 1299 or 1299.50).\nSend /cancel to stop.`,
    reply_markup: { inline_keyboard: [[btn('Cancel', 'owner:prices')]] },
  };
}

function ownerTemplatesMenu(templates) {
  const list = templates.list();
  const lines = list.length
    ? list.map((t) => `#${t.id} ${t.name}: ${t.reviewStatus}${t.published ? ', published' : ''}`)
    : ['No templates yet.'];
  const rows = list.map((t) => [btn(`#${t.id} ${t.name}`, `tpl:${t.id}`)]);
  rows.push([btn('Add template', 'tpl:add')]);
  rows.push([btn('Home', 'home')]);
  return { text: `Templates (owner)\n\n${lines.join('\n')}`, reply_markup: { inline_keyboard: rows } };
}

function templateDetailMenu(t) {
  const rows = [];
  if (t.reviewStatus !== 'approved') rows.push([btn('Approve', `tplrev:${t.id}:approved`)]);
  if (t.reviewStatus !== 'rejected') rows.push([btn('Reject', `tplrev:${t.id}:rejected`)]);
  if (t.reviewStatus === 'approved') {
    rows.push([btn(t.published ? 'Unpublish' : 'Publish', `tplpub:${t.id}:${t.published ? 'off' : 'on'}`)]);
  }
  rows.push([btn('Back to templates', 'owner:templates')]);
  return {
    text: `#${t.id} ${t.name}\n${t.repositoryUrl}\nReview: ${t.reviewStatus}${t.published ? ', published' : ', not published'}`,
    reply_markup: { inline_keyboard: rows },
  };
}

function askTemplateMenu() {
  return {
    text: 'Send the template as: Name | https://github.com/owner/repo\nSend /cancel to stop.',
    reply_markup: { inline_keyboard: [[btn('Cancel', 'owner:templates')]] },
  };
}

function botsMenu(publicRepos) {
  const lines = publicRepos.length ? publicRepos.map((r) => `${r.name}: ${r.description}`) : ['No bots available yet.'];
  const rows = publicRepos.map((r) => [btn(r.name, `bot:${r.id}`)]);
  rows.push([btn('Home', 'home')]);
  return { text: `Available bots\n\n${lines.join('\n')}`, reply_markup: { inline_keyboard: rows } };
}

function botDetailMenu(r) {
  const variations = r.variations.filter((v) => v.enabled);
  const lines = variations.length
    ? variations.map((v) => `${v.name}: ${v.cpu} CPU, ${v.ramMb} MB RAM, ${v.diskMb} MB disk${v.maxUsers ? `, up to ${v.maxUsers} users` : ''}`)
    : ['No variations are open yet.'];
  const rows = variations.map((v) => [btn(v.name, `plan:bot-${r.id}-${v.id}`)]);
  rows.push([btn('Back to bots', 'bots')]);
  return {
    text: `${r.name}\n\n${r.description}\n\n${lines.join('\n')}`,
    reply_markup: { inline_keyboard: rows },
  };
}

function ownerReposMenu(repos) {
  const lines = repos.length
    ? repos.map((r) => `#${r.id} ${r.name}: ${r.enabled ? 'visible' : 'hidden'}`)
    : ['No bots registered yet.'];
  const rows = repos.map((r) => [btn(`#${r.id} ${r.name}`, `orepo:${r.id}`)]);
  rows.push([btn('Add bot', 'repo:add')]);
  rows.push([btn('Home', 'home')]);
  return { text: `Bots (owner)\n\n${lines.join('\n')}`, reply_markup: { inline_keyboard: rows } };
}

function ownerOrdersMenu(orders, catalog) {
  const lines = orders.length
    ? orders.map((o) => {
        const plan = catalog.getPlan(o.planCode);
        return `#${o.id} ${o.kind}: ${plan ? plan.name : o.planCode}, ${o.durationCode}, ${catalog.formatPrice(o.payableAmountPaise)} (customer ${o.customerId})`;
      })
    : ['No open orders.'];
  const rows = orders.map((o) => [btn(`Mark #${o.id} as paid`, `paid:${o.id}`)]);
  rows.push([btn('Home', 'home')]);
  return { text: `Open orders\n\n${lines.join('\n')}`, reply_markup: { inline_keyboard: rows } };
}

function ownerRepoMenu(r) {
  const env = r.envFields.length
    ? r.envFields.map((f) => `${f.key}${f.required ? '' : ' (optional)'}${f.secret ? ' [secret]' : ''}`).join('\n')
    : 'none defined yet';
  const rows = [[btn(r.enabled ? 'Hide from customers' : 'Show to customers', `repoen:${r.id}:${r.enabled ? 'off' : 'on'}`)]];
  for (const v of r.variations) rows.push([btn(`Prices: ${v.name}`, `owner:plan:bot-${r.id}-${v.id}`)]);
  rows.push([btn('Add variation', `var:add:${r.id}`)]);
  rows.push([btn('Back to bots', 'owner:repos')]);
  return {
    text: `#${r.id} ${r.name}\n${r.description}\n\nRepository (owner only): ${r.repositoryUrl}\nDatabase: ${r.databaseType}\nEnv fields:\n${env}\n\nStatus: ${r.enabled ? 'visible' : 'hidden'}`,
    reply_markup: { inline_keyboard: rows },
  };
}

function askVariationMenu(repoId) {
  return {
    text: `Send a variation for bot #${repoId} as:\nName | CPU cores | RAM MB | Disk MB | Max users (or -)\nExample: Basic | 0.5 | 512 | 2048 | -\nSend /cancel to stop.`,
    reply_markup: { inline_keyboard: [[btn('Cancel', `orepo:${repoId}`)]] },
  };
}

function askRepoMenu() {
  return {
    text: 'Send the bot as: Name | Short description | https://github.com/owner/repo\nSend /cancel to stop.',
    reply_markup: { inline_keyboard: [[btn('Cancel', 'owner:repos')]] },
  };
}

function supportMenu() {
  return {
    text: 'Send a message to the owner and you will get a reply here.',
    reply_markup: {
      inline_keyboard: [[btn('Write to owner', 'sup:new')], [btn('Home', 'home')]],
    },
  };
}

function askSupportMenu() {
  return {
    text: 'Type your message now. Send /cancel to stop.',
    reply_markup: { inline_keyboard: [[btn('Cancel', 'support')]] },
  };
}

function ownerPricesMenu(catalog) {
  const lines = [];
  const rows = [];
  for (const p of catalog.listPlans()) {
    if (!p.enabled) continue;
    const parts = catalog.durationsFor(p.code).map((d) => `${d.code}: ${catalog.formatPrice(d.pricePaise)}`);
    lines.push(`${p.name}: ${parts.join(' | ')}`);
    rows.push([btn(`Edit ${p.name}`, `owner:plan:${p.code}`)]);
  }
  rows.push([btn('Home', 'home')]);
  return {
    text: `Prices (owner view)\n\n${lines.join('\n')}`,
    reply_markup: { inline_keyboard: rows },
  };
}

module.exports = {
  mainMenu,
  ownerDashboardMenu,
  plansMenu,
  planMenu,
  durationMenu,
  licencesMenu,
  myOrdersMenu,
  renewMenu,
  orderMenu,
  ownerConfirmMenu,
  supportMenu,
  askSupportMenu,
  ownerPricesMenu,
  ownerPlanMenu,
  askPriceMenu,
  ownerTemplatesMenu,
  botsMenu,
  botDetailMenu,
  ownerReposMenu,
  ownerRepoMenu,
  ownerOrdersMenu,
  askRepoMenu,
  askVariationMenu,
  templateDetailMenu,
  askTemplateMenu,
};
