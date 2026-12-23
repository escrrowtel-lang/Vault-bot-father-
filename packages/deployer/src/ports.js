'use strict';

const { AppError, ErrorCodes } = require('../../shared/src/errors');

/**
 * Picks the lowest free host port in range for a new deployment. Pure function:
 * callers supply the ports already in use (from the deployments table — the
 * source of truth — not from asking the OS, so an allocation can be reserved
 * before the container actually binds it).
 * @param {{ start?: number, end?: number, reserved?: number[] }} [range]
 * @param {Set<number>|number[]} usedPorts ports already assigned to live deployments
 * @returns {number}
 */
function allocatePort(range = {}, usedPorts = []) {
  const start = range.start ?? 20000;
  const end = range.end ?? 29999;
  if (start > end) throw new AppError(ErrorCodes.VALIDATION, 'port range start must not exceed end');
  const reserved = new Set(range.reserved || []);
  const used = usedPorts instanceof Set ? usedPorts : new Set(usedPorts);
  for (let port = start; port <= end; port += 1) {
    if (!reserved.has(port) && !used.has(port)) return port;
  }
  throw new AppError(ErrorCodes.CAPACITY_EXCEEDED, 'No free port left in the deployment port range');
}

module.exports = { allocatePort };
