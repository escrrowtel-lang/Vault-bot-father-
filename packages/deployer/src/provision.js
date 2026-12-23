'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { AppError, ErrorCodes } = require('../../shared/src/errors');
const { buildResourceArgs } = require('./limits');

const execFileAsync = promisify(execFile);

// Every deployment container carries this label so it can be found, counted and
// reconciled later without trusting anything stored outside Docker itself.
const LABEL_PREFIX = 'vault.botfather';

/**
 * Builds the full `docker run` argument list for one customer deployment.
 * Pure and side-effect free, so it can be unit-tested without a Docker daemon.
 * @param {object} args
 * @param {string} args.deploymentId stable id (e.g. the deployments table UUID)
 * @param {string} args.image image reference, e.g. 'vault-botfather/bot-runtime:1'
 * @param {{ code: string, cpu: number, ramMb: number, diskMb: number }} args.plan
 * @param {number} args.hostPort
 * @param {number} [args.containerPort]
 * @param {string} args.envFilePath path from writeEnvFile(); never a value itself
 * @returns {string[]} argv to pass to `docker`, e.g. execFile('docker', argv)
 */
function buildRunArgs({ deploymentId, image, plan, hostPort, containerPort = 8080, envFilePath }) {
  if (!deploymentId) throw new AppError(ErrorCodes.VALIDATION, 'deploymentId is required');
  if (!image) throw new AppError(ErrorCodes.VALIDATION, 'image is required');
  if (!Number.isInteger(hostPort) || hostPort <= 0) {
    throw new AppError(ErrorCodes.VALIDATION, 'hostPort must be a positive integer');
  }
  const res = buildResourceArgs(plan);
  return [
    'run',
    '-d',
    '--name', containerName(deploymentId),
    '--label', `${LABEL_PREFIX}.deployment-id=${deploymentId}`,
    '--label', `${LABEL_PREFIX}.plan=${plan.code}`,
    '--restart', 'unless-stopped',
    '--cpus', res.cpus,
    '--memory', res.memory,
    '--memory-swap', res.memorySwap,
    '--pids-limit', res.pidsLimit,
    // Each deployment is isolated from the others and from the host network by default
    // (Docker's default bridge); only the one mapped port is reachable from outside.
    '-p', `127.0.0.1:${hostPort}:${containerPort}`,
    '--env-file', envFilePath,
    '--security-opt', 'no-new-privileges',
    '--read-only',
    '--tmpfs', '/tmp',
    image,
  ];
}

function containerName(deploymentId) {
  return `vault-bot-${deploymentId}`;
}

/**
 * Runs a docker CLI subcommand with execFile (argv array — never a shell string,
 * so a value that reached this far can't be interpreted as a shell command).
 * @param {string[]} argv
 */
async function runDocker(argv) {
  try {
    const { stdout } = await execFileAsync('docker', argv, { timeout: 30_000 });
    return stdout.trim();
  } catch (err) {
    throw new AppError(ErrorCodes.INTERNAL, `docker ${argv[0]} failed: ${err.message}`, { argv: argv[0] });
  }
}

/**
 * Starts one customer's bot container. Caller is responsible for calling
 * envFile.cleanup() afterward (success or failure) so no plaintext secret file
 * outlives the `docker run` call that read it.
 * @returns {Promise<{ containerId: string, containerName: string, hostPort: number }>}
 */
async function provision({ deploymentId, image, plan, hostPort, containerPort, envFilePath, docker = runDocker }) {
  const argv = buildRunArgs({ deploymentId, image, plan, hostPort, containerPort, envFilePath });
  const containerId = await docker(argv);
  return { containerId, containerName: containerName(deploymentId), hostPort };
}

/** Stops and removes exactly one deployment's container. Touches nothing else. */
async function teardown({ deploymentId, docker = runDocker }) {
  const name = containerName(deploymentId);
  await docker(['rm', '-f', name]);
}

/** Lists containers this platform created, by reading Docker's own labels — not a cache. */
async function listManaged({ docker = runDocker } = {}) {
  const out = await docker([
    'ps', '-a',
    '--filter', `label=${LABEL_PREFIX}.deployment-id`,
    '--format', '{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Label "' + LABEL_PREFIX + '.deployment-id"}}',
  ]);
  if (!out) return [];
  return out.split('\n').map((line) => {
    const [id, name, status, deploymentId] = line.split('\t');
    return { id, name, status, deploymentId };
  });
}

module.exports = { buildRunArgs, containerName, provision, teardown, listManaged, LABEL_PREFIX };
