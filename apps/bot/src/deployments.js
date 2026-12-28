'use strict';

/**
 * One row per paid bot-licence: tracks the customer's progress from "collecting env
 * values" through to a running (or failed) container. In-memory for now, same contract
 * once Postgres is wired.
 * @param {{ clock?: () => Date }} [opts]
 */
function createDeployments({ clock = () => new Date() } = {}) {
  let seq = 0;
  const rows = new Map();

  /** @param {{ customerId: string, licenceId: string, repoId: number, variationId: number, plan: object }} args */
  function create({ customerId, licenceId, repoId, variationId, plan }) {
    const d = {
      id: ++seq,
      customerId: String(customerId),
      licenceId,
      repoId,
      variationId,
      plan,
      status: 'collecting_env', // collecting_env -> deploying -> running -> failed
      containerName: null,
      hostPort: null,
      error: null,
      createdAt: clock(),
    };
    rows.set(d.id, d);
    return { ...d };
  }

  function get(id) {
    const d = rows.get(Number(id));
    return d ? { ...d } : null;
  }

  function listByCustomer(customerId) {
    return [...rows.values()].filter((d) => d.customerId === String(customerId)).map((d) => ({ ...d }));
  }

  /** Ports already handed to a live (or being-created) container, so a new one never collides. */
  function listPorts() {
    return [...rows.values()].filter((d) => d.hostPort).map((d) => d.hostPort);
  }

  /**
   * Total CPU/RAM already committed to deployments that are building or running right now,
   * so a new one can be checked against the host's real remaining headroom before it starts.
   * A deployment still 'collecting_env' (waiting on the customer) hasn't committed anything yet.
   */
  function usage() {
    let cpu = 0;
    let ramMb = 0;
    for (const d of rows.values()) {
      if (d.status === 'deploying' || d.status === 'running') {
        cpu += d.plan?.cpu || 0;
        ramMb += d.plan?.ramMb || 0;
      }
    }
    return { cpu, ramMb };
  }

  function setStatus(id, status) {
    const d = rows.get(Number(id));
    if (!d) throw new RangeError(`deployment not found: ${id}`);
    d.status = status;
  }

  function markRunning(id, { containerName, hostPort }) {
    const d = rows.get(Number(id));
    if (!d) throw new RangeError(`deployment not found: ${id}`);
    d.status = 'running';
    d.containerName = containerName;
    d.hostPort = hostPort;
    d.error = null;
  }

  function markFailed(id, error) {
    const d = rows.get(Number(id));
    if (!d) throw new RangeError(`deployment not found: ${id}`);
    d.status = 'failed';
    d.error = String(error);
  }

  return { create, get, listByCustomer, listPorts, usage, setStatus, markRunning, markFailed };
}

module.exports = { createDeployments };
