'use strict';

const REDACTED = '[REDACTED]';

// Keys whose values must never reach logs, regardless of nesting.
const SECRET_KEY_PATTERN = /(token|secret|password|passwd|api[_-]?key|service[_-]?role|private|credential|authorization|cookie|master[_-]?key|database[_-]?url|dsn|connection[_-]?string)/i;

// Inline patterns that look like credentials inside free text.
const INLINE_PATTERNS = [
  /postgres(ql)?:\/\/[^\s'"]+/gi,
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, // Telegram bot token shape
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g,
];

function redactString(value) {
  let out = value;
  for (const pattern of INLINE_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  return out;
}

/**
 * Deep-redacts a value for logging. Returns a new structure; input is not mutated.
 * Depth-limited to avoid cycles and runaway payloads.
 */
function redact(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[Truncated]';
  if (typeof value === 'string') return redactString(value);
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      code: value.code,
      stack: value.stack ? redactString(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => redact(v, depth + 1, seen));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY_PATTERN.test(k) ? REDACTED : redact(v, depth + 1, seen);
  }
  return out;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Structured JSON logger. Every record passes through redact() before output.
 * @param {{ level?: string, service?: string, sink?: (line: string) => void,
 *   ringSize?: number, ring?: object[] }} opts `ringSize` keeps the last N
 *   already-redacted records in memory (e.g. for an admin UI to read back) —
 *   0 (default) keeps none. `ring` lets a child logger share its parent's buffer.
 */
function createLogger({ level = 'info', service = 'vault', sink, ringSize = 0, ring } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const write = sink || ((line) => process.stdout.write(line + '\n'));
  const buffer = ring || (ringSize > 0 ? [] : null);

  const emit = (lvl, msg, fields) => {
    if (LEVELS[lvl] < threshold) return;
    const record = {
      time: new Date().toISOString(),
      level: lvl,
      service,
      msg: redactString(String(msg)),
      ...(fields ? redact(fields) : {}),
    };
    if (buffer) {
      buffer.push(record);
      if (buffer.length > ringSize) buffer.shift();
    }
    write(JSON.stringify(record));
  };

  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    /** Last `limit` log records (already redacted), newest last. Empty if ringSize was 0. */
    recent: (limit) => {
      if (!buffer) return [];
      return limit ? buffer.slice(-limit) : buffer.slice();
    },
    child: (bindings) =>
      createLogger({
        level,
        service: `${service}:${bindings.component || 'child'}`,
        sink: write,
        ringSize,
        ring: buffer || undefined,
      }),
  };
}

module.exports = { createLogger, redact, redactString, SECRET_KEY_PATTERN };
