'use strict';

// Owner-registered bot repositories. The repository URL is owner-only and never reaches customers.
const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]{1,63}$/;
const DB_TYPES = ['none', 'platform_provided', 'customer_external'];
// A help video link for an env field (e.g. "where to get this token from"). Any http(s) URL.
const HELP_VIDEO_URL = /^https?:\/\/\S+$/;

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
      if (f.helpVideoUrl && !HELP_VIDEO_URL.test(String(f.helpVideoUrl))) {
        throw new RepoError('bad_help_url', `Invalid video link for ${f.key}: use a full http(s) URL.`);
      }
    }
    const r = {
      id: ++seq,
      name: cleanName,
      description: cleanDesc,
      repositoryUrl: url,
      databaseType,
      envFields: envFields.map((f) => ({
        key: f.key,
        label: f.label || f.key,
        required: f.required !== false,
        secret: !!f.secret,
        // Shown to the customer during setup, once that flow collects env values (not yet built).
        helpVideoUrl: f.helpVideoUrl ? String(f.helpVideoUrl).trim() : null,
      })),
      enabled: false,
      variations: [],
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

  function addVariation(repoId, { name, cpu, ramMb, diskMb, maxUsers = null }) {
    const r = repos.get(Number(repoId));
    if (!r) throw new RepoError('not_found', 'Bot not found.');
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 40) throw new RepoError('bad_name', 'Variation name must be 2 to 40 characters.');
    if (!(Number(cpu) > 0) || !(Number(cpu) <= 16)) throw new RepoError('bad_cpu', 'CPU must be between 0.1 and 16.');
    if (!Number.isInteger(Number(ramMb)) || Number(ramMb) < 64 || Number(ramMb) > 65536) throw new RepoError('bad_ram', 'RAM must be 64 to 65536 MB.');
    if (!Number.isInteger(Number(diskMb)) || Number(diskMb) < 100 || Number(diskMb) > 102400) throw new RepoError('bad_disk', 'Disk must be 100 to 102400 MB.');
    const vid = r.variations.length + 1;
    r.variations.push({
      id: vid,
      name: cleanName,
      cpu: Number(cpu),
      ramMb: Number(ramMb),
      diskMb: Number(diskMb),
      maxUsers: maxUsers === null ? null : Number(maxUsers),
      enabled: true,
      prices: {},
    });
    return { ...r.variations[r.variations.length - 1] };
  }

  function setVariationPrice(repoId, variationId, durationCode, paise) {
    const r = repos.get(Number(repoId));
    const v = r && r.variations.find((x) => x.id === Number(variationId));
    if (!v) throw new RepoError('not_found', 'Variation not found.');
    if (!Number.isInteger(paise) || paise <= 0) throw new RepoError('bad_price', 'Price must be a positive whole number of paise.');
    v.prices[durationCode] = paise;
  }

  const get = (id) => {
    const r = repos.get(Number(id));
    return r ? { ...r, variations: r.variations.map((v) => ({ ...v, prices: { ...v.prices } })) } : null;
  };
  const listOwner = () => [...repos.values()].map((r) => ({ ...r }));
  /** Customer view: no URL, no internal fields. */
  const listPublic = () =>
    [...repos.values()].filter((r) => r.enabled).map((r) => ({ id: r.id, name: r.name, description: r.description }));

  return { add, setEnabled, get, listOwner, listPublic, addVariation, setVariationPrice };
}

module.exports = { createRepos, RepoError, REPO_URL, ENV_KEY, HELP_VIDEO_URL };
