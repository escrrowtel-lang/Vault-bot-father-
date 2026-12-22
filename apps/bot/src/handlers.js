'use strict';

/**
 * Stage 3 command handling. Only the owner may use the bot; every other sender is ignored
 * silently so the bot does not reveal itself to strangers.
 * @param {{ ownerId: bigint|null, sendMessage: (chatId: number, text: string) => Promise<unknown>,
 *           now?: () => number, startedAt?: number, logger?: { info: Function, warn: Function } }} deps
 */
function createHandlers({ ownerId, sendMessage, now = Date.now, startedAt = Date.now(), logger }) {
  const owner = ownerId === null || ownerId === undefined ? null : String(ownerId);

  function isOwner(from) {
    return owner !== null && from && String(from.id) === owner;
  }

  async function handleUpdate(update) {
    const msg = update?.message;
    if (!msg || typeof msg.text !== 'string') return { handled: false, reason: 'no-text' };
    if (!isOwner(msg.from)) {
      logger?.warn?.('ignored non-owner message', { updateId: update.update_id });
      return { handled: false, reason: 'not-owner' };
    }

    const command = msg.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
    let reply;
    switch (command) {
      case '/start':
        reply = 'Vault BotFather staging is online. Commands: /health';
        break;
      case '/health': {
        const uptime = Math.floor((now() - startedAt) / 1000);
        reply = `ok. uptime ${uptime}s. environment staging.`;
        break;
      }
      default:
        reply = 'Unknown command. Try /health';
    }

    await sendMessage(msg.chat.id, reply);
    return { handled: true, command };
  }

  return { handleUpdate };
}

module.exports = { createHandlers };
