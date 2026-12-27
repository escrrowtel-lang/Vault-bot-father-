'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const envWizard = require('../src/envWizard');

function fields() {
  return [
    { key: 'BOT_TOKEN', label: 'Bot token', required: true, secret: true, helpVideoUrl: 'https://example.com/video' },
    { key: 'ADMIN_ID', label: 'Admin Telegram ID', required: false, secret: false, helpVideoUrl: null },
  ];
}

test('prompt() asks for the first field, with its video link and a required marker', () => {
  const wiz = envWizard.start(fields());
  const p = envWizard.prompt(wiz);
  assert.match(p.text, /Send a value for Bot token\./);
  assert.match(p.text, /How to get this: https:\/\/example\.com\/video/);
  assert.doesNotMatch(p.text, /optional/);
});

test('a required field with no value is refused and the wizard does not advance', () => {
  const wiz = envWizard.start(fields());
  const res = envWizard.answer(wiz, '');
  assert.match(res.error, /Bot token is required/);
  assert.equal(envWizard.currentField(res.wiz).key, 'BOT_TOKEN');
});

test('an optional field can be skipped, and the wizard moves on', () => {
  const wiz = envWizard.start(fields());
  envWizard.answer(wiz, '12345:abc'); // BOT_TOKEN
  const p = envWizard.prompt(wiz);
  assert.match(p.text, /optional/);
  const res = envWizard.answer(wiz, 'skip');
  assert.equal(res.done, true);
  assert.deepEqual(wiz.values, { BOT_TOKEN: '12345:abc' });
});

test('an optional field left blank (not "skip") is also treated as skipped', () => {
  const wiz = envWizard.start(fields());
  envWizard.answer(wiz, '12345:abc');
  const res = envWizard.answer(wiz, '   ');
  assert.equal(res.done, true);
  assert.equal(wiz.values.ADMIN_ID, undefined);
});

test('answer() stores a trimmed value under the field key and reports done once all fields are collected', () => {
  const wiz = envWizard.start(fields());
  let res = envWizard.answer(wiz, '  12345:abc  ');
  assert.equal(res.done, false);
  assert.equal(wiz.values.BOT_TOKEN, '12345:abc');
  res = envWizard.answer(wiz, '999');
  assert.equal(res.done, true);
  assert.deepEqual(wiz.values, { BOT_TOKEN: '12345:abc', ADMIN_ID: '999' });
  assert.equal(envWizard.prompt(wiz), null);
});

test('a wizard with no fields is immediately done', () => {
  const wiz = envWizard.start([]);
  assert.equal(envWizard.isDone(wiz), true);
  assert.equal(envWizard.prompt(wiz), null);
});
