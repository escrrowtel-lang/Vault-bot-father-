'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { runPsql } = require('./psql');

const FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.sql$/;
const DEFAULT_DIR = path.resolve(__dirname, '../../../migrations');
const LOCK_KEY = 724001; // advisory lock id: only one migrator runs at a time

/**
 * Lists migration files in order and computes their checksums.
 * Rejects gaps and duplicate numbers so the history stays unambiguous.
 */
function listMigrations(dir = DEFAULT_DIR) {
  const files = fs.readdirSync(dir).filter((f) => FILE_PATTERN.test(f)).sort();
  const seen = new Set();
  let expected = 1;
  return files.map((file) => {
    const n = Number(file.match(FILE_PATTERN)[1]);
    if (n !== expected) {
      throw new Error(`migration sequence broken at ${file}: expected number ${String(expected).padStart(4, '0')}`);
    }
    expected += 1;
    if (seen.has(n)) throw new Error(`duplicate migration number ${file}`);
    seen.add(n);
    const abs = path.join(dir, file);
    return {
      version: file.replace(/\.sql$/, ''),
      file: abs,
      checksum: crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex'),
    };
  });
}

async function readApplied(databaseUrl) {
  await runPsql(
    databaseUrl,
    `create table if not exists schema_migrations (
       version    text primary key,
       checksum   text not null,
       applied_at timestamptz not null default now()
     );`,
  );
  const out = await runPsql(databaseUrl, 'select version || \'|\' || checksum from schema_migrations order by version;');
  return new Map(out.split('\n').filter(Boolean).map((line) => line.split('|')));
}

/**
 * Reports applied and pending migrations without changing the database.
 * @returns {Promise<{applied: string[], pending: string[]}>}
 */
async function status({ databaseUrl, dir = DEFAULT_DIR }) {
  const migrations = listMigrations(dir);
  const applied = await readApplied(databaseUrl);
  verifyHistory(migrations, applied);
  return {
    applied: migrations.filter((m) => applied.has(m.version)).map((m) => m.version),
    pending: migrations.filter((m) => !applied.has(m.version)).map((m) => m.version),
  };
}

/** Refuses to continue if an applied migration was edited or is missing. */
function verifyHistory(migrations, applied) {
  const known = new Map(migrations.map((m) => [m.version, m]));
  for (const [version, checksum] of applied) {
    const m = known.get(version);
    if (!m) throw new Error(`applied migration ${version} is missing from the migrations folder`);
    if (m.checksum !== checksum) {
      throw new Error(`applied migration ${version} was modified after it ran (checksum mismatch). Add a new migration instead.`);
    }
  }
}

/**
 * Applies pending migrations in order. Each migration runs in its own transaction,
 * together with its history row. A failure stops the run and rolls that migration back.
 * @returns {Promise<string[]>} versions applied in this run
 */
async function migrate({ databaseUrl, dir = DEFAULT_DIR, log = () => {} }) {
  const migrations = listMigrations(dir);
  if (migrations.length === 0) throw new Error(`no migrations found in ${dir}`);
  const applied = await readApplied(databaseUrl);
  verifyHistory(migrations, applied);

  const pending = migrations.filter((m) => !applied.has(m.version));
  if (pending.length === 0) return [];

  // Contents are sent over stdin (not psql \i), so the bytes run exactly as checksummed
  // and no file path has to be visible to the client.
  const script = [
    '\\set ON_ERROR_STOP on',
    `select pg_advisory_lock(${LOCK_KEY});`,
    ...pending.flatMap((m) => [
      'begin;',
      fs.readFileSync(m.file, 'utf8'),
      `insert into schema_migrations (version, checksum) values ('${m.version}', '${m.checksum}');`,
      'commit;',
    ]),
    `select pg_advisory_unlock(${LOCK_KEY});`,
  ].join('\n');

  for (const m of pending) log(`applying ${m.version}`);
  await runPsql(databaseUrl, script);
  return pending.map((m) => m.version);
}

module.exports = { migrate, status, listMigrations, verifyHistory, DEFAULT_DIR };

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  const cmd = process.argv[2] || 'up';
  if (!url || url.includes('REPLACE_ME')) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env and fill in the Supabase connection string.');
    process.exit(1);
  }
  const run = cmd === 'status' ? status({ databaseUrl: url }) : migrate({ databaseUrl: url, log: (m) => console.log(m) });
  run
    .then((r) => {
      if (cmd === 'status') console.log(JSON.stringify(r, null, 2));
      else console.log(r.length ? `applied ${r.length} migration(s)` : 'database is up to date');
    })
    .catch((err) => {
      console.error(`migration failed: ${err.message}`);
      process.exit(1);
    });
}
