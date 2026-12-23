'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { allocatePort } = require('../src/ports');

test('allocates the first free port in range', () => {
  assert.equal(allocatePort({ start: 20000, end: 20005 }, [20000, 20001]), 20002);
});

test('skips reserved ports even if unused', () => {
  assert.equal(allocatePort({ start: 20000, end: 20005, reserved: [20000, 20001, 20002] }, []), 20003);
});

test('throws CAPACITY_EXCEEDED when the range is exhausted', () => {
  assert.throws(
    () => allocatePort({ start: 20000, end: 20001 }, [20000, 20001]),
    (err) => err.code === 'CAPACITY_EXCEEDED',
  );
});

test('rejects an inverted range', () => {
  assert.throws(() => allocatePort({ start: 20005, end: 20000 }, []));
});
