'use strict';

const menus = require('./menus');
const { CommerceError } = require('./commerce');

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
function createHandlers({ ownerId, api, catalog, commerce, now = Date.now, startedAt = Date.now(), logger }) {
  const owner = ownerId === null || ownerId === undefined ? null : String(ownerId);
  const isOwnerId = (id) => owner !== null && id !== undefined && String(id) === owner;
  const ownerChat = () => Number(ownerId);

  const commandOf = (text) => text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();

  async function handleMessage(msg) {
    if (typeof msg.text !== 'string') return { handled: false, reason: 'no-text' };
    const isOwner = isOwnerId(msg.from?.id);
    const command = commandOf(msg.text);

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
    switch (parts[0] === 'owner' ? 'owner:prices' : parts[0]) {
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
      case 'support':
        return menus.supportMenu();
      case 'renew': {
        const lic = commerce.listLicences(customerId).find((l) => l.id === parts[1]);
        return lic ? menus.renewMenu(lic, catalog) : null;
      }
      case 'owner:prices':
        return isOwner ? menus.ownerPricesMenu(catalog) : null;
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
        return menus.orderMenu(order, catalog);
      }
      case 'rbuy': {
        const order = commerce.createRenewal({ customerId, licenceId: parts[1], durationCode: parts[2] });
        await notifyOwner(order);
        return menus.orderMenu(order, catalog);
      }
      case 'paid': {
        if (!isOwner) return null;
        const { purchase, licence } = commerce.markPaid(Number(parts[1]));
        await api.sendMessage(
          purchase.customerId,
          `Payment confirmed for order #${purchase.id}. Licence ${licence.id} is active until ${
            licence.expiresAt ? licence.expiresAt.toISOString().slice(0, 10) : 'lifetime'
          }.`,
        );
        return {
          text: `Order #${purchase.id} marked as paid. Customer ${purchase.customerId} notified.`,
          reply_markup: { inline_keyboard: [[{ text: 'Owner: prices', callback_data: 'owner:prices' }]] },
        };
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
    try {
      const screen = (await act(parts, customerId, isOwner)) || navigate(parts, customerId, isOwner);
      if (!screen) {
        logger?.warn?.('unknown callback', { prefix: parts[0].slice(0, 20) });
        return { handled: false, reason: 'unknown-callback' };
      }
      await api.editMessageText(chatId, messageId, screen.text, screen.reply_markup);
      return { handled: true };
    } catch (err) {
      if (!(err instanceof CommerceError)) throw err;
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

  return { handleUpdate };
}

module.exports = { createHandlers };
