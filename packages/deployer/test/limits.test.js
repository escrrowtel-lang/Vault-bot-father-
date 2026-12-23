'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildResourceArgs, assertCapacity } = require('../src/limits');

test('converts a priced plan into docker flags', () => {
  const res = buildResourceArgs({ code: 'starter', cpu: 0.25, ramMb: 256, diskMb: 1024 });
  assert.deepEqual(res, { cpus: '0.25', memory: '256m', memorySwap: '256m', pidsLimit: '256' });
});

test('rejects an unpriced plan (null fields) with CAPACITY_EXCEEDED', () => {
  assert.throws(
    () => buildResourceArgs({ code: 'enterprise', cpu: null, ramMb: null, diskMb: null }),
    (err) => err.code === 'CAPACITY_EXCEEDED',
  );
});

test('rejects a non-positive cpu or ram value', () => {
  assert.throws(() => buildResourceArgs({ code: 'x', cpu: 0, ramMb: 256, diskMb: 1024 }));
  assert.throws(() => buildResourceArgs({ code: 'x', cpu: 1, ramMb: -1, diskMb: 1024 }));
});

test('assertCapacity passes when enough headroom remains', () => {
  assertCapacity(
    { cpu: 1, ramMb: 1024 },
    { totalCpu: 4, totalRamMb: 8192, reserveCpu: 0.5, reserveMemoryMb: 1024, usedCpu: 1, usedRamMb: 2048 },
  );
});

test('assertCapacity rejects when the host is full', () => {
  assert.throws(
    () =>
      assertCapacity(
        { cpu: 1, ramMb: 1024 },
        { totalCpu: 4, totalRamMb: 8192, reserveCpu: 0.5, reserveMemoryMb: 1024, usedCpu: 3.6, usedRamMb: 2048 },
      ),
    (err) => err.code === 'CAPACITY_EXCEEDED',
  );
});
