'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseEnvBlock } = require('../src/envblock');

const fields = [
  { key: 'BOT_TOKEN', required: true },
  { key: 'OWNER_ID', required: false },
];

test('parses many KEY=VALUE lines at once, with comments, export and quotes', () => {
  const r = parseEnvBlock('BOT_TOKEN="abc:1"\n# note\n\nexport OWNER_ID=5\n', { fields });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.values, { BOT_TOKEN: 'abc:1', OWNER_ID: '5' });
});

test('reports a missing required field without echoing any value', () => {
  const r = parseEnvBlock('OWNER_ID=secret-value-123', { fields });
  assert.ok(r.errors.includes('missing required field: BOT_TOKEN'));
  assert.ok(!JSON.stringify(r.errors).includes('secret-value-123'));
});

test('rejects unknown keys, repeats, bad names and empty values', () => {
  const r = parseEnvBlock('BOT_TOKEN=x\nBOT_TOKEN=y\nOTHER=2\nlower=1\nOWNER_ID=', { fields });
  assert.ok(r.errors.some((e) => e.includes('BOT_TOKEN is repeated')));
  assert.ok(r.errors.some((e) => e.includes('OTHER is not a field')));
  assert.ok(r.errors.some((e) => e.includes('invalid key name')));
  assert.ok(r.errors.some((e) => e.includes('OWNER_ID has no value')));
});

test('refuses a block with too many lines', () => {
  const big = Array.from({ length: 101 }, (_, i) => `K${i}=1`).join('\n');
  assert.match(parseEnvBlock(big).errors[0], /too many lines/);
});
