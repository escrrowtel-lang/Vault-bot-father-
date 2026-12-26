'use strict';

/**
 * The web admin panel's single HTML page. Static markup + a small inline
 * script that polls the JSON endpoints (same Basic Auth the browser already
 * sent for this page covers the fetches too). No build step, no dependencies.
 */
function renderPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vault BotFather — Admin</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0b0e14;
    --panel: #11151d;
    --panel-2: #161b26;
    --border: #232a38;
    --text: #e6e9ef;
    --muted: #8b93a7;
    --accent: #6ee7b7;
    --warn: #f5b971;
    --danger: #f87171;
    --info: #7dd3fc;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font: 15px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif;
  }
  header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 20px 28px; border-bottom: 1px solid var(--border);
  }
  header h1 { font-size: 17px; font-weight: 600; margin: 0; letter-spacing: 0.2px; }
  header h1 span { color: var(--muted); font-weight: 400; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); margin-right: 8px; }
  main { padding: 24px 28px 48px; max-width: 1080px; margin: 0 auto; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; margin-bottom: 28px; }
  .card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    padding: 18px 20px;
  }
  .card .label { color: var(--muted); font-size: 12.5px; text-transform: uppercase; letter-spacing: 0.06em; }
  .card .value { font-size: 28px; font-weight: 650; margin-top: 6px; }
  .card .sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
  .card.warn .value { color: var(--warn); }
  .card.ok .value { color: var(--accent); }
  section { margin-bottom: 28px; }
  section h2 {
    font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted);
    margin: 0 0 10px; font-weight: 600;
  }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 10px 16px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 500; font-size: 12.5px; text-transform: uppercase; }
  tr:last-child td { border-bottom: none; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .badge.on { background: rgba(110,231,183,0.15); color: var(--accent); }
  .badge.off { background: rgba(139,147,167,0.15); color: var(--muted); }
  #logs {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px; max-height: 420px; overflow-y: auto; padding: 14px 16px;
  }
  .log-line { white-space: pre-wrap; word-break: break-word; padding: 2px 0; }
  .lvl-error { color: var(--danger); } .lvl-warn { color: var(--warn); }
  .lvl-info { color: var(--text); } .lvl-debug { color: var(--muted); }
  .log-time { color: var(--muted); margin-right: 8px; }
  .empty { color: var(--muted); padding: 18px 20px; font-size: 13.5px; }
  footer { color: var(--muted); font-size: 12.5px; text-align: center; padding: 20px; }
  .form-panel { padding: 18px 20px; }
  .field-row { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 12px; }
  .field-row > label { flex: 1 1 220px; }
  label.field-block { display: block; margin-bottom: 12px; }
  label { font-size: 12.5px; color: var(--muted); display: block; margin-bottom: 4px; }
  input[type="text"], textarea, select {
    width: 100%; background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px;
    padding: 9px 11px; color: var(--text); font: inherit; font-size: 14px;
  }
  textarea { resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .sub-h { font-size: 13px; font-weight: 600; margin: 18px 0 10px; color: var(--text); }
  .btn { border: 1px solid var(--border); border-radius: 8px; padding: 9px 16px; font: inherit; font-size: 14px; cursor: pointer; }
  .btn-secondary { background: var(--panel-2); color: var(--text); }
  .btn-primary { background: var(--accent); color: #0b0e14; font-weight: 600; border: none; }
  .form-msg { font-size: 13.5px; margin-bottom: 12px; min-height: 1.2em; }
  .form-msg-ok { color: var(--accent); }
  .form-msg-err { color: var(--danger); }
  #env-table input[type="text"] { padding: 6px 8px; font-size: 13px; }
  #env-table td { vertical-align: middle; }
</style>
</head>
<body>
  <header>
    <h1><span class="dot"></span>Vault BotFather <span>— Admin</span></h1>
    <div class="sub" style="color:var(--muted);font-size:13px" id="updated">loading…</div>
  </header>
  <main>
    <section>
      <h2>Overview</h2>
      <div class="grid" id="stats"></div>
    </section>
    <section>
      <h2>Registered bots</h2>
      <div class="panel"><table id="bots-table"><thead>
        <tr><th>Name</th><th>Description</th><th>Status</th></tr>
      </thead><tbody></tbody></table></div>
    </section>
    <section>
      <h2>Add a bot</h2>
      <div class="panel form-panel">
        <div id="add-bot-msg" class="form-msg"></div>
        <div class="field-row">
          <label>Name<input type="text" id="f-name" placeholder="e.g. Ads Poster Bot"></label>
          <label>Repository URL<input type="text" id="f-url" placeholder="https://github.com/owner/repo"></label>
        </div>
        <label class="field-block">Description (customers see this)<textarea id="f-desc" rows="2" placeholder="What this bot does"></textarea></label>
        <label class="field-block">Database<select id="f-db">
          <option value="none">None</option>
          <option value="platform_provided">Platform provided</option>
          <option value="customer_external">Customer's own (external)</option>
        </select></label>

        <div class="sub-h">Environment variables</div>
        <label class="field-block">Paste variable names, one per line<textarea id="f-env-bulk" rows="4" placeholder="BOT_TOKEN
API_HASH
ADMIN_IDS"></textarea></label>
        <button type="button" class="btn btn-secondary" id="f-env-load">Load into table</button>

        <div class="panel" style="margin-top:14px;">
          <table id="env-table"><thead>
            <tr><th>Key</th><th>Label</th><th>Required</th><th>Secret</th><th>Video link (optional)</th></tr>
          </thead><tbody><tr><td colspan="5" class="empty">No variables loaded yet.</td></tr></tbody></table>
        </div>

        <button type="button" class="btn btn-primary" id="f-submit" style="margin-top:16px;">Add bot</button>
      </div>
    </section>
    <section>
      <h2>Recent logs</h2>
      <div class="panel" id="logs"></div>
    </section>
  </main>
  <footer>Reads live in-memory state from this bot process · 127.0.0.1 only · auto-refreshes every 5s</footer>
<script>
(function () {
  const statCards = [
    ['pendingOrders', 'Pending orders', s => s.pendingOrders > 0 ? 'warn' : 'ok'],
    ['openTickets', 'Open tickets', s => s.openTickets > 0 ? 'warn' : 'ok'],
    ['activeLicences', 'Active licences', () => ''],
    ['expiringSoon', 'Expiring \\u2264 7 days', s => s.expiringSoon > 0 ? 'warn' : 'ok'],
    ['registeredBots', 'Bots registered', () => ''],
    ['visibleBots', 'Bots visible to customers', () => ''],
  ];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function getJSON(path) {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) throw new Error('request failed: ' + res.status);
    return res.json();
  }

  async function refreshStats() {
    const s = await getJSON('/api/stats');
    document.getElementById('stats').innerHTML = statCards.map(([key, label, tone]) =>
      '<div class="card ' + tone(s) + '"><div class="label">' + label + '</div>' +
      '<div class="value">' + s[key] + '</div></div>'
    ).join('');
    document.getElementById('updated').textContent = 'updated ' + new Date().toLocaleTimeString();
  }

  async function refreshBots() {
    const { bots } = await getJSON('/api/bots');
    const body = document.querySelector('#bots-table tbody');
    if (!bots.length) {
      body.innerHTML = '<tr><td colspan="3" class="empty">No bots registered yet.</td></tr>';
      return;
    }
    body.innerHTML = bots.map(b =>
      '<tr><td>' + esc(b.name) + '</td><td>' + esc(b.description || '') + '</td>' +
      '<td><span class="badge ' + (b.enabled ? 'on' : 'off') + '">' + (b.enabled ? 'Visible' : 'Hidden') + '</span></td></tr>'
    ).join('');
  }

  async function refreshLogs() {
    const { logs } = await getJSON('/api/logs?limit=200');
    const el = document.getElementById('logs');
    if (!logs.length) {
      el.innerHTML = '<div class="empty">No log records captured yet.</div>';
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.innerHTML = logs.map(r =>
      '<div class="log-line lvl-' + esc(r.level) + '"><span class="log-time">' +
      esc(new Date(r.time).toLocaleTimeString()) + '</span>[' + esc(r.level) + '] ' + esc(r.msg) + '</div>'
    ).join('');
    if (atBottom) el.scrollTop = el.scrollHeight;
  }

  // ---- Add a bot: bulk env-name entry -> editable table -> POST /api/repos ----
  let envRows = [];

  function renderEnvTable() {
    const body = document.querySelector('#env-table tbody');
    if (!envRows.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty">No variables loaded yet.</td></tr>';
      return;
    }
    body.innerHTML = envRows.map((f, i) =>
      '<tr>' +
        '<td>' + esc(f.key) + '</td>' +
        '<td><input type="text" data-i="' + i + '" data-field="label" value="' + esc(f.label) + '"></td>' +
        '<td><input type="checkbox" data-i="' + i + '" data-field="required"' + (f.required ? ' checked' : '') + '></td>' +
        '<td><input type="checkbox" data-i="' + i + '" data-field="secret"' + (f.secret ? ' checked' : '') + '></td>' +
        '<td><input type="text" data-i="' + i + '" data-field="helpVideoUrl" placeholder="https://..." value="' + esc(f.helpVideoUrl || '') + '"></td>' +
      '</tr>'
    ).join('');
    body.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const i = Number(inp.dataset.i);
        envRows[i][inp.dataset.field] = inp.type === 'checkbox' ? inp.checked : inp.value;
      });
    });
  }

  document.getElementById('f-env-load').addEventListener('click', () => {
    const lines = document.getElementById('f-env-bulk').value.split('\\n').map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    envRows = [];
    for (const line of lines) {
      const key = line.split('|')[0].trim().toUpperCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      envRows.push({ key, label: key, required: true, secret: true, helpVideoUrl: '' });
    }
    renderEnvTable();
  });

  document.getElementById('f-submit').addEventListener('click', async () => {
    const msgEl = document.getElementById('add-bot-msg');
    msgEl.className = 'form-msg';
    msgEl.textContent = '';
    const payload = {
      name: document.getElementById('f-name').value.trim(),
      description: document.getElementById('f-desc').value.trim(),
      repositoryUrl: document.getElementById('f-url').value.trim(),
      databaseType: document.getElementById('f-db').value,
      envFields: envRows.map((f) => ({
        key: f.key,
        label: f.label,
        required: !!f.required,
        secret: !!f.secret,
        helpVideoUrl: f.helpVideoUrl ? f.helpVideoUrl.trim() : undefined,
      })),
    };
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        msgEl.className = 'form-msg form-msg-err';
        msgEl.textContent = data.message || ('Could not save: ' + (data.error || res.status));
        return;
      }
      msgEl.className = 'form-msg form-msg-ok';
      msgEl.textContent = 'Saved "' + data.repo.name + '" — hidden from customers until you show it from Telegram.';
      document.getElementById('f-name').value = '';
      document.getElementById('f-desc').value = '';
      document.getElementById('f-url').value = '';
      document.getElementById('f-env-bulk').value = '';
      envRows = [];
      renderEnvTable();
      refreshBots().catch(() => {});
    } catch (e) {
      msgEl.className = 'form-msg form-msg-err';
      msgEl.textContent = 'Request failed: ' + e.message;
    }
  });

  renderEnvTable();

  function tick() {
    refreshStats().catch(() => {});
    refreshBots().catch(() => {});
    refreshLogs().catch(() => {});
  }
  tick();
  setInterval(tick, 5000);
})();
</script>
</body>
</html>`;
}

module.exports = { renderPage };
