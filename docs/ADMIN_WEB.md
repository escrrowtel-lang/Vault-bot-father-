# Web admin panel (`vault-botfather-admin`)

A small web dashboard for the owner: live stats, the bot registry, a
scrolling log viewer, and a form to add a new bot — so you don't have
to read raw JSON log lines or step through the Telegram wizard
one-field-at-a-time to see or manage what the platform is doing.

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
- **Add a bot** — the one write action this panel has. Fill in name,
  description, repository URL and database type, then paste all the
  environment variable names at once (one per line) instead of the
  Telegram wizard's one-at-a-time flow. "Load into table" turns that
  list into an editable row per variable — label, required, secret,
  and an optional **video link** you can set per variable (e.g. "how
  to get your Binance API key"). "Add bot" saves it the same way the
  Telegram wizard does: the bot is created **hidden**, and you still
  turn it on for customers from Telegram ("Owner: bots" → "Show to
  customers") — this form does not add pricing/variations yet, so
  finish that step in Telegram too.
  - The video link is stored on the bot's record now. Showing it to
    the *customer* while they fill in their own env values during
    deployment isn't built yet — that customer-facing step doesn't
    exist as a flow at all today (see `docs/DEPLOYER.md`). Once it is
    built, it can read this same field.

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
- The only write action is "Add a bot" (`POST /api/repos`, same
  validation as the Telegram wizard, also Basic-Auth protected, body
  capped at 64KB). It cannot restart bots, change prices, enable a
  bot for customers, or touch PM2/nginx/Postgres — everything else
  this panel does is read-only against the bot process's own
  in-memory state.

## What's still manual

- No TLS termination here — use the SSH tunnel, or put it behind
  nginx with its own certificate if you want a direct HTTPS URL.
- No multi-user accounts — one shared password, one admin.
- The log ring buffer is in-memory only (last 500 lines); it resets
  on every bot restart and isn't a substitute for persistent log
  storage if you need history beyond that.
