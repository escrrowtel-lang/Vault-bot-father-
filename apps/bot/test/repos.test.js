'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRepos, RepoError } = require('../src/repos');

test('repos: env field accepts an optional help video URL', () => {
  const repos = createRepos();
  const r = repos.add({
    name: 'Helper Bot',
    description: 'Simple helper',
    repositoryUrl: 'https://github.com/owner/helper-bot',
    envFields: [{ key: 'BOT_TOKEN', label: 'Bot token', secret: true, helpVideoUrl: 'https://example.com/how-to' }],
  });
  assert.equal(r.envFields[0].helpVideoUrl, 'https://example.com/how-to');
});

test('repos: env field help video URL defaults to null when not given', () => {
  const repos = createRepos();
  const r = repos.add({
    name: 'Helper Bot',
    description: 'Simple helper',
    repositoryUrl: 'https://github.com/owner/helper-bot',
    envFields: [{ key: 'BOT_TOKEN' }],
  });
  assert.equal(r.envFields[0].helpVideoUrl, null);
});

test('repos: a non-http(s) help video URL is refused', () => {
  const repos = createRepos();
  assert.throws(
    () =>
      repos.add({
        name: 'Helper Bot',
        description: 'Simple helper',
        repositoryUrl: 'https://github.com/owner/helper-bot',
        envFields: [{ key: 'BOT_TOKEN', helpVideoUrl: 'javascript:alert(1)' }],
      }),
    RepoError,
  );
});
