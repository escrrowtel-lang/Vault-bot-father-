'use strict';

const deployer = require('../../../packages/deployer/src');

/**
 * Runs the real steps of one bot deployment: build the bot's own image from its GitHub
 * repository, allocate a free host port, write the customer's env values to a private
 * temp file, start the container, then always clean the temp file up. Every step is
 * injectable so this is fully unit-testable without a real Docker daemon or network.
 * @param {{
 *   buildImage?: typeof deployer.buildImage,
 *   allocatePort?: typeof deployer.allocatePort,
 *   writeEnvFile?: typeof deployer.writeEnvFile,
 *   provision?: typeof deployer.provision,
 *   portRange?: object,
 * }} [deps]
 */
function createDeployRunner({
  buildImage = deployer.buildImage,
  allocatePort = deployer.allocatePort,
  writeEnvFile = deployer.writeEnvFile,
  provision = deployer.provision,
  portRange = {},
} = {}) {
  /**
   * @param {{
   *   deploymentId: string|number, repositoryUrl: string, plan: {code: string, cpu: number, ramMb: number, diskMb: number},
   *   env: Record<string, string>, usedPorts: number[],
   * }} args
   * @returns {Promise<{ containerName: string, hostPort: number }>}
   */
  async function deploy({ deploymentId, repositoryUrl, plan, env, usedPorts = [] }) {
    const { image } = await buildImage({ deploymentId, repositoryUrl });
    const hostPort = allocatePort(portRange, usedPorts);
    const envFile = await writeEnvFile(env);
    try {
      const result = await provision({ deploymentId, image, plan, hostPort, envFilePath: envFile.path });
      return { containerName: result.containerName, hostPort: result.hostPort };
    } finally {
      await envFile.cleanup();
    }
  }

  return { deploy };
}

module.exports = { createDeployRunner };
