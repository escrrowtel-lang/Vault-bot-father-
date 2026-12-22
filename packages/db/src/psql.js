'use strict';

const { spawn } = require('node:child_process');

const PSQL_BIN = process.env.PSQL_BIN || 'psql';

/**
 * Converts a postgres:// URL into libpq environment variables. Credentials go into
 * the environment, never onto the command line, so they do not show in process lists.
 * @param {string} databaseUrl
 * @returns {Record<string, string>}
 */
function libpqEnv(databaseUrl) {
  let u;
  try {
    u = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must start with postgres://');
  }
  return {
    PGHOST: decodeURIComponent(u.hostname),
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres',
    PGSSLMODE: u.searchParams.get('sslmode') || 'require',
    PGCONNECT_TIMEOUT: '15',
    PGAPPNAME: 'vault-botfather-migrate',
  };
}

/** Removes anything that looks like a credential from text that may be logged. */
function scrub(text) {
  return String(text)
    .replace(/postgres(ql)?:\/\/[^\s'"]+/gi, '[REDACTED_URL]')
    .replace(/password[=:]\s*\S+/gi, 'password=[REDACTED]');
}

/**
 * Runs psql with the given SQL on stdin. Stops at the first error (ON_ERROR_STOP).
 * @param {string} databaseUrl
 * @param {string} sql
 * @param {{ psqlBin?: string, extraArgs?: string[] }} [opts]
 * @returns {Promise<string>} stdout, unaligned and tuples-only
 */
function runPsql(databaseUrl, sql, opts = {}) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...(opts.extraArgs || [])];
  return new Promise((resolve, reject) => {
    let env;
    try {
      env = { ...process.env, ...libpqEnv(databaseUrl) };
    } catch (err) {
      reject(err);
      return;
    }
    const child = spawn(opts.psqlBin || PSQL_BIN, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      reject(new Error(`could not start psql (${scrub(err.message)}). Install the PostgreSQL client.`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new PsqlError(code, scrub(stderr.trim() || 'psql failed')));
    });
    child.stdin.end(sql);
  });
}

class PsqlError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PsqlError';
    this.exitCode = code;
  }
}

module.exports = { runPsql, libpqEnv, scrub, PsqlError };
