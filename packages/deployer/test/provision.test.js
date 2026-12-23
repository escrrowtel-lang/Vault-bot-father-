'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRunArgs, containerName, provision, teardown, listManaged } = require('../src/provision');

const PLAN = { code: 'starter', cpu: 0.25, ramMb: 256, diskMb: 1024 };

test('builds the exact run args for a starter-plan deployment', () => {
  const argv = buildRunArgs({
    deploymentId: 'dep-1',
    image: 'vault-botfather/bot-runtime:1',
    plan: PLAN,
    hostPort: 20000,
    envFilePath: '/tmp/x/env',
  });
  assert.deepEqual(argv, [
    'run', '-d',
    '--name', 'vault-bot-dep-1',
    '--label', 'vault.botfather.deployment-id=dep-1',
    '--label', 'vault.botfather.plan=starter',
    '--restart', 'unless-stopped',
    '--cpus', '0.25',
    '--memory', '256m',
    '--memory-swap', '256m',
    '--pids-limit', '256',
    '-p', '127.0.0.1:20000:8080',
    '--env-file', '/tmp/x/env',
    '--security-opt', 'no-new-privileges',
    '--read-only',
    '--tmpfs', '/tmp',
    'vault-botfather/bot-runtime:1',
  ]);
});

test('never includes an env value inline, only the file path', () => {
  const argv = buildRunArgs({
    deploymentId: 'dep-1',
    image: 'img',
    plan: PLAN,
    hostPort: 20000,
    envFilePath: '/tmp/env-secret-path',
  });
  assert.equal(argv.includes('SECRET'), false);
  assert.ok(argv.includes('/tmp/env-secret-path'));
});

test('rejects a non-positive hostPort', () => {
  assert.throws(() => buildRunArgs({ deploymentId: 'd', image: 'i', plan: PLAN, hostPort: 0, envFilePath: 'x' }));
});

test('provision() calls the injected docker runner with the built argv and returns ids', async () => {
  const calls = [];
  const fakeDocker = async (argv) => {
    calls.push(argv);
    return 'abc123containerid';
  };
  const result = await provision({
    deploymentId: 'dep-2',
    image: 'img:1',
    plan: PLAN,
    hostPort: 20010,
    envFilePath: '/tmp/env',
    docker: fakeDocker,
  });
  assert.equal(result.containerId, 'abc123containerid');
  assert.equal(result.containerName, containerName('dep-2'));
  assert.equal(result.hostPort, 20010);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'run');
});

test('teardown() removes only the named container, force-and-remove', async () => {
  const calls = [];
  await teardown({ deploymentId: 'dep-3', docker: async (argv) => { calls.push(argv); return ''; } });
  assert.deepEqual(calls, [['rm', '-f', 'vault-bot-dep-3']]);
});

test('listManaged() parses docker ps output into structured rows', async () => {
  const fakeDocker = async () => 'cid1\tvault-bot-dep-1\tUp 2 hours\tdep-1\ncid2\tvault-bot-dep-2\tExited (0)\tdep-2';
  const rows = await listManaged({ docker: fakeDocker });
  assert.deepEqual(rows, [
    { id: 'cid1', name: 'vault-bot-dep-1', status: 'Up 2 hours', deploymentId: 'dep-1' },
    { id: 'cid2', name: 'vault-bot-dep-2', status: 'Exited (0)', deploymentId: 'dep-2' },
  ]);
});

test('listManaged() returns an empty array when nothing is managed yet', async () => {
  const rows = await listManaged({ docker: async () => '' });
  assert.deepEqual(rows, []);
});
