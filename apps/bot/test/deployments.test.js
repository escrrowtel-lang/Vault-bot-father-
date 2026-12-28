'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDeployments } = require('../src/deployments');

test('create() starts a deployment in collecting_env status, scoped to the customer', () => {
  const deployments = createDeployments({ clock: () => new Date('2026-01-01T00:00:00Z') });
  const d = deployments.create({ customerId: 42, licenceId: 'lic-1', repoId: 1, variationId: 2, plan: { cpu: 0.5 } });
  assert.equal(d.id, 1);
  assert.equal(d.customerId, '42');
  assert.equal(d.status, 'collecting_env');
  assert.equal(d.hostPort, null);
  assert.deepEqual(deployments.listByCustomer(42), [d]);
  assert.deepEqual(deployments.listByCustomer('42'), [d]);
  assert.deepEqual(deployments.listByCustomer(999), []);
});

test('get() returns a copy, not a live reference', () => {
  const deployments = createDeployments();
  const d = deployments.create({ customerId: 1, licenceId: 'l', repoId: 1, variationId: 1, plan: {} });
  const got = deployments.get(d.id);
  got.status = 'tampered';
  assert.equal(deployments.get(d.id).status, 'collecting_env');
});

test('get() returns null for an unknown id', () => {
  const deployments = createDeployments();
  assert.equal(deployments.get(999), null);
});

test('markRunning() sets status, container name and host port', () => {
  const deployments = createDeployments();
  const d = deployments.create({ customerId: 1, licenceId: 'l', repoId: 1, variationId: 1, plan: {} });
  deployments.markRunning(d.id, { containerName: 'vault-bot-1', hostPort: 20000 });
  const got = deployments.get(d.id);
  assert.equal(got.status, 'running');
  assert.equal(got.containerName, 'vault-bot-1');
  assert.equal(got.hostPort, 20000);
  assert.equal(got.error, null);
});

test('markFailed() sets status and records the error, without a port', () => {
  const deployments = createDeployments();
  const d = deployments.create({ customerId: 1, licenceId: 'l', repoId: 1, variationId: 1, plan: {} });
  deployments.markFailed(d.id, new Error('docker build failed'));
  const got = deployments.get(d.id);
  assert.equal(got.status, 'failed');
  assert.match(got.error, /docker build failed/);
  assert.equal(got.hostPort, null);
});

test('listPorts() only counts ports actually assigned to a running deployment', () => {
  const deployments = createDeployments();
  const d1 = deployments.create({ customerId: 1, licenceId: 'l', repoId: 1, variationId: 1, plan: {} });
  const d2 = deployments.create({ customerId: 2, licenceId: 'l', repoId: 1, variationId: 1, plan: {} });
  assert.deepEqual(deployments.listPorts(), []);
  deployments.markRunning(d1.id, { containerName: 'c1', hostPort: 20000 });
  assert.deepEqual(deployments.listPorts(), [20000]);
  deployments.markFailed(d2.id, 'x');
  assert.deepEqual(deployments.listPorts(), [20000]);
});

test('markRunning/markFailed/setStatus throw for an unknown deployment id', () => {
  const deployments = createDeployments();
  assert.throws(() => deployments.markRunning(999, {}), RangeError);
  assert.throws(() => deployments.markFailed(999, 'x'), RangeError);
  assert.throws(() => deployments.setStatus(999, 'deploying'), RangeError);
});

test('usage() only counts deploying/running deployments, not ones still collecting env', () => {
  const deployments = createDeployments();
  const collecting = deployments.create({ customerId: 1, licenceId: 'l', repoId: 1, variationId: 1, plan: { cpu: 1, ramMb: 1024 } });
  const deploying = deployments.create({ customerId: 2, licenceId: 'l', repoId: 1, variationId: 1, plan: { cpu: 0.5, ramMb: 512 } });
  const running = deployments.create({ customerId: 3, licenceId: 'l', repoId: 1, variationId: 1, plan: { cpu: 2, ramMb: 2048 } });
  const failed = deployments.create({ customerId: 4, licenceId: 'l', repoId: 1, variationId: 1, plan: { cpu: 4, ramMb: 4096 } });
  assert.deepEqual(deployments.usage(), { cpu: 0, ramMb: 0 });
  deployments.setStatus(deploying.id, 'deploying');
  deployments.markRunning(running.id, { containerName: 'c', hostPort: 20000 });
  deployments.markFailed(failed.id, 'x');
  assert.deepEqual(deployments.usage(), { cpu: 2.5, ramMb: 2560 });
  void collecting;
});
