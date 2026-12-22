'use strict';

const http = require('node:http');

/**
 * Health endpoint. Returns only non-sensitive state: no tokens, no ids, no error text.
 * @param {{ state: { startedAt: number, lastPollAt: number|null, lastUpdateAt?: number|null, pollErrors: number }, now?: () => number }} deps
 */
function createHealthServer({ state, now = Date.now }) {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/healthz') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }
    const body = {
      status: 'ok',
      service: 'vault-botfather',
      environment: 'staging',
      uptimeSeconds: Math.floor((now() - state.startedAt) / 1000),
      lastPollAgoSeconds: state.lastPollAt ? Math.floor((now() - state.lastPollAt) / 1000) : null,
      lastUpdateAgoSeconds: state.lastUpdateAt ? Math.floor((now() - state.lastUpdateAt) / 1000) : null,
      pollErrors: state.pollErrors,
    };
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  });
}

module.exports = { createHealthServer };
