# Web admin panel (`vault-botfather-admin`)

A small, read-only web dashboard for the owner: live stats, the bot
registry, and a scrolling log viewer — so you don't have to read raw
JSON log lines or type Telegram commands to see what the platform is
doing.

This is **not** the existing `vault-panel` app that already runs on
this VPS. That app is separate and untouched. This panel is a new,
optional feature that lives inside the `vault-botfather` bot process
itself (`apps/bot`), named `vault-botfather-admin` to keep the two
clearly apart.

## What it shows

- **Dashboard** — pending orders, open support tickets, active
  licences, licences expiring within 7 days, registered bots, and how
  many are currently visible to customers. Same numbers as the
  Telegram "Owner: dashboard" menu (both read from the same
  `dashboardStats()` function in `apps/bot/src/dashboard.js`, so they
  can never drift apart).
- **Bots** — the registered bot catalog (`repos.listOwner()`).
- **Logs** — the last 500 structured log lines (in-memory ring
  buffer), auto-refreshing every 5 seconds, with secrets already
  redacted by the logger before they ever reach the buffer.

The page polls `/api/stats`, `/api/bots`, and `/api/logs` every 5
seconds. No build step, no external JS/CSS — one self-contained HTML
page (`apps/bot/src/adminPage.js`) served by a small Node HTTP server
(`apps/bot/src/adminServer.js`).

## Enabling it

It is **off by default**. To turn it on, set in the bot's `.env`:

```
ADMIN_WEB_PASSWORD=choose-a-strong-password
ADMIN_WEB_PORT=3711   # optional, this is the default
```

Restart the bot (`pm2 restart vault-botfather-staging`) and it will
start listening — but **only on `127.0.0.1`**, never on a public
interface, regardless of the port you choose. If
`ADMIN_WEB_PASSWORD` is unset, the server never starts at all; the
bot logs `admin panel disabled (set ADMIN_WEB_PASSWORD to enable)`
and otherwise runs exactly as before.

## Reaching it

Because it only binds to localhost on the VPS, open it through an
SSH tunnel from your own machine:

```
ssh -L 3711:127.0.0.1:3711 youruser@your-vps-ip
```

Then visit `http://127.0.0.1:3711` in your own browser. The browser
will prompt for HTTP Basic Auth — any username, and the password you
set in `ADMIN_WEB_PASSWORD`.

## Security notes

- Every request (including the HTML page itself) requires HTTP
  Basic Auth; the password is never embedded in the page or sent to
  the browser in cleartext JS, and the check uses a constant-time
  comparison (`crypto.timingSafeEqual` over SHA-256 digests of the
  credentials) so differing password lengths or contents can't be
  timed.
- The server binds to `127.0.0.1` only — there is no setting that
  exposes it publicly. If you want it reachable without a tunnel,
  put a reverse proxy (e.g. nginx, already running on this VPS) in
  front of it on your own chosen vhost/path — that is a deliberate
  decision to make separately, not something this feature does for
  you.
- Logs read back through `/api/logs` have already passed through the
  shared logger's redaction (`packages/shared/src/logger.js`), the
  same redaction every other log line goes through.
- There is no write/control endpoint — this panel cannot restart
  bots, change prices, or touch PM2/nginx/Postgres. It only reads
  the bot process's own in-memory state.

## What's still manual

- No TLS termination here — use the SSH tunnel, or put it behind
  nginx with its own certificate if you want a direct HTTPS URL.
- No multi-user accounts — one shared password, one admin.
- The log ring buffer is in-memory only (last 500 lines); it resets
  on every bot restart and isn't a substitute for persistent log
  storage if you need history beyond that.
