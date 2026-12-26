'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminServer, safeEqual } = require('../src/adminServer');
const { createCatalog } = require('../src/catalog');
const { createCommerce } = require('../src/commerce');
const { createSupport } = require('../src/support');
const { createRepos } = require('../src/repos');

function basicAuth(password) {
  return 'Basic ' + Buffer.from('owner:' + password).toString('base64');
}

async function withServer(opts, fn) {
  const catalog = createCatalog({ prices: { 'pro:1m': 100 } });
  const commerce = createCommerce({ catalog });
  const support = createSupport();
  const repos = createRepos();
  const logger = { recent: (limit) => [{ time: new Date().toISOString(), level: 'info', msg: 'hello', service: 'x' }].slice(0, limit) };
  const server = createAdminServer({ password: 'correct-horse', commerce, support, repos, logger, ...opts });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  try {
    await fn({ port, commerce, support, repos });
  } finally {
    server.close();
  }
}

async function get(port, path, { auth } = {}) {
  const headers = auth ? { authorization: auth } : {};
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

async function post(port, path, body, { auth, raw } = {}) {
  const headers = { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) };
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers,
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

test('safeEqual: equal strings match regardless of length difference, mismatches do not', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', 'x'), false);
  assert.equal(safeEqual('x', 'x'), true);
});

test('createAdminServer refuses to start without a password', () => {
  assert.throws(() => createAdminServer({ commerce: {}, support: {}, repos: {} }), /password/);
});

test('every route requires HTTP Basic Auth with the configured password', async () => {
  await withServer({}, async ({ port }) => {
    const noAuth = await get(port, '/api/stats');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.headers.get('www-authenticate'), 'Basic realm="vault-botfather-admin"');

    const wrong = await get(port, '/api/stats', { auth: basicAuth('nope') });
    assert.equal(wrong.status, 401);

    const right = await get(port, '/api/stats', { auth: basicAuth('correct-horse') });
    assert.equal(right.status, 200);
  });
});

test('GET /api/stats returns the same shape as the Telegram owner dashboard', async () => {
  await withServer({}, async ({ port, commerce }) => {
    commerce.createPurchase({ customerId: '1', planCode: 'pro', durationCode: '1m' });
    const { status, text } = await get(port, '/api/stats', { auth: basicAuth('correct-horse') });
    assert.equal(status, 200);
    const body = JSON.parse(text);
    assert.equal(body.pendingOrders, 1);
    assert.ok('openTickets' in body && 'registeredBots' in body && 'visibleBots' in body);
  });
});

test('GET /api/bots lists registered bots with their visibility', async () => {
  await withServer({}, async ({ port, repos }) => {
    repos.add({ name: 'Bot A', description: 'A bot worth renting out today', repositoryUrl: 'https://github.com/a/b' });
    const { status, text } = await get(port, '/api/bots', { auth: basicAuth('correct-horse') });
    assert.equal(status, 200);
    const { bots } = JSON.parse(text);
    assert.equal(bots.length, 1);
    assert.equal(bots[0].name, 'Bot A');
  });
});

test('GET /api/logs returns records from the injected logger, capped at 1000', async () => {
  await withServer({}, async ({ port }) => {
    const { status, text } = await get(port, '/api/logs?limit=5000', { auth: basicAuth('correct-horse') });
    assert.equal(status, 200);
    const { logs } = JSON.parse(text);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].msg, 'hello');
  });
});

test('GET /api/logs is empty (not an error) when no logger was given', async () => {
  const catalog = createCatalog();
  const commerce = createCommerce({ catalog });
  const support = createSupport();
  const repos = createRepos();
  const server = createAdminServer({ password: 'x', commerce, support, repos });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const { status, text } = await get(port, '/api/logs', { auth: basicAuth('x') });
    assert.equal(status, 200);
    assert.deepEqual(JSON.parse(text).logs, []);
  } finally {
    server.close();
  }
});

test('GET / serves an HTML page that never embeds the password', async () => {
  await withServer({}, async ({ port }) => {
    const { status, text, headers } = await get(port, '/', { auth: basicAuth('correct-horse') });
    assert.equal(status, 200);
    assert.ok(headers.get('content-type').includes('text/html'));
    assert.match(text, /<title>Vault BotFather/);
    assert.ok(!text.includes('correct-horse'));
  });
});

test('unknown paths return 404 (still behind auth)', async () => {
  await withServer({}, async ({ port }) => {
    const { status } = await get(port, '/api/nope', { auth: basicAuth('correct-horse') });
    assert.equal(status, 404);
  });
});

test('POST /api/repos requires auth like every other route', async () => {
  await withServer({}, async ({ port }) => {
    const { status } = await post(port, '/api/repos', { name: 'X', description: 'desc here', repositoryUrl: 'https://github.com/a/b' });
    assert.equal(status, 401);
  });
});

test('POST /api/repos adds a bot with bulk env fields, including a help video link', async () => {
  await withServer({}, async ({ port, repos }) => {
    const { status, text } = await post(
      port,
      '/api/repos',
      {
        name: 'Ads Poster Bot',
        description: 'Posts ads on a schedule',
        repositoryUrl: 'https://github.com/owner/ads-bot',
        databaseType: 'none',
        envFields: [
          { key: 'BOT_TOKEN', label: 'Bot token', required: true, secret: true, helpVideoUrl: 'https://example.com/get-token' },
          { key: 'ADMIN_IDS', required: false, secret: false },
        ],
      },
      { auth: basicAuth('correct-horse') },
    );
    assert.equal(status, 201);
    const { repo } = JSON.parse(text);
    assert.equal(repo.name, 'Ads Poster Bot');
    assert.equal(repo.envFields.length, 2);
    assert.equal(repo.envFields[0].helpVideoUrl, 'https://example.com/get-token');
    assert.equal(repo.envFields[1].helpVideoUrl, null);
    assert.equal(repos.listOwner().length, 1);
  });
});

test('POST /api/repos returns 400 with the repo validation error, not a 500', async () => {
  await withServer({}, async ({ port }) => {
    const { status, text } = await post(
      port,
      '/api/repos',
      { name: 'X Bot', description: 'short but fine here', repositoryUrl: 'not-a-url' },
      { auth: basicAuth('correct-horse') },
    );
    assert.equal(status, 400);
    const body = JSON.parse(text);
    assert.equal(body.error, 'bad_url');
  });
});

test('POST /api/repos rejects malformed JSON with 400, not a crash', async () => {
  await withServer({}, async ({ port }) => {
    const { status } = await post(port, '/api/repos', undefined, { auth: basicAuth('correct-horse'), raw: '{not json' });
    assert.equal(status, 400);
  });
});
