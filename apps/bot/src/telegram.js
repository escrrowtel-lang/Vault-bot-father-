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
      const res = await fetchImpl(`${base}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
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

  return {
    getUpdates: ({ offset, timeout = 25 }) =>
      call('getUpdates', { offset, timeout, allowed_updates: ['message'] }, {
        timeoutMs: (timeout + 10) * 1000,
      }),
    sendMessage: (chatId, text) => call('sendMessage', { chat_id: chatId, text }),
  };
}

module.exports = { createTelegramClient };
