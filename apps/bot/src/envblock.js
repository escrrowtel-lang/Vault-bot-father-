'use strict';

// Parses a multi-line KEY=VALUE block pasted in one message.
// Errors name the key or line number only, never the value, so secrets stay out of logs and replies.
const ENV_KEY = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_LINES = 100;
const MAX_VALUE_LENGTH = 4096;

function parseEnvBlock(text, { fields = [] } = {}) {
  const errors = [];
  const values = {};
  const allowed = new Map(fields.map((f) => [f.key, f]));
  const lines = String(text || '').split(/\r?\n/);

  if (lines.length > MAX_LINES) {
    return { values, errors: [`too many lines (max ${MAX_LINES})`] };
  }

  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = body.indexOf('=');
    if (eq < 1) {
      errors.push(`line ${index + 1}: expected KEY=VALUE`);
      return;
    }
    const key = body.slice(0, eq).trim();
    let value = body.slice(eq + 1).trim();
    if (!ENV_KEY.test(key)) {
      errors.push(`line ${index + 1}: invalid key name`);
      return;
    }
    if (values[key] !== undefined) {
      errors.push(`line ${index + 1}: ${key} is repeated`);
      return;
    }
    if (allowed.size && !allowed.has(key)) {
      errors.push(`line ${index + 1}: ${key} is not a field of this bot`);
      return;
    }
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value.length === 0) {
      errors.push(`line ${index + 1}: ${key} has no value`);
      return;
    }
    if (value.length > MAX_VALUE_LENGTH) {
      errors.push(`line ${index + 1}: ${key} is too long`);
      return;
    }
    values[key] = value;
  });

  for (const f of fields) {
    if (f.required && values[f.key] === undefined) {
      errors.push(`missing required field: ${f.key}`);
    }
  }

  return { values, errors };
}

module.exports = { parseEnvBlock, ENV_KEY, MAX_LINES, MAX_VALUE_LENGTH };
