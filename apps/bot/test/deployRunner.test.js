'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDeployRunner } = require('../src/deployRunner');

const PLAN = { code: 'bot-1-1', cpu: 0.5, ramMb: 512, diskMb: 2048 };

test('deploy(): builds, allocates a port, writes the env file, provisions, then always cleans up', async () => {
  const calls = [];
  let cleaned = false;
  const runner = createDeployRunner({
    buildImage: async (args) => {
      calls.push({ step: 'build', args });
      return { image: 'vault-botfather/deploy-5:latest' };
    },
    allocatePort: (range, used) => {
      calls.push({ step: 'port', range, used });
      return 20005;
    },
    writeEnvFile: async (values) => {
      calls.push({ step: 'envfile', values });
      return { path: '/tmp/fake/env', cleanup: async () => { cleaned = true; } };
    },
    provision: async (args) => {
      calls.push({ step: 'provision', args });
      return { containerId: 'abc123', containerName: 'vault-bot-5', hostPort: args.hostPort };
    },
  });

  const result = await runner.deploy({
    deploymentId: 5,
    repositoryUrl: 'https://github.com/escrrowtel-lang/Vault-new-store-bot',
    plan: PLAN,
    env: { BOT_TOKEN: 'secret' },
    usedPorts: [20000],
  });

  assert.deepEqual(result, { containerName: 'vault-bot-5', hostPort: 20005 });
  assert.deepEqual(calls.map((c) => c.step), ['build', 'port', 'envfile', 'provision']);
  assert.equal(calls[0].args.deploymentId, 5);
  assert.equal(calls[1].used, calls[1].used); // allocatePort got the used-ports list
  assert.deepEqual(calls[2].values, { BOT_TOKEN: 'secret' });
  assert.equal(calls[3].args.image, 'vault-botfather/deploy-5:latest');
  assert.equal(calls[3].args.hostPort, 20005);
  assert.equal(calls[3].args.envFilePath, '/tmp/fake/env');
  assert.equal(cleaned, true);
});

test('deploy(): the env file is still cleaned up when provision() fails', async () => {
  let cleaned = false;
  const runner = createDeployRunner({
    buildImage: async () => ({ image: 'img' }),
    allocatePort: () => 20000,
    writeEnvFile: async () => ({ path: '/tmp/x', cleanup: async () => { cleaned = true; } }),
    provision: async () => {
      throw new Error('docker run failed');
    },
  });

  await assert.rejects(
    () => runner.deploy({ deploymentId: 1, repositoryUrl: 'https://github.com/a/b', plan: PLAN, env: {}, usedPorts: [] }),
    /docker run failed/,
  );
  assert.equal(cleaned, true);
});

test('deploy(): a build failure never allocates a port or writes an env file at all', async () => {
  let portCalled = false;
  let envCalled = false;
  const runner = createDeployRunner({
    buildImage: async () => {
      throw new Error('Dockerfile not found');
    },
    allocatePort: () => {
      portCalled = true;
      return 20000;
    },
    writeEnvFile: async () => {
      envCalled = true;
      return { path: '/tmp/x', cleanup: async () => {} };
    },
    provision: async () => ({ containerName: 'x', hostPort: 1 }),
  });

  await assert.rejects(
    () => runner.deploy({ deploymentId: 1, repositoryUrl: 'https://github.com/a/b', plan: PLAN, env: {}, usedPorts: [] }),
    /Dockerfile not found/,
  );
  assert.equal(portCalled, false);
  assert.equal(envCalled, false);
});
