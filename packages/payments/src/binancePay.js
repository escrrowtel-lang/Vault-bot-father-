'use strict';

const { signBinanceQuery, PaymentError } = require('./core');

const HISTORY_PATH = '/sapi/v1/pay/transactions';
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Read-only client for Binance's "Get Pay Trade History" API — a signed GET request
 * (HMAC-SHA256 over the query string) that lists the shop's own Binance Pay transactions.
 * Needs only a read-only "Pay history" permission API key; it cannot move funds.
 * `fetchImpl` is injectable (default: the global `fetch`) so tests never make a real
 * network call.
 * @param {{ apiKey?: string, apiSecret?: string, baseUrl?: string, fetchImpl?: typeof fetch }} opts
 */
function createBinancePay({ apiKey, apiSecret, baseUrl = 'https://api.binance.com', fetchImpl = fetch } = {}) {
  function configured() {
    return Boolean(apiKey && apiSecret);
  }

  /** Signed GET of the shop's own Pay transaction history between two epoch-ms timestamps. */
  async function fetchPayTransactions(startMs, endMs) {
    if (!configured()) throw new PaymentError('Binance API key is not configured');
    const query = `startTime=${startMs}&endTime=${endMs}&limit=100&timestamp=${Date.now()}&recvWindow=10000`;
    const signature = signBinanceQuery(apiSecret, query);
    const url = `${baseUrl.replace(/\/$/, '')}${HISTORY_PATH}?${query}&signature=${signature}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res;
    let data;
    try {
      res = await fetchImpl(url, { headers: { 'X-MBX-APIKEY': apiKey }, signal: controller.signal });
      data = await res.json();
    } catch (err) {
      throw new PaymentError(`Binance API unreachable (${err && err.name ? err.name : 'Error'})`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      throw new PaymentError(`Binance API returned HTTP ${res.status}`);
    }
    const code = data && typeof data === 'object' ? String(data.code ?? '') : '';
    const ok = data && typeof data === 'object' && ['000000', '0', ''].includes(code) && data.success !== false;
    if (!ok) {
      throw new PaymentError(`Binance API rejected the history request (code ${data && data.code})`);
    }
    const rows = Array.isArray(data.data) ? data.data : [];
    return rows.filter((r) => r && typeof r === 'object');
  }

  return { configured, fetchPayTransactions };
}

module.exports = { createBinancePay };
