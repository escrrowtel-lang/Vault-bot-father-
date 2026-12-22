'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listMigrations, verifyHistory, DEFAULT_DIR } = require('../src/migrate');
const { libpqEnv, scrub } = require('../src/psql');

function tempDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mig-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}

test('the project migrations folder is a complete, gap-free sequence', () => {
  const list = listMigrations(DEFAULT_DIR);
  assert.ok(list.length >= 6);
  assert.deepEqual(
    list.map((m) => m.version.slice(0, 4)),
    list.map((_, i) => String(i + 1).padStart(4, '0')),
  );
});

test('a gap in the sequence is rejected', () => {
  const dir = tempDir({ '0001_a.sql': 'select 1;', '0003_c.sql': 'select 3;' });
  assert.throws(() => listMigrations(dir), /sequence broken at 0003_c.sql/);
});

test('files that do not match the naming pattern are ignored', () => {
  const dir = tempDir({ '0001_a.sql': 'select 1;', 'notes.md': 'x', 'draft.sql': 'x' });
  assert.equal(listMigrations(dir).length, 1);
});

test('an edited, already-applied migration is detected by checksum', () => {
  const dir = tempDir({ '0001_a.sql': 'select 1;' });
  const [m] = listMigrations(dir);
  fs.writeFileSync(path.join(dir, '0001_a.sql'), 'select 2;');
  const [edited] = listMigrations(dir);
  const applied = new Map([[m.version, m.checksum]]);
  assert.throws(() => verifyHistory([edited], applied), /checksum mismatch/);
});

test('an applied migration missing from disk is detected', () => {
  assert.throws(
    () => verifyHistory([], new Map([['0001_gone', 'abc']])),
    /missing from the migrations folder/,
  );
});

test('libpqEnv moves credentials into environment variables and honours sslmode', () => {
  const env = libpqEnv('postgres://user%40x:p%23ss@db.example.com:6543/postgres?sslmode=disable');
  assert.equal(env.PGHOST, 'db.example.com');
  assert.equal(env.PGPORT, '6543');
  assert.equal(env.PGUSER, 'user@x');
  assert.equal(env.PGPASSWORD, 'p#ss');
  assert.equal(env.PGSSLMODE, 'disable');
});

test('libpqEnv rejects non-postgres URLs', () => {
  assert.throws(() => libpqEnv('mysql://x'), /must start with postgres/);
  assert.throws(() => libpqEnv('not a url'), /not a valid URL/);
});

test('scrub removes connection strings and passwords from error text', () => {
  const out = scrub('failed for postgres://u:secret@h/db and password=hunter2');
  assert.equal(out.includes('secret'), false);
  assert.equal(out.includes('hunter2'), false);
});
