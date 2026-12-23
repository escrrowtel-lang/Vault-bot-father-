'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { writeEnvFile, formatLine } = require('../src/envFile');

test('writes a 0600 file with KEY=value lines and no quoting', async () => {
  const { path, cleanup } = await writeEnvFile({ BOT_TOKEN: '123:abc', FEATURE: 'on' });
  try {
    const body = await fs.readFile(path, 'utf8');
    assert.equal(body, 'BOT_TOKEN=123:abc\nFEATURE=on\n');
    const stat = await fs.stat(path);
    assert.equal(stat.mode & 0o777, 0o600);
  } finally {
    await cleanup();
  }
});

test('cleanup removes the file and its temp directory', async () => {
  const { path, cleanup } = await writeEnvFile({ A: '1' });
  await cleanup();
  await assert.rejects(() => fs.stat(path));
});

test('rejects a value containing a newline (env-file has no escaping)', () => {
  assert.throws(() => formatLine('A', 'line1\nline2'), /newline/);
});

test('rejects an invalid variable name', () => {
  assert.throws(() => formatLine('1BAD', 'x'), /invalid env var name/);
});
