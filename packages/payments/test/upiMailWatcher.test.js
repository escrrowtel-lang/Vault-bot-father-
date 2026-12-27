'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUpiMailWatcher } = require('../src/upiMailWatcher');

function mail(overrides = {}) {
  return {
    uid: 1,
    subject: 'Payment received',
    from: 'FamApp <noreply@famapp.in>',
    auth: 'dkim=pass header.i=@famapp.in',
    body: 'You have received \u20b9500.00.\nTransaction ID: ABC123XYZ999',
    ...overrides,
  };
}

test('createUpiMailWatcher: configured() needs user, app password and sender keyword', () => {
  assert.equal(createUpiMailWatcher({ user: '', appPassword: '', senderKeyword: '' }).configured(), false);
  assert.equal(
    createUpiMailWatcher({ user: 'a@b.com', appPassword: 'x', senderKeyword: 'famapp' }).configured(),
    true,
  );
});

test('pollOnce: on the very first run, fetches since the lookback window (no uid yet)', async () => {
  const seenCalls = [];
  const payments = [];
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: (p) => payments.push(p),
    fetchMails: async (opts) => {
      seenCalls.push(opts);
      return [mail({ uid: 10 })];
    },
  });

  const handled = await watcher.pollOnce();
  assert.equal(handled, 1);
  assert.equal(payments.length, 1);
  assert.deepEqual(payments[0], { amountPaise: 50000, txn: 'ABC123XYZ999', utr: null });
  assert.equal(seenCalls.length, 1);
  assert.ok(seenCalls[0].sinceDate instanceof Date);
  assert.equal(seenCalls[0].sinceUid, undefined);
});

test('pollOnce: subsequent runs fetch only mail after the last seen uid', async () => {
  const seenCalls = [];
  let callCount = 0;
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: () => {},
    fetchMails: async (opts) => {
      seenCalls.push(opts);
      callCount += 1;
      return callCount === 1 ? [mail({ uid: 10 }), mail({ uid: 11 })] : [];
    },
  });

  await watcher.pollOnce();
  await watcher.pollOnce();
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].sinceUid, undefined);
  assert.equal(seenCalls[1].sinceUid, 12);
});

test('pollOnce: a mail that fails the sender/DKIM check is ignored', async () => {
  const payments = [];
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: (p) => payments.push(p),
    fetchMails: async () => [mail({ from: 'Attacker <evil@example.com>', uid: 1 })],
  });
  const handled = await watcher.pollOnce();
  assert.equal(handled, 0);
  assert.equal(payments.length, 0);
});

test('pollOnce: a mail that does not parse as a payment notice is ignored', async () => {
  const payments = [];
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: (p) => payments.push(p),
    fetchMails: async () => [mail({ subject: 'Weekly newsletter', body: 'nothing relevant here', uid: 1 })],
  });
  const handled = await watcher.pollOnce();
  assert.equal(handled, 0);
  assert.equal(payments.length, 0);
});

test('pollOnce: when configured() is false, no fetch happens at all', async () => {
  let called = false;
  const watcher = createUpiMailWatcher({
    user: '',
    appPassword: '',
    senderKeyword: '',
    onPayment: () => {},
    fetchMails: async () => {
      called = true;
      return [];
    },
  });
  const handled = await watcher.pollOnce();
  assert.equal(handled, 0);
  assert.equal(called, false);
});

test('pollOnce: a fetch failure calls onError and does not throw', async () => {
  let errSeen = null;
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: () => {},
    onError: (err) => {
      errSeen = err;
    },
    fetchMails: async () => {
      throw new Error('IMAP connection reset');
    },
  });
  const handled = await watcher.pollOnce();
  assert.equal(handled, 0);
  assert.ok(errSeen instanceof Error);
  assert.match(errSeen.message, /IMAP connection reset/);
});

test('checkNow: passes the search text through and reports matches immediately', async () => {
  const seenCalls = [];
  const payments = [];
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: (p) => payments.push(p),
    fetchMails: async (opts) => {
      seenCalls.push(opts);
      return [mail({ uid: 5 })];
    },
  });
  const handled = await watcher.checkNow('ABC123XYZ999');
  assert.equal(handled, 1);
  assert.equal(seenCalls[0].matchText, 'ABC123XYZ999');
});

test('start/stop: polls on an interval and can be stopped', async () => {
  let calls = 0;
  const watcher = createUpiMailWatcher({
    user: 'a@b.com',
    appPassword: 'x',
    senderKeyword: 'famapp',
    onPayment: () => {},
    fetchMails: async () => {
      calls += 1;
      return [];
    },
  });
  const stop = watcher.start(0.01);
  await new Promise((resolve) => setTimeout(resolve, 60));
  stop();
  const callsAtStop = calls;
  assert.ok(callsAtStop >= 1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(calls, callsAtStop);
});
