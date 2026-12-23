'use strict';

const { AppError, ErrorCodes } = require('../../shared/src/errors');

/**
 * Converts a catalog plan's resource allotment into Docker CLI flags.
 * Plans with any null field (e.g. 'enterprise' before it is priced) cannot be
 * deployed yet and are rejected with a stable, user-safe error code.
 * @param {{ code: string, cpu: number|null, ramMb: number|null, diskMb: number|null }} plan
 * @param {{ pidsLimit?: number }} [opts]
 * @returns {{ cpus: string, memory: string, memorySwap: string, pidsLimit: string }}
 */
function buildResourceArgs(plan, opts = {}) {
  if (!plan || typeof plan !== 'object') {
    throw new AppError(ErrorCodes.VALIDATION, 'plan is required');
  }
  for (const key of ['cpu', 'ramMb', 'diskMb']) {
    const v = plan[key];
    if (v === null || v === undefined) {
      throw new AppError(
        ErrorCodes.CAPACITY_EXCEEDED,
        `Plan '${plan.code || 'unknown'}' has no ${key} limit yet and cannot be deployed`,
      );
    }
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new AppError(ErrorCodes.VALIDATION, `Plan ${key} must be a positive number`);
    }
  }
  const pidsLimit = opts.pidsLimit ?? 256;
  return {
    cpus: String(plan.cpu),
    memory: `${plan.ramMb}m`,
    // Disabling swap keeps the hard memory ceiling real: without this, a container can
    // use host swap once it hits --memory, which is not an enforced limit any more.
    memorySwap: `${plan.ramMb}m`,
    pidsLimit: String(pidsLimit),
  };
}

/**
 * Checks a reservation of resources against the host capacity the platform keeps
 * for itself and for already-running deployments (own-reported, not re-measured here).
 * @param {{ cpu: number, ramMb: number }} plan
 * @param {{ totalCpu: number, totalRamMb: number, reserveCpu: number, reserveMemoryMb: number, usedCpu: number, usedRamMb: number }} host
 */
function assertCapacity(plan, host) {
  const availableCpu = host.totalCpu - host.reserveCpu - host.usedCpu;
  const availableRamMb = host.totalRamMb - host.reserveMemoryMb - host.usedRamMb;
  if (plan.cpu > availableCpu) {
    throw new AppError(ErrorCodes.CAPACITY_EXCEEDED, 'Not enough CPU capacity available on this host right now');
  }
  if (plan.ramMb > availableRamMb) {
    throw new AppError(ErrorCodes.CAPACITY_EXCEEDED, 'Not enough memory capacity available on this host right now');
  }
}

module.exports = { buildResourceArgs, assertCapacity };
