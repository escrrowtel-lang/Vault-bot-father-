'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildImage, imageTag } = require('../src/build');
const { AppError } = require('../../shared/src/errors');

test('buildImage: clones the repo then builds its Dockerfile, in that order, with the right args', async () => {
  const calls = [];
  const run = async (cmd, argv) => {
    calls.push({ cmd, argv });
    return '';
  };
  const result = await buildImage({
    deploymentId: 'dep-1',
    repositoryUrl: 'https://github.com/escrrowtel-lang/Vault-new-store-bot',
    run,
  });
  assert.equal(result.image, imageTag('dep-1'));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].cmd, 'git');
  assert.deepEqual(calls[0].argv.slice(0, 3), ['clone', '--depth', '1']);
  assert.equal(calls[0].argv[3], 'https://github.com/escrrowtel-lang/Vault-new-store-bot');
  assert.equal(calls[1].cmd, 'docker');
  assert.deepEqual(calls[1].argv.slice(0, 2), ['build', '-t']);
  assert.equal(calls[1].argv[2], imageTag('dep-1'));
  // the clone directory is the last build arg, and it's a fresh temp dir, not the cwd
  assert.equal(calls[1].argv[3], calls[0].argv[4]);
});

test('buildImage: rejects anything that is not a plain GitHub repository URL', async () => {
  await assert.rejects(
    () => buildImage({ deploymentId: 'dep-1', repositoryUrl: 'https://example.com/evil', run: async () => '' }),
    AppError,
  );
  await assert.rejects(
    () => buildImage({ deploymentId: 'dep-1', repositoryUrl: 'not a url; rm -rf /', run: async () => '' }),
    AppError,
  );
});

test('buildImage: requires a deployment id', async () => {
  await assert.rejects(
    () => buildImage({ repositoryUrl: 'https://github.com/a/b', run: async () => '' }),
    AppError,
  );
});

test('buildImage: a clone failure is wrapped as an AppError, and docker build is never attempted', async () => {
  let dockerCalled = false;
  const run = async (cmd) => {
    if (cmd === 'git') throw new Error('repository not found');
    dockerCalled = true;
    return '';
  };
  await assert.rejects(
    () => buildImage({ deploymentId: 'dep-1', repositoryUrl: 'https://github.com/a/b', run }),
    AppError,
  );
  assert.equal(dockerCalled, false);
});

test('buildImage: a build failure is wrapped as an AppError', async () => {
  const run = async (cmd) => {
    if (cmd === 'docker') throw new Error('Dockerfile not found');
    return '';
  };
  await assert.rejects(
    () => buildImage({ deploymentId: 'dep-1', repositoryUrl: 'https://github.com/a/b', run }),
    AppError,
  );
});
