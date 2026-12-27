'use strict';

const { parseUpiEmail, senderOk } = require('./core');

const DEFAULT_POLL_SECONDS = 20;
const DEFAULT_LOOKBACK_DAYS = 2;

/**
 * Watches an inbox for a UPI app's "payment received" emails and reports each one that
 * parses and passes the sender/DKIM check to `onPayment`. The real mail-fetching (IMAP,
 * via the `imapflow` + `mailparser` packages) is required lazily, inside `realFetchMails`,
 * so a test that injects its own `fetchMails` never needs those packages installed.
 * @param {{
 *   host?: string, user: string, appPassword: string, senderKeyword: string,
 *   onPayment: (p: {amountPaise:number, txn:string, utr:string|null}) => (void|Promise<void>),
 *   fetchMails?: (opts: {sinceUid?: number, sinceDate?: Date, matchText?: string}) =>
 *     Promise<Array<{uid:number, subject:string, from:string, auth:string, body:string}>>,
 *   onError?: (err: Error) => void,
 * }} opts
 */
function createUpiMailWatcher({ host = 'imap.gmail.com', user, appPassword, senderKeyword, onPayment, fetchMails, onError }) {
  let lastUid = 0;

  function configured() {
    return Boolean(user && appPassword && senderKeyword);
  }

  const fetch_ = fetchMails || ((opts) => realFetchMails({ host, user, appPassword }, opts));

  async function handle(mails) {
    let handled = 0;
    for (const m of mails) {
      const parsed = parseUpiEmail(m.subject, m.body);
      if (!parsed) continue;
      if (!senderOk(m.from, m.auth, senderKeyword)) continue;
      await onPayment(parsed);
      handled += 1;
    }
    return handled;
  }

  /** Reads mail newer than the last check (or the last 2 days on the very first run). */
  async function pollOnce() {
    if (!configured()) return 0;
    let mails;
    try {
      mails = lastUid
        ? await fetch_({ sinceUid: lastUid + 1 })
        : await fetch_({ sinceDate: new Date(Date.now() - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000) });
    } catch (err) {
      onError && onError(err);
      return 0; // a transient mail-check failure never crashes the bot; the next poll tries again
    }
    if (mails.length) lastUid = Math.max(lastUid, ...mails.map((m) => m.uid || 0));
    return handle(mails);
  }

  /** Looks for one UTR/transaction id right now, instead of waiting for the next scheduled poll. */
  async function checkNow(text) {
    if (!configured()) return 0;
    let mails;
    try {
      mails = await fetch_({ sinceDate: new Date(Date.now() - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000), matchText: text });
    } catch (err) {
      onError && onError(err);
      return 0;
    }
    return handle(mails);
  }

  /** Starts the background poll loop. Returns a function that stops it. */
  function start(pollSeconds = DEFAULT_POLL_SECONDS) {
    const timer = setInterval(() => {
      pollOnce().catch((err) => onError && onError(err));
    }, pollSeconds * 1000);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  }

  return { configured, pollOnce, checkNow, start };
}

/**
 * Real IMAP fetch: logs in read-only, searches, and parses each message's subject/from/
 * Authentication-Results/body. Loaded lazily (inside this function) so the pure matching
 * logic above has zero hard dependency on `imapflow`/`mailparser` for tests.
 */
async function realFetchMails({ host, user, appPassword }, { sinceUid, sinceDate, matchText }) {
  const { ImapFlow } = require('imapflow');
  const { simpleParser } = require('mailparser');
  const client = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass: appPassword }, logger: false });
  await client.connect();
  const out = [];
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      let query;
      if (sinceUid) query = { uid: `${sinceUid}:*` };
      else if (matchText) query = { since: sinceDate, body: matchText };
      else query = { since: sinceDate };
      for await (const msg of client.fetch(query, { source: true, uid: true })) {
        const parsed = await simpleParser(msg.source);
        out.push({
          uid: msg.uid,
          subject: parsed.subject || '',
          from: (parsed.from && parsed.from.text) || '',
          auth: (parsed.headers && parsed.headers.get('authentication-results')) || '',
          body: parsed.text || (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : ''),
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

/** Admin diagnostic: tries the real IMAP login and says exactly why it fails. Never returns the password. */
async function testConnection({ host = 'imap.gmail.com', user, appPassword }) {
  if (!user || !appPassword) {
    return 'Not set: UPI_MAIL_USER and/or UPI_MAIL_APP_PASSWORD is empty in the environment.';
  }
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass: appPassword }, logger: false });
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    lock.release();
    return 'Login OK. Inbox opened.';
  } catch (err) {
    const raw = String((err && err.message) || err).split(appPassword).join('***');
    return `Failed (${err && err.name ? err.name : 'Error'}): ${raw}`;
  } finally {
    await client.logout().catch(() => {});
  }
}

module.exports = { createUpiMailWatcher, testConnection };
