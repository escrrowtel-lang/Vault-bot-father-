'use strict';

const menus = require('./menus');
const { CommerceError } = require('./commerce');
const { parseRupeesToPaise } = require('./catalog');
const { SupportError } = require('./support');
const { findExpiring } = require('./expiry');
const { dashboardStats: computeDashboardStats } = require('./dashboard');
const { DURATION_CODES } = require('../../../packages/licensing/src');
const { RepoError } = require('./repos');
const wizard = require('./wizard');
const envWizard = require('./envWizard');
const { CODE: OFFER_CODE } = require('./offers');
const { assertCapacity } = require('../../../packages/deployer/src');

/**
 * Routes Telegram updates to screens and commerce actions.
 * Owner status comes only from the sender's Telegram id, never from user-typed text.
 * @param {{
 *   ownerId: bigint|null,
 *   api: { sendMessage: Function, editMessageText: Function, answerCallbackQuery: Function },
 *   catalog: object, commerce: object,
 *   now?: () => number, startedAt?: number, logger?: { info?: Function, warn?: Function }
 * }} deps
 */
function createHandlers({
  ownerId, api, catalog, commerce, support, repos,
  paymentWatchers = null, deployments = null, deployRunner = null, hostCapacity = null,
  now = Date.now, startedAt = Date.now(), logger,
}) {
  const owner = ownerId === null || ownerId === undefined ? null : String(ownerId);
  const isOwnerId = (id) => owner !== null && id !== undefined && String(id) === owner;
  const ownerChat = () => Number(ownerId);

  // In-memory: the owner's pending price edit (plan and duration), cleared on use or /cancel.
  let pendingPrice = null;
  let repoWizard = null; // owner's in-progress bot form
  let pendingVariation = null; // repo id waiting for a variation line
  const pendingSupport = new Set(); // customer ids waiting to type a support message
  const pendingBinance = new Map(); // customer id -> order id waiting for a Binance transaction id
  const pendingDeploy = new Map(); // customer id -> deployment id waiting for env values
  const envWizards = new Map(); // customer id -> in-progress envWizard state

  /** Where (and whether) to show automatic payment destinations on an order screen. */
  function paymentInfoFor(order) {
    if (!paymentWatchers) return {};
    const info = {};
    if (paymentWatchers.upiConfigured) info.upiId = paymentWatchers.upiId;
    if (paymentWatchers.binanceConfigured) {
      const cents = paymentWatchers.usdtCentsFor(order);
      if (cents !== null) {
        info.binancePayId = paymentWatchers.binancePayId;
        info.binanceUsdt = (cents / 100).toFixed(2);
      }
    }
    return info;
  }

  function paidMessage(purchase, licence) {
    return {
      text: `Payment confirmed for order #${purchase.id}. Licence ${licence.id} is active until ${
        licence.expiresAt ? licence.expiresAt.toISOString().slice(0, 10) : 'lifetime'
      }.`,
      reply_markup: {
        inline_keyboard: [[{ text: 'Bots', callback_data: 'bots', style: 'primary' }, { text: 'My licences', callback_data: 'licences', style: 'primary' }]],
      },
    };
  }

  /** Throws CAPACITY_EXCEEDED if this plan would overcommit the host; no-ops if not configured. */
  function checkHostCapacity(plan) {
    if (!hostCapacity || hostCapacity.totalCpu == null || hostCapacity.totalRamMb == null) return;
    const used = deployments.usage();
    assertCapacity(
      { cpu: plan.cpu, ramMb: plan.ramMb },
      {
        totalCpu: hostCapacity.totalCpu,
        totalRamMb: hostCapacity.totalRamMb,
        reserveCpu: hostCapacity.reserveCpu ?? 0,
        reserveMemoryMb: hostCapacity.reserveMemoryMb ?? 0,
        usedCpu: used.cpu,
        usedRamMb: used.ramMb,
      },
    );
  }

  /** Runs the real build + provision steps for one deployment and reports the outcome. */
  async function finishDeployment(deploymentId, env = {}) {
    const d = deployments.get(deploymentId);
    if (!d) return;
    const repo = repos.get(d.repoId);
    deployments.setStatus(deploymentId, 'deploying');
    try {
      const result = await deployRunner.deploy({
        deploymentId,
        repositoryUrl: repo.repositoryUrl,
        plan: { code: `bot-${d.repoId}-${d.variationId}`, ...d.plan },
        env,
        usedPorts: deployments.listPorts(),
      });
      deployments.markRunning(deploymentId, result);
      await api.sendMessage(Number(d.customerId), `Your bot "${repo.name}" is live now.`);
    } catch (err) {
      deployments.markFailed(deploymentId, err.message);
      logger?.warn?.('deployment failed', { deploymentId, error: err.message });
      await api.sendMessage(
        Number(d.customerId),
        `Deployment failed: ${err.message}\nThe owner has been notified and will help sort this out.`,
      );
      if (owner !== null) {
        await api.sendMessage(ownerChat(), `Deployment #${deploymentId} (${repo.name}, customer ${d.customerId}) failed: ${err.message}`);
      }
    }
  }

  /** A paid bot-licence (planCode "bot-<repoId>-<variationId>") kicks off env collection and deployment. */
  async function maybeStartDeployment(purchase, licence) {
    if (!deployments || !deployRunner) return; // deployment pipeline not wired (e.g. older callers/tests)
    const m = OFFER_CODE.exec(String(purchase.planCode || ''));
    if (!m) return; // a plain hosting-plan purchase, not tied to any one bot
    const repoId = Number(m[1]);
    const variationId = Number(m[2]);
    const repo = repos.get(repoId);
    if (!repo) return;
    const plan = catalog.getPlan(purchase.planCode);
    try {
      checkHostCapacity(plan);
    } catch (err) {
      await api.sendMessage(
        Number(purchase.customerId),
        `Your bot "${repo.name}" is paid for, but there's no server capacity to deploy it right now. The owner has been notified and will sort this out shortly.`,
      );
      if (owner !== null) {
        await api.sendMessage(
          ownerChat(),
          `No host capacity for order #${purchase.id} (${repo.name}, customer ${purchase.customerId}, plan ${purchase.planCode}): ${err.message}`,
        );
      }
      logger?.warn?.('deployment deferred: no host capacity', { planCode: purchase.planCode, error: err.message });
      return;
    }
    const d = deployments.create({
      customerId: purchase.customerId,
      licenceId: licence.id,
      repoId,
      variationId,
      plan: { cpu: plan.cpu, ramMb: plan.ramMb, diskMb: plan.diskMb },
    });
    const fields = repo.envFields;
    if (fields.length === 0) {
      await finishDeployment(d.id, {});
      return;
    }
    pendingDeploy.set(String(purchase.customerId), d.id);
    envWizards.set(String(purchase.customerId), envWizard.start(fields));
    const p = envWizard.prompt(envWizards.get(String(purchase.customerId)));
    await api.sendMessage(Number(purchase.customerId), `Your bot "${repo.name}" is ready to configure.\n${p.text}`);
  }

  /** Common path for every way an order can get paid: owner click, UPI auto-match, Binance submission. */
  async function onPaid(purchase, licence) {
    const screen = paidMessage(purchase, licence);
    await api.sendMessage(Number(purchase.customerId), screen.text, screen.reply_markup);
    await maybeStartDeployment(purchase, licence);
  }

  const commandOf = (text) => text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();

  function wizardMarkup(res) {
    const rows = res.buttons ? res.buttons.slice() : [];
    rows.push([{ text: 'Cancel', callback_data: 'owner:repos', style: 'danger' }]);
    return { inline_keyboard: rows };
  }

  function wizardReply(res) {
    return res.error ? `${res.error}\n\n${res.text}` : res.text;
  }

  const dashboardStats = () => computeDashboardStats({ commerce, support, repos, now });

  async function handleSupportCommand(msg, command) {
    const rest = msg.text.trim().split(/\s+/).slice(1).join(' ');
    try {
      if (command === '/tickets') {
        const open = support.listOpen();
        const lines = open.length
          ? open.map((t) => `#${t.id} from ${t.customerId}: ${t.messages.at(-1).text.slice(0, 80)}`)
          : ['No open tickets.'];
        await api.sendMessage(msg.chat.id, lines.join('\n'));
        return { handled: true, command };
      }
      if (command === '/close') {
        const t = support.close(rest);
        await api.sendMessage(msg.chat.id, `Ticket #${t.id} closed.`);
        return { handled: true, command };
      }
      const [idText, ...words] = rest.split(' ');
      const t = support.reply({ ticketId: idText, text: words.join(' ') });
      await api.sendMessage(Number(t.customerId), `Reply on ticket #${t.id}:\n${t.messages.at(-1).text}`);
      await api.sendMessage(msg.chat.id, `Reply sent on ticket #${t.id}.`);
      return { handled: true, command };
    } catch (err) {
      if (!(err instanceof SupportError) && !(err instanceof RepoError)) throw err;
      await api.sendMessage(msg.chat.id, err.message);
      return { handled: false, reason: err.code };
    }
  }

  // Any owner form in progress is dropped when the owner leaves it via a menu button or /start.
  function clearOwnerPending() {
    pendingPrice = null;
    repoWizard = null;
    pendingVariation = null;
  }

  async function handleMessage(msg) {
    if (typeof msg.text !== 'string') return { handled: false, reason: 'no-text' };
    const isOwner = isOwnerId(msg.from?.id);
    const command = commandOf(msg.text);

    if (isOwner && (command === '/start' || command === '/menu')) clearOwnerPending();

    if (!isOwner && pendingSupport.has(String(msg.from?.id)) && command !== '/cancel') {
      const customerId = String(msg.from.id);
      try {
        const ticket = support.open({ customerId, text: msg.text });
        pendingSupport.delete(customerId);
        await api.sendMessage(msg.chat.id, `Sent. Ticket #${ticket.id} is with the owner. You will get a reply here.`);
        await api.sendMessage(ownerChat(), `Support ticket #${ticket.id} from ${customerId}:\n${ticket.messages[0].text}\n\nReply: /reply ${ticket.id} your message`);
        return { handled: true, command: 'support-open' };
      } catch (err) {
        if (!(err instanceof SupportError) && !(err instanceof RepoError)) throw err;
        await api.sendMessage(msg.chat.id, `${err.message} Please try again, or /cancel.`);
        return { handled: false, reason: err.code };
      }
    }
    if (!isOwner && pendingBinance.has(String(msg.from?.id)) && command !== '/cancel') {
      const customerId = String(msg.from.id);
      const orderId = pendingBinance.get(customerId);
      const result = await paymentWatchers.submitBinanceTxn(orderId, msg.text);
      if (result.ok) {
        pendingBinance.delete(customerId);
        await onPaid(result.purchase, result.licence);
      } else {
        await api.sendMessage(msg.chat.id, `${result.reason}\nSend the transaction ID again, or /cancel.`);
      }
      return { handled: result.ok, command: 'binance-submit' };
    }

    if (!isOwner && envWizards.has(String(msg.from?.id)) && command !== '/cancel') {
      const customerId = String(msg.from.id);
      const wiz = envWizards.get(customerId);
      const res = envWizard.answer(wiz, msg.text);
      if (res.error) {
        await api.sendMessage(msg.chat.id, `${res.error}\nSend /cancel to stop.`);
        return { handled: false, command: 'deploy-env' };
      }
      envWizards.set(customerId, res.wiz);
      if (res.done) {
        envWizards.delete(customerId);
        const deploymentId = pendingDeploy.get(customerId);
        pendingDeploy.delete(customerId);
        await api.sendMessage(msg.chat.id, 'Got everything \u2014 deploying your bot now. This can take a minute.');
        await finishDeployment(deploymentId, res.wiz.values);
      } else {
        await api.sendMessage(msg.chat.id, envWizard.prompt(res.wiz).text);
      }
      return { handled: true, command: 'deploy-env' };
    }

    if (!isOwner && command === '/cancel') {
      pendingSupport.delete(String(msg.from?.id));
      pendingBinance.delete(String(msg.from?.id));
      envWizards.delete(String(msg.from?.id));
      pendingDeploy.delete(String(msg.from?.id));
    }

    if (isOwner && command === '/expiring') {
      const rows = findExpiring(commerce.listAllLicences(), new Date(now()), 7);
      const text = rows.length
        ? rows.map((l) => `${l.id} (customer ${l.customerId}): ${l.expiresAt.toISOString().slice(0, 10)}`).join('\n')
        : 'No licences expire in the next 7 days.';
      await api.sendMessage(msg.chat.id, text);
      return { handled: true, command };
    }

    if (isOwner && (command === '/reply' || command === '/close' || command === '/tickets')) {
      return handleSupportCommand(msg, command);
    }

    if (isOwner && pendingVariation) {
      if (command === '/cancel') {
        pendingVariation = null;
        await api.sendMessage(msg.chat.id, 'Variation add cancelled.');
        return { handled: true, command };
      }
      const [name, cpu, ram, disk, users] = msg.text.split('|').map((x) => (x || '').trim());
      try {
        const v = repos.addVariation(pendingVariation, {
          name,
          cpu,
          ramMb: ram,
          diskMb: disk,
          maxUsers: users === '-' || !users ? null : users,
        });
        const repoId = pendingVariation;
        pendingVariation = null;
        await api.sendMessage(
          msg.chat.id,
          `Added variation ${v.name}. Now set its prices from the bot screen.`,
          { inline_keyboard: [[{ text: 'Open bot', callback_data: `orepo:${repoId}` }]] },
        );
        return { handled: true, command: 'add-variation' };
      } catch (err) {
        if (!(err instanceof RepoError)) throw err;
        await api.sendMessage(msg.chat.id, `${err.message} Send again, or /cancel.`);
        return { handled: false, reason: err.code };
      }
    }

    if (isOwner && repoWizard) {
      if (command === '/cancel') {
        repoWizard = null;
        await api.sendMessage(msg.chat.id, 'Bot add cancelled.');
        return { handled: true, command };
      }
      const res = wizard.text(repoWizard, msg.text);
      repoWizard = res.wiz;
      await api.sendMessage(msg.chat.id, wizardReply(res), wizardMarkup(res));
      return { handled: !res.error, command: 'wizard' };
    }

    if (isOwner && pendingPrice) {
      if (command === '/cancel') {
        pendingPrice = null;
        await api.sendMessage(msg.chat.id, 'Price edit cancelled.');
        return { handled: true, command };
      }
      const paise = parseRupeesToPaise(msg.text);
      if (paise === null) {
        await api.sendMessage(msg.chat.id, 'Please send a valid price in rupees, like 1299 or 1299.50.');
        return { handled: false, reason: 'invalid-price' };
      }
      const { planCode, durationCode } = pendingPrice;
      catalog.setPrice(planCode, durationCode, paise);
      pendingPrice = null;
      const screen = menus.ownerPlanMenu(catalog, planCode);
      await api.sendMessage(msg.chat.id, `Saved. ${catalog.formatPrice(paise)}.\n\n${screen.text}`, screen.reply_markup);
      return { handled: true, command: 'set-price' };
    }

    if (command === '/testupi') {
      if (!isOwner) return { handled: false, reason: 'not-owner' };
      if (!paymentWatchers) {
        await api.sendMessage(msg.chat.id, 'UPI auto-verification is not set up.');
        return { handled: true, command };
      }
      const result = await paymentWatchers.testUpiConnection();
      await api.sendMessage(msg.chat.id, result);
      return { handled: true, command };
    }

    if (command === '/health') {
      if (!isOwner) return { handled: false, reason: 'not-owner' };
      const uptime = Math.floor((now() - startedAt) / 1000);
      await api.sendMessage(msg.chat.id, `ok. uptime ${uptime}s. environment staging.`);
      return { handled: true, command };
    }

    if (command === '/start' || command === '/menu') {
      const screen = menus.mainMenu({ isOwner });
      await api.sendMessage(msg.chat.id, screen.text, screen.reply_markup);
      return { handled: true, command };
    }

    const screen = menus.mainMenu({ isOwner });
    await api.sendMessage(msg.chat.id, `Unknown command. ${screen.text}`, screen.reply_markup);
    return { handled: true, command: 'unknown' };
  }

  /** Returns a screen for navigation callbacks, or null if the callback is not a screen. */
  function navigate(parts, customerId, isOwner) {
    switch (parts[0] === 'owner' ? `owner:${parts[1]}` : parts[0]) {
      case 'home':
        return menus.mainMenu({ isOwner });
      case 'plans':
        return menus.plansMenu(catalog);
      case 'plan':
        return menus.planMenu(catalog, parts[1]);
      case 'dur':
        return menus.durationMenu(catalog, parts[1], parts[2]);
      case 'licences':
        return menus.licencesMenu(commerce.listLicences(customerId), catalog);
      case 'orders':
        return menus.myOrdersMenu(
          commerce.listOpenOrders().filter((o) => String(o.customerId) === String(customerId)),
          catalog,
        );
      case 'support':
        return menus.supportMenu();
      case 'renew': {
        const lic = commerce.listLicences(customerId).find((l) => l.id === parts[1]);
        return lic ? menus.renewMenu(lic, catalog) : null;
      }
      case 'owner:dashboard':
        return isOwner ? menus.ownerDashboardMenu(dashboardStats()) : null;
      case 'owner:prices':
        return isOwner ? menus.ownerPricesMenu(catalog) : null;
      case 'owner:plan':
        return isOwner ? menus.ownerPlanMenu(catalog, parts[2]) : null;
      case 'bots':
        return menus.botsMenu(repos.listPublic());
      case 'bot': {
        const r = repos.get(Number(parts[1]));
        return r && r.enabled ? menus.botDetailMenu(r) : null;
      }
      case 'owner:repos':
        return isOwner ? menus.ownerReposMenu(repos.listOwner()) : null;
      case 'owner:orders':
        return isOwner ? menus.ownerOrdersMenu(commerce.listOpenOrders(), catalog) : null;
      case 'orepo': {
        if (!isOwner) return null;
        const r = repos.get(Number(parts[1]));
        return r ? menus.ownerRepoMenu(r) : null;
      }
      default:
        return null;
    }
  }

  /** Runs a commerce action and returns the customer-facing screen, or throws CommerceError. */
  async function act(parts, customerId, isOwner) {
    switch (parts[0]) {
      case 'buy': {
        const order = commerce.createPurchase({ customerId, planCode: parts[1], durationCode: parts[2] });
        if (!order.reused) await notifyOwner(order);
        return menus.orderMenu(order, catalog, paymentInfoFor(order));
      }
      case 'rbuy': {
        const order = commerce.createRenewal({ customerId, licenceId: parts[1], durationCode: parts[2] });
        await notifyOwner(order);
        return menus.orderMenu(order, catalog, paymentInfoFor(order));
      }
      case 'sup': {
        if (parts[1] !== 'new') return null;
        pendingSupport.add(String(customerId));
        return menus.askSupportMenu();
      }
      case 'var': {
        if (!isOwner || parts[1] !== 'add') return null;
        pendingVariation = Number(parts[2]);
        return menus.askVariationMenu(Number(parts[2]));
      }
      case 'repo': {
        if (!isOwner || parts[1] !== 'add') return null;
        repoWizard = wizard.start();
        return { text: wizard.prompt('name').text, reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'owner:repos' }]] } };
      }
      case 'wiz': {
        if (!isOwner || !repoWizard) return null;
        const res = wizard.choose(repoWizard, parts.slice(1).join(':'));
        repoWizard = res.wiz;
        if (res.action === 'cancel') {
          repoWizard = null;
          return menus.ownerReposMenu(repos.listOwner());
        }
        if (res.action === 'save') {
          const data = repoWizard.data;
          try {
            const r = repos.add({
              name: data.name,
              description: data.description,
              repositoryUrl: data.repositoryUrl,
              envFields: data.envFields,
            });
            repoWizard = null;
            return menus.ownerRepoMenu(r);
          } catch (err) {
            if (!(err instanceof RepoError)) throw err;
            return { text: `Could not save: ${err.message}`, reply_markup: wizardMarkup({ buttons: [[{ text: 'Try again', callback_data: 'wiz:save' }]] }) };
          }
        }
        return { text: wizardReply(res), reply_markup: wizardMarkup(res) };
      }
      case 'repoen': {
        if (!isOwner) return null;
        const r = repos.setEnabled(Number(parts[1]), parts[2] === 'on');
        return menus.ownerRepoMenu(r);
      }
      case 'setp': {
        if (!isOwner) return null;
        if (!catalog.getPlan(parts[1])?.enabled) return null;
        if (!DURATION_CODES.includes(parts[2])) return null;
        pendingPrice = { planCode: parts[1], durationCode: parts[2] };
        return menus.askPriceMenu(catalog, parts[1], parts[2]);
      }
      case 'paid': {
        if (!isOwner) return null;
        const { purchase, licence } = commerce.markPaid(Number(parts[1]));
        await onPaid(purchase, licence);
        return {
          text: `Order #${purchase.id} marked as paid. Customer ${purchase.customerId} notified.`,
          reply_markup: { inline_keyboard: [[{ text: 'Owner: prices', callback_data: 'owner:prices' }]] },
        };
      }
      case 'binp': {
        const orderId = Number(parts[1]);
        const order = commerce.getPurchase(orderId);
        if (!order || String(order.customerId) !== String(customerId) || order.status !== 'awaiting_payment') return null;
        if (!paymentWatchers || !paymentWatchers.binanceConfigured) return null;
        pendingBinance.set(String(customerId), orderId);
        return menus.askBinanceMenu(orderId);
      }
      default:
        return null;
    }
  }

  async function notifyOwner(order) {
    if (owner === null) return;
    const screen = menus.ownerConfirmMenu(order);
    await api.sendMessage(ownerChat(), screen.text, screen.reply_markup);
  }

  async function handleCallback(cq) {
    const isOwner = isOwnerId(cq.from?.id);
    const customerId = String(cq.from?.id);
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    await api.answerCallbackQuery(cq.id);
    if (chatId === undefined || messageId === undefined) return { handled: false, reason: 'no-message' };

    const data = String(cq.data || '');
    const parts = data.split(':');
    // Wizard buttons continue the open form; every other button leaves it.
    if (isOwner && parts[0] !== 'wiz') clearOwnerPending();
    try {
      const screen = (await act(parts, customerId, isOwner)) || navigate(parts, customerId, isOwner);
      if (!screen) {
        logger?.warn?.('unknown callback', { prefix: parts[0].slice(0, 20) });
        return { handled: false, reason: 'unknown-callback' };
      }
      await api.editMessageText(chatId, messageId, screen.text, screen.reply_markup);
      return { handled: true };
    } catch (err) {
      if (!(err instanceof CommerceError) && !(err instanceof SupportError) && !(err instanceof RepoError)) throw err;
      await api.editMessageText(chatId, messageId, err.message, {
        inline_keyboard: [[{ text: 'Home', callback_data: 'home' }]],
      });
      return { handled: false, reason: err.code };
    }
  }

  async function handleUpdate(update) {
    if (update?.callback_query) return handleCallback(update.callback_query);
    if (update?.message) return handleMessage(update.message);
    return { handled: false, reason: 'unsupported-update' };
  }

  return { handleUpdate, onPaid };
}

module.exports = { createHandlers };
