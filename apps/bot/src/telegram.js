'use strict';

const API_BASE = 'https://api.telegram.org';

/**
 * Minimal Telegram Bot API client built on global fetch (no third-party dependency).
 * The token is only ever placed in the request URL and never returned or logged.
 * @param {{ token: string, fetchImpl?: typeof fetch, base?: string }} opts
 */
function createTelegramClient({ token, fetchImpl = globalThis.fetch, base = API_BASE }) {
  if (!token) throw new Error('telegram token is required');

  async function call(method, body = {}, { timeoutMs = 30000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let res;
      try {
        res = await fetchImpl(`${base}/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (netErr) {
        // Network errors can echo the request URL, which contains the token. Report only the class.
        const err = new Error(`telegram ${method} network error (${netErr.name || 'Error'})`);
        err.code = 'network';
        throw err;
      }
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true) {
        const code = data?.error_code ?? res.status;
        const desc = data?.description ?? 'unexpected response';
        const err = new Error(`telegram ${method} failed (${code}): ${desc}`);
        err.code = code;
        throw err;
      }
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  }

  const keyboard = (replyMarkup) => (replyMarkup ? { reply_markup: replyMarkup } : {});

  return {
    getUpdates: ({ offset, timeout = 25 }) =>
      call('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] }, {
        timeoutMs: (timeout + 10) * 1000,
      }),
    sendMessage: (chatId, text, replyMarkup) =>
      call('sendMessage', { chat_id: chatId, text, ...keyboard(replyMarkup) }),
    editMessageText: (chatId, messageId, text, replyMarkup) =>
      call('editMessageText', { chat_id: chatId, message_id: messageId, text, ...keyboard(replyMarkup) }).catch(
        (err) => {
          // Editing to identical content is harmless; ignore that one error.
          if (/message is not modified/i.test(err.message)) return null;
          throw err;
        },
      ),
    answerCallbackQuery: (id) => call('answerCallbackQuery', { callback_query_id: id }).catch(() => null),
  };
}

module.exports = { createTelegramClient };
