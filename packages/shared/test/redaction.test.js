'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogger, redact } = require('../src/logger');
const { loadConfig } = require('../src/config');
const { AppError, ErrorCodes } = require('../src/errors');

test('redact masks secret-named keys at any depth', () => {
  const out = redact({
    user: 'alice',
    botToken: 'abc',
    nested: { SUPABASE_SERVICE_ROLE_KEY: 'xyz', ok: 1 },
  });
  assert.equal(out.user, 'alice');
  assert.equal(out.botToken, '[REDACTED]');
  assert.equal(out.nested.SUPABASE_SERVICE_ROLE_KEY, '[REDACTED]');
  assert.equal(out.nested.ok, 1);
});

test('redact masks inline database URLs and bot tokens in strings', () => {
  const msg = 'connect failed postgres://u:pw@host/db and token 123456789:AAFabcdefghijklmnopqrstuvwxyz12345';
  const out = redact(msg);
  assert.ok(!out.includes('pw@host'));
  assert.ok(!out.includes('AAFabcdef'));
});

test('logger never emits secret values', () => {
  const lines = [];
  const log = createLogger({ level: 'debug', sink: (l) => lines.push(l) });
  log.info('deploy step', { password: 'hunter2', note: 'ok' });
  const record = JSON.parse(lines[0]);
  assert.equal(record.password, '[REDACTED]');
  assert.equal(record.note, 'ok');
  assert.ok(!lines[0].includes('hunter2'));
});

test('logger keeps the last N redacted records when ringSize is set', () => {
  const log = createLogger({ level: 'debug', ringSize: 3, sink: () => {} });
  log.info('one');
  log.info('two', { password: 'hunter2' });
  log.info('three');
  log.info('four');
  const recent = log.recent();
  assert.equal(recent.length, 3);
  assert.deepEqual(recent.map((r) => r.msg), ['two', 'three', 'four']);
  assert.equal(recent[0].password, '[REDACTED]');
});

test('logger.recent() is empty when ringSize is not set (default off)', () => {
  const log = createLogger({ sink: () => {} });
  log.info('hello');
  assert.deepEqual(log.recent(), []);
});

test('a child logger shares its parent\'s ring buffer', () => {
  const parent = createLogger({ ringSize: 5, sink: () => {} });
  const child = parent.child({ component: 'admin' });
  parent.info('from parent');
  child.info('from child');
  const recent = parent.recent();
  assert.equal(recent.length, 2);
  assert.equal(recent[1].service.endsWith(':admin'), true);
});

test('loadConfig reports missing names without values', () => {
  assert.throws(
    () => loadConfig({ TELEGRAM_BOT_TOKEN: 'REPLACE_ME' }, { requireFor: ['telegram'] }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, ErrorCodes.VALIDATION);
      assert.ok(err.message.includes('TELEGRAM_BOT_TOKEN'));
      assert.ok(!err.message.includes('REPLACE_ME'));
      return true;
    },
  );
});

test('loadConfig applies defaults and parses owner ID as BigInt', () => {
  const cfg = loadConfig({ OWNER_TELEGRAM_ID: '123456789' });
  assert.equal(cfg.telegram.ownerId, 123456789n);
  assert.equal(cfg.api.port, 3000);
  assert.equal(cfg.retention.metricsDays, 30);
});
