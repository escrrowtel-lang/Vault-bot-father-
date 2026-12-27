'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AppError, ErrorCodes } = require('../../shared/src/errors');

const execFileAsync = promisify(execFile);

// Mirrors apps/bot/src/repos.js's own REPO_URL check — only ever a plain GitHub URL,
// never a value that could be interpreted as a shell command (argv array, not a shell string).
const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function imageTag(deploymentId) {
  return `vault-botfather/deploy-${deploymentId}:latest`;
}

/** Runs one CLI command (argv array, no shell) with a generous timeout for clone/build. */
async function defaultRun(cmd, argv, opts = {}) {
  try {
    const { stdout } = await execFileAsync(cmd, argv, { timeout: opts.timeout ?? 10 * 60_000 });
    return stdout.trim();
  } catch (err) {
    throw new AppError(ErrorCodes.INTERNAL, `${cmd} ${argv[0]} failed: ${err.message}`, { cmd, step: argv[0] });
  }
}

/**
 * Clones a bot's own GitHub repository into a fresh, isolated temp directory and builds
 * its own Dockerfile into a locally tagged image. The clone directory is always removed
 * afterward (success or failure); only the built image persists.
 * @param {{ deploymentId: string|number, repositoryUrl: string, run?: Function }} args
 * @returns {Promise<{ image: string }>}
 */
async function buildImage({ deploymentId, repositoryUrl, run = defaultRun }) {
  if (!deploymentId) throw new AppError(ErrorCodes.VALIDATION, 'deploymentId is required');
  if (!REPO_URL.test(String(repositoryUrl || ''))) {
    throw new AppError(ErrorCodes.VALIDATION, 'repositoryUrl must be a GitHub repository URL');
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-build-'));
  try {
    const image = imageTag(deploymentId);
    try {
      await run('git', ['clone', '--depth', '1', repositoryUrl, dir]);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(ErrorCodes.INTERNAL, `git clone failed: ${err.message}`, { deploymentId });
    }
    try {
      await run('docker', ['build', '-t', image, dir]);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(ErrorCodes.INTERNAL, `docker build failed: ${err.message}`, { deploymentId });
    }
    return { image };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

module.exports = { buildImage, imageTag, REPO_URL };
