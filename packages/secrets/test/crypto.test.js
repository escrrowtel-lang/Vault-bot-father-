'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const S = require('../src/index');

const KEY = crypto.randomBytes(32);
const AAD = '9b2f0c1e-0000-4000-8000-000000000001:BOT_TOKEN';

test('round-trips a value with matching associated data', () => {
  const env = S.encryptValue('123:secret-token', KEY, AAD);
  assert.equal(S.decryptValue(env, KEY, AAD), '123:secret-token');
});

test('ciphertext differs on every encryption (random IV)', () => {
  const a = S.encryptValue('same', KEY, AAD);
  const b = S.encryptValue('same', KEY, AAD);
  assert.notDeepEqual(a, b);
});

test('plaintext does not appear in the ciphertext envelope', () => {
  const env = S.encryptValue('hunter2-very-secret', KEY, AAD);
  assert.equal(env.includes('hunter2-very-secret'), false);
});

test('tampered ciphertext fails verification', () => {
  const env = S.encryptValue('value', KEY, AAD);
  env[env.length - 1] ^= 0x01;
  assert.throws(() => S.decryptValue(env, KEY, AAD), /failed verification/);
});

test('a ciphertext copied to another deployment or key slot fails', () => {
  const env = S.encryptValue('value', KEY, AAD);
  assert.throws(() => S.decryptValue(env, KEY, 'other-deployment:BOT_TOKEN'), /failed verification/);
});

test('wrong master key fails verification without revealing why', () => {
  const env = S.encryptValue('value', KEY, AAD);
  assert.throws(() => S.decryptValue(env, crypto.randomBytes(32), AAD), /failed verification/);
});

test('loadMasterKey requires exactly 32 bytes and rejects placeholders', () => {
  assert.equal(S.loadMasterKey(KEY.toString('base64')).length, 32);
  assert.throws(() => S.loadMasterKey('REPLACE_ME'), /not configured/);
  assert.throws(() => S.loadMasterKey(crypto.randomBytes(16).toString('base64')), /exactly 32 bytes/);
  assert.throws(() => S.loadMasterKey(undefined), /not configured/);
});

test('secrets are never partially displayed', () => {
  assert.equal(S.maskValue('123456:ABCDEFGHIJ', true), '••••••••');
  assert.equal(S.maskValue('https://example.com/a', false), 'https://example.com/a');
  assert.equal(S.maskValue('abc', false), '••••');
});
