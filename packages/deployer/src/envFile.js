'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Formats one `docker --env-file` line. Docker's env-file format has no quoting:
 * a literal newline in a value would corrupt the file and leak into the next key,
 * so newlines are rejected rather than escaped.
 */
function formatLine(key, value) {
  if (!KEY_PATTERN.test(key)) throw new Error(`invalid env var name: ${key}`);
  if (typeof value !== 'string') throw new TypeError(`env value for ${key} must be a string`);
  if (value.includes('\n') || value.includes('\r')) {
    throw new Error(`env value for ${key} contains a newline, which --env-file cannot represent safely`);
  }
  return `${key}=${value}`;
}

/**
 * Writes decrypted env values to a private temp file for `docker run --env-file`.
 * The file is mode 0600, lives outside any directory that gets backed up or served,
 * and the caller MUST call cleanup() once the container has been created — the
 * values never need to touch application logs or the deployments table.
 * @param {Record<string, string>} values already-decrypted plaintext values
 * @returns {Promise<{ path: string, cleanup: () => Promise<void> }>}
 */
async function writeEnvFile(values) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-deploy-'));
  const file = path.join(dir, crypto.randomBytes(8).toString('hex'));
  const body = Object.entries(values).map(([k, v]) => formatLine(k, v)).join('\n');
  await fs.writeFile(file, body + '\n', { mode: 0o600 });
  return {
    path: file,
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { writeEnvFile, formatLine };
