'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { dashboardStats } = require('./dashboard');
const { renderPage } = require('./adminPage');
const { RepoError } = require('./repos');

const MAX_BODY_BYTES = 64 * 1024;

/** Reads and JSON-parses a request body, capped so a slow/huge POST can't exhaust memory. */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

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
 * Web admin panel: a dashboard + recent-log viewer for the owner, plus one
 * write action — adding a bot (the same thing the Telegram "Add bot" wizard
 * does, with bulk env-variable entry instead of one-by-one). Everything else
 * stays read-only. Runs inside the same process as the Telegram bot (so it
 * reads/writes the same live in-memory commerce/support/repos state — there
 * is no database yet to share it any other way), bound to 127.0.0.1 only.
 * It is NOT the separate `vault-panel` PM2 app already on the VPS; this is
 * this repo's own panel.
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

    // Add a bot (name/description/URL/db type/env fields, each field optionally carrying a
    // help video link for the customer). Everything else this panel does is read-only.
    if (req.method === 'POST' && url.pathname === '/api/repos') {
      readJsonBody(req)
        .then((body) => {
          const r = repos.add(body || {});
          sendJson(res, 201, { repo: r });
        })
        .catch((err) => {
          if (err instanceof RepoError) return sendJson(res, 400, { error: err.code, message: err.message });
          if (err.message === 'invalid_json' || err.message === 'payload_too_large') {
            return sendJson(res, 400, { error: err.message });
          }
          sendJson(res, 500, { error: 'internal_error' });
        });
      return;
    }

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
