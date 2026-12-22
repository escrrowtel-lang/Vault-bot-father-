'use strict';

// Same rule as migrations/0002_catalog.sql: a GitHub repository URL only.
const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

class TemplateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TemplateError';
    this.code = code;
  }
}

/**
 * Bot templates. Lifecycle: pending -> approved | rejected; only approved templates can be published.
 * In-memory until the database is approved and wired.
 * @param {{ clock?: () => Date }} [opts]
 */
function createTemplates({ clock = () => new Date() } = {}) {
  let seq = 0;
  const items = new Map();

  function add({ name, repositoryUrl }) {
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 60) {
      throw new TemplateError('bad_name', 'Template name must be 2 to 60 characters.');
    }
    if (!REPO_URL.test(String(repositoryUrl || '').trim())) {
      throw new TemplateError('bad_url', 'Use a GitHub repository URL: https://github.com/owner/repo');
    }
    const t = {
      id: ++seq,
      name: cleanName,
      repositoryUrl: repositoryUrl.trim(),
      reviewStatus: 'pending',
      published: false,
      createdAt: clock(),
    };
    items.set(t.id, t);
    return { ...t };
  }

  function review(id, decision) {
    const t = items.get(id);
    if (!t) throw new TemplateError('not_found', 'Template not found.');
    if (!['approved', 'rejected'].includes(decision)) throw new TemplateError('bad_decision', 'Invalid decision.');
    t.reviewStatus = decision;
    if (decision === 'rejected') t.published = false;
    return { ...t };
  }

  function publish(id) {
    const t = items.get(id);
    if (!t) throw new TemplateError('not_found', 'Template not found.');
    if (t.reviewStatus !== 'approved') {
      throw new TemplateError('not_approved', 'Only approved templates can be published.');
    }
    t.published = true;
    return { ...t };
  }

  function unpublish(id) {
    const t = items.get(id);
    if (!t) throw new TemplateError('not_found', 'Template not found.');
    t.published = false;
    return { ...t };
  }

  const get = (id) => (items.has(id) ? { ...items.get(id) } : null);
  const list = () => [...items.values()].map((t) => ({ ...t }));

  return { add, review, publish, unpublish, get, list };
}

module.exports = { createTemplates, TemplateError, REPO_URL };
