'use strict';

// Owner-registered bot repositories. The repository URL is owner-only and never reaches customers.
const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]{1,63}$/;
const DB_TYPES = ['none', 'platform_provided', 'customer_external'];

class RepoError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RepoError';
    this.code = code;
  }
}

/** @param {{ clock?: () => Date }} [opts] */
function createRepos({ clock = () => new Date() } = {}) {
  let seq = 0;
  const repos = new Map();

  function add({ name, description, repositoryUrl, databaseType = 'none', envFields = [] }) {
    const cleanName = String(name || '').trim();
    const cleanDesc = String(description || '').trim();
    const url = String(repositoryUrl || '').trim();
    if (cleanName.length < 2 || cleanName.length > 60) throw new RepoError('bad_name', 'Name must be 2 to 60 characters.');
    if (cleanDesc.length < 5 || cleanDesc.length > 2000) throw new RepoError('bad_desc', 'Description must be 5 to 2000 characters.');
    if (!REPO_URL.test(url)) throw new RepoError('bad_url', 'Use a GitHub repository URL: https://github.com/owner/repo');
    if (!DB_TYPES.includes(databaseType)) throw new RepoError('bad_db', 'Unknown database type.');
    for (const f of envFields) {
      if (!ENV_KEY.test(f.key)) throw new RepoError('bad_env_key', `Invalid env name: ${f.key}`);
    }
    const r = {
      id: ++seq,
      name: cleanName,
      description: cleanDesc,
      repositoryUrl: url,
      databaseType,
      envFields: envFields.map((f) => ({ key: f.key, label: f.label || f.key, required: f.required !== false, secret: !!f.secret })),
      enabled: false,
      createdAt: clock(),
    };
    repos.set(r.id, r);
    return { ...r };
  }

  function setEnabled(id, enabled) {
    const r = repos.get(Number(id));
    if (!r) throw new RepoError('not_found', 'Bot not found.');
    r.enabled = !!enabled;
    return { ...r };
  }

  const get = (id) => (repos.has(Number(id)) ? { ...repos.get(Number(id)) } : null);
  const listOwner = () => [...repos.values()].map((r) => ({ ...r }));
  /** Customer view: no URL, no internal fields. */
  const listPublic = () =>
    [...repos.values()].filter((r) => r.enabled).map((r) => ({ id: r.id, name: r.name, description: r.description }));

  return { add, setEnabled, get, listOwner, listPublic };
}

module.exports = { createRepos, RepoError, REPO_URL, ENV_KEY };
