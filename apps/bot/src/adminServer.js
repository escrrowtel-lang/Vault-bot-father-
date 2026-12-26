'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { dashboardStats } = require('./dashboard');
const { renderPage } = require('./adminPage');

/**
 * Constant-time password check. Compares fixed-length digests rather than the
 * raw strings, so neither a length mismatch nor a byte mismatch can be timed.
 */
function safeEqual(a, b) {
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

function checkAuth(req, password) {
  const header = req.headers.authorization || '';
  const match = /^Basic\s+(.+)$/.exec(header);
  if (!match) return false;
  let decoded;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return false;
  }
  const sep = decoded.indexOf(':');
  const pass = sep === -1 ? decoded : decoded.slice(sep + 1);
  return safeEqual(pass, password);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendUnauthorized(res) {
  res.writeHead(401, {
    'content-type': 'application/json',
    'www-authenticate': 'Basic realm="vault-botfather-admin"',
  });
  res.end(JSON.stringify({ error: 'unauthorized' }));
}

/**
 * Read-only web admin panel: a dashboard + recent-log viewer for the owner.
 * Runs inside the same process as the Telegram bot (so it reads the same
 * live in-memory commerce/support/repos state — there is no database yet to
 * share it any other way), bound to 127.0.0.1 only. It is NOT the separate
 * `vault-panel` PM2 app already on the VPS; this is this repo's own panel.
 * @param {{ password: string, commerce: object, support: object, repos: object,
 *   logger?: { recent?: (limit?: number) => object[] }, now?: () => number }} deps
 */
function createAdminServer({ password, commerce, support, repos, logger, now = Date.now }) {
  if (!password) {
    throw new Error('createAdminServer requires a password (set ADMIN_WEB_PASSWORD to enable it)');
  }

  return http.createServer((req, res) => {
    if (!checkAuth(req, password)) return sendUnauthorized(res);

    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET') return sendJson(res, 404, { error: 'not_found' });

    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(renderPage());
      return;
    }

    if (url.pathname === '/api/stats') {
      return sendJson(res, 200, dashboardStats({ commerce, support, repos, now }));
    }

    if (url.pathname === '/api/logs') {
      const limit = Math.min(Number.parseInt(url.searchParams.get('limit'), 10) || 200, 1000);
      return sendJson(res, 200, { logs: logger?.recent ? logger.recent(limit) : [] });
    }

    if (url.pathname === '/api/bots') {
      return sendJson(res, 200, { bots: repos.listOwner() });
    }

    return sendJson(res, 404, { error: 'not_found' });
  });
}

module.exports = { createAdminServer, safeEqual };
