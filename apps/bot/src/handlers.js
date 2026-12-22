'use strict';

const menus = require('./menus');

/**
 * Routes Telegram updates to screens.
 * Customers get the public menu. The owner additionally gets /health and the price view.
 * Owner status is decided from the sender's Telegram id, never from anything the user types.
 * @param {{
 *   ownerId: bigint|null,
 *   api: { sendMessage: Function, editMessageText: Function, answerCallbackQuery: Function },
 *   catalog: object,
 *   now?: () => number, startedAt?: number, logger?: { info?: Function, warn?: Function }
 * }} deps
 */
function createHandlers({ ownerId, api, catalog, now = Date.now, startedAt = Date.now(), logger }) {
  const owner = ownerId === null || ownerId === undefined ? null : String(ownerId);
  const isOwnerId = (id) => owner !== null && id !== undefined && String(id) === owner;

  function commandOf(text) {
    return text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
  }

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

  function routeCallback(data, isOwner) {
    const parts = data.split(':');
    switch (parts[0]) {
      case 'home':
        return menus.mainMenu({ isOwner });
      case 'plans':
        return menus.plansMenu(catalog);
      case 'plan':
        return menus.planMenu(catalog, parts[1]);
      case 'dur':
        return menus.durationMenu(catalog, parts[1], parts[2]);
      case 'licences':
        return menus.licencesMenu();
      case 'support':
        return menus.supportMenu();
      case 'owner:prices':
        if (!isOwner) return null;
        return menus.ownerPricesMenu(catalog);
      default:
        return null;
    }
  }

  async function handleCallback(cq) {
    const isOwner = isOwnerId(cq.from?.id);
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    await api.answerCallbackQuery(cq.id);
    if (chatId === undefined || messageId === undefined) return { handled: false, reason: 'no-message' };

    const screen = routeCallback(String(cq.data || ''), isOwner);
    if (!screen) {
      logger?.warn?.('unknown callback', { data: String(cq.data || '').slice(0, 40) });
      return { handled: false, reason: 'unknown-callback' };
    }
    await api.editMessageText(chatId, messageId, screen.text, screen.reply_markup);
    return { handled: true };
  }

  async function handleUpdate(update) {
    if (update?.callback_query) return handleCallback(update.callback_query);
    if (update?.message) return handleMessage(update.message);
    return { handled: false, reason: 'unsupported-update' };
  }

  return { handleUpdate };
}

module.exports = { createHandlers };
