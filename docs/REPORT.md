# Vault BotFather: Project Report

Repository: https://github.com/escrrowtel-lang/vault-bot-father-

## Stage status

| Stage | Scope | Status |
|---|---|---|
| 1 | Architecture, repository layout, shared foundation | Done (`b8bdd00`) |
| 2 | Database schema, migrations, RLS, licensing rules, secrets encryption | Done (this commit); 57 of 57 tests pass |
| 3 | Telegram bot foundation and owner authorization | Not started. Needs bot token and owner ID |
| 4 | Customer and owner panels (inline keyboards) | Not started |
| 5 | Template management | Not started |
| 6 | Hosting plans and six rental durations (Owner Panel editing) | Schema done; Owner Panel not started |
| 7 | Payment system | Not started. Needs a chosen provider and test keys |
| 8 | Docker deployment manager | Not started. Needs VPS access |
| 9 | Resource monitoring and live logs | Not started |
| 10 | Version management and rollback | Not started |
| 11 | License expiry and renewal automation | Rules done (`packages/licensing`); worker job not started |
| 12 | Support, security audit, production testing | Not started |

## Stage 2 results

What was built:
- Six migrations (`migrations/0001`–`0006`) covering 28 tables. Each is forward-only and checksummed.
- Row-level security on every table, with roles `vault_api` (customer-scoped) and `vault_worker`. Supabase REST roles get no access.
- Six rental durations (15 days, 1 month, 3 months, 6 months, 1 year, lifetime) for each of seven plans. All start unpriced and disabled. Prices are set from the Owner Panel (Stage 4/6).
- `packages/db`: migration runner that uses `psql` (no npm driver needed), history verification, advisory lock.
- `packages/licensing`: expiry for each duration (calendar months on the IST clock, month-end clamping), renewal rules (extend from existing expiry, or from renewal date if expired), promo and price resolution, and INR formatting.
- `packages/secrets`: AES-256-GCM encryption with the deployment and key name bound as associated data; masking that never reveals part of a secret.
- `docs/DATABASE.md`: schema, guarantees and access model.

Test results (run on a local PostgreSQL 16 test cluster, not on Supabase):
- `npm test` with `TEST_ADMIN_DATABASE_URL` set: **57 of 57 pass**.
  - 35 unit tests: licensing rules, secrets, migration sequencing, checksum tamper detection, URL and secret scrubbing.
  - 22 integration tests: migrations apply, idempotent re-run, RLS enabled on every table, 13 database-enforced constraints, and 8 RLS isolation checks (customer isolation, cross-customer writes, paid self-marking, identity change, blocking, staff-only tables, owner-only pricing, promo lookup).
- Without the variable: 35 pass; the integration suite is skipped.

Issues found and fixed during testing:
- The first migration run failed because psql could not open the file path. The runner now sends migration contents over stdin.
- Two RLS tests were not testing the policy: an `insert ... select` on a disabled plan silently inserted zero rows. The tests now use owner-read IDs.
- Two constraints were tautological (always true) and were removed before testing.

Not verified yet:
- Supabase itself. Testing used a local PostgreSQL 16. Migrations and RLS need one run against the real project once `DATABASE_URL` is available. Supabase may restrict `create role`; if so, the roles must be created by an administrator.
- Node database driver. npm registry access is blocked for this session, so the code does not use `pg` yet. Add it once registry access is allowed (see Missing credentials and access).

## Missing credentials and access

1. **npm registry access.** `registry.npmjs.org` returns HTTP 403 for this account, so `npm install` cannot run. Allowing package installs in Settings > Capabilities unblocks the `pg` driver, Telegram library (grammY) and the rest of the dependencies.
2. Supabase: project URL, service role key, and direct Postgres connection string (`DATABASE_URL`).
3. Admin connection (`postgres` owner) for applying migrations, and a password for `vault_api` and `vault_worker` login roles. Passwords go in the secrets store, never in the repository.
4. Telegram: customer bot token; owner and admin numeric Telegram IDs.
5. Payment provider (Razorpay, Cashfree or Stripe) and test-mode keys with webhook secret.
6. VPS: host, OS, vCPU, RAM, disk, SSH access. Docker disk-quota enforcement is checked in Stage 8.

## VPS deployment (staging)

Status: **not performed.** No VPS host, SSH user or key has been provided to this session, and this session cannot reach an arbitrary server (outbound traffic goes through an allow-listed proxy). Nothing was installed, changed or deployed on any server.

What is ready:
- `deploy/staging/vps-inspect.sh`: a read-only script. It reports OS, CPU, RAM, disk and quota support, listening ports, Docker, PostgreSQL client, Node and PM2, existing project directories and whether the deployment paths are free. It modifies nothing and prints no environment values. Syntax-checked and dry-run in this session.

What the staging deployment can do today:
- Run the test suite (57 tests, 35 without a database).
- Apply migrations to a **staging** database, only once a staging database URL is provided and you approve it. Migrations have not been run against any production Supabase project.

What cannot be done yet:
- Start an application process. Stage 3 (the Telegram bot and API) does not exist yet, so there is no server to run or to health-check. A `/healthz` endpoint and PM2 configuration will be added with Stage 3.
- Install Docker or create the deployment user until the inspection report is reviewed. Docker was not found on the sandbox, which is not the VPS, so no conclusion is drawn about the VPS.

Pending for the VPS deployment:
1. Run `vps-inspect.sh` on the VPS and send back the report (without any `.env` files).
2. VPS host, SSH user and an SSH key. Alternatively, run the deployment script yourself on the VPS.
3. A staging database URL, separate from production Supabase.
4. Approval for any migration run.

Update and stop procedure will be documented once a deployment script exists.

## VPS inspection (run by the owner, 2026-12-22)

Output of `deploy/staging/vps-inspect.sh`, copied without secrets. Nothing was changed on the VPS.

| Item | Finding |
|---|---|
| OS | Ubuntu 24.04.5 LTS, x86_64 |
| CPU | 4 vCPU (Xeon E5-2696 v4) |
| RAM | 3.8 GB total, about 2.1 GB available, no swap |
| Disk | ext4 root, 59 GB, 47 GB free. No project-quota mount |
| Docker | Not installed |
| PostgreSQL | Local server on 127.0.0.1:5432 (in use by existing services); client psql 16.16 present |
| Node / PM2 | Node v24.23.0 (system), PM2 7.1.4 running 5 existing apps |
| Target paths | /var/lib/vault-botfather, /opt/vault-botfather and user vaultdeploy are free |

Ports in use (do not reuse): 22 (sshd), 80 and 443 (nginx), 3000 and 5000 (node), 8000 (python3), 8787 and 8788 (python), 5432 (postgres, 127.0.0.1).

Existing PM2 apps (do not touch): queue-dm-retries, setanbot, vault-panel, welcome-thaka, welcome-thaka-v2.

Existing project folders (do not touch): /opt/premiumbot, /opt/vault-bot, /opt/vaultbot, /opt/vault-forward-bot, /opt/vault-store, /opt/welcome-thaka, /opt/welcome-thaka-v2, /var/www/vault-panel, /var/www/vault-store, /var/www/html, /var/www/certbot.

Consequences for the staging deployment:
- Per-deployment disk quotas cannot be enforced on this VPS yet. Enabling project quotas on ext4 means editing /etc/fstab and remounting, which affects the existing services. Not done without approval. Until then, customer storage limits must not be promised as enforced.
- Docker is needed only from Stage 8. Installing it changes iptables and the network bridge, which the existing services depend on. Not installed now.
- The staging app must bind to 127.0.0.1 on an unused port (proposed 3710), with no nginx changes until approved.
- Staging must use its own PM2 process name, its own folder and its own database. `pm2 save`, `pm2 kill` and `pm2 delete all` must not be run, because they change or stop existing processes.
- Staging database should be a separate Supabase staging project, not the existing local PostgreSQL server, which other services use.

Pending owner decisions:
1. Staging database: separate Supabase staging project (recommended), or a new database on the local server.
2. Approval to create the `vaultdeploy` user (no sudo, no docker group).
3. Read-only GitHub access for cloning the private repository (fine-grained token or deploy key).
4. Whether to add nginx proxying for staging later (needs a separate approval).

## Stage 3 (staging): Telegram bot foundation
- `apps/bot`: owner-only Telegram bot (`/start`, `/health`) using long polling, so no public webhook port is needed.
- Built on Node built-ins only (`fetch`, `node:http`); no new npm dependency.
- `/healthz` on `127.0.0.1:${API_PORT}` returns non-sensitive status JSON only.
- PM2 app name `vault-botfather-staging` (`apps/bot/ecosystem.config.cjs`); existing PM2 apps are not referenced.
- Tests: 43 pass locally (35 from Stages 1–2, 8 new bot tests). Telegram network calls are not exercised in tests.
- Pending: live verification on the VPS with the real bot token and owner ID; webhook mode is not used.

## Stage 4 (slice 1): button menus and plan browsing
- Customers get inline-button menus: Plans, My licences (empty), Support (placeholder).
- Plans and durations come from an in-memory catalog that mirrors migration 0006. Prices are unset until the Owner sets them.
- Owner sees an extra "Owner: prices" view. Owner status is decided only from the Telegram sender id.
- Not yet built: purchase flow, owner price editing, template and promo screens, licence data. These need the database, which is blocked on migration approval.
- Tests: 46 pass locally.

## Stage 4 (slice 2) and Stage 7 (manual): orders, owner confirmation, licences, renewals
- Customers tap Buy on a priced plan and duration. Creates an order (one open order per customer, plan and duration) and notifies the owner.
- Owner taps "Mark as paid" on the notification. Only the owner's Telegram id can confirm. Confirmation creates a licence with calendar-month expiry on IST (lifetime has no expiry) and notifies the customer.
- Renewals extend from the current expiry if still active, else from now. Lifetime licences cannot be renewed. Renewal of another customer's licence is refused.
- Customers see their licences with status and expiry, and can renew from there.
- No payment provider is connected (PAYMENT_PROVIDER=none). Payments are confirmed manually by the owner, never by unverified claims.
- Storage is in-memory until migrations are approved and applied. Restarting the bot clears orders and licences, so this is test-only until the Postgres adapter lands.
- Tests: 54 pass locally.

## Stage 5 (slice 1): template management (in-memory)
- Owner adds a template as "Name | https://github.com/owner/repo" (same URL rule as migration 0002).
- Review lifecycle: pending, then approved or rejected. Only approved templates can be published. Rejecting unpublishes.
- Not yet: database storage, template env fields, version and commit pinning (Stage 5 rest and Stage 10).
- Tests: 61 pass locally.
- Database and migrations: not run. Waiting for owner confirmation of whether Supabase project lsugersgnnwzcbgayxyc is staging or production.

## Stage 12 (slice 1): support tickets (in-memory)
- Customer taps Support, then "Write to owner", then types a message (max 2000 characters). The owner gets a notification with the ticket number.
- Owner replies with `/reply <ticket> <text>`, closes with `/close <ticket>`, and lists open tickets with `/tickets`. The customer receives replies in the bot chat.
- Not yet: ticket history in the database, attachments, and SLA reminders.
- Tests: 65 pass locally.

## Stage 11 (slice 1): expiry reminders and operations guide
- Owner `/expiring` lists licences that expire in the next 7 days.
- Customers get one reminder per licence per expiry date, checked every 6 hours (in-memory dedupe).
- Operations guide written: `docs/STAGING.md` (health check, update, stop/start, logs, rollback, do-not-run list).
- Tests: 67 pass locally.

## Stage 12 (final): security audit and production test checklist
- Audit written: `docs/SECURITY_AUDIT.md`. Two issues found and fixed (price callback validation, token-safe network errors). Covered by tests.
- Known gaps listed for production: in-memory data (needs database), owner audit log, root PM2 home, rate limiting.
- Production testing: requires a live Telegram run on staging. Checklist is in `docs/SECURITY_AUDIT.md`.
- Tests: 70 pass locally.

## Stage 7 (auto): automatic payment matching engine
- Each order gets a unique payable amount (price plus 1 to 98 paise) so an incoming transfer maps to one order.
- Auto-confirm only on exact amount, transfer received after order creation, transaction not used before, and no other open order with the same amount. Anything else stays for the owner.
- Duplicate credit is prevented by remembering used transaction ids.
- Not connected yet: no payment source. Needs the owner to choose the rail (bank/UPI alert email, or Binance) and approve its credentials. Until then `PAYMENT_PROVIDER=none` keeps manual confirmation only.
- Tests: 74 pass locally.

## Bot catalog (generic): owner-registered repositories
- Owner adds a bot as "Name | Description | https://github.com/owner/repo". It stays hidden until the owner shows it.
- Customers see only name and description under "Bots". The repository URL and env fields are owner-only and never reach customers.
- Env fields (name, label, required, secret) are stored per bot. Env names must match `^[A-Z][A-Z0-9_]{1,63}$`.
- Not yet: deployment of registered bots (Stage 8, needs Docker approval), and the customer env form.
- Tests: 78 pass locally.

## Bot catalog: step-by-step owner form
- Owner adds a bot one question at a time: name, long description (up to 2000 characters), repository URL, then each env variable (name, label, required, secret). Buttons for yes/no choices. Then Save or Cancel.
- Invalid answers are re-asked; earlier answers are kept.
- Tests: 81 pass locally.

## Per-bot variations, prices and licences
- Each bot has its own variations: name, CPU, RAM, disk, max users, and INR price per duration. Limits and prices of one bot never affect another.
- Customer: Bots, then the bot, then a variation, then a duration, then Buy. The order's licence is tied to that variation.
- Owner: open the bot, set prices per variation, or add a variation.
- Button colours: Telegram cannot colour bot buttons, so each action has a coloured emoji prefix.
- Not yet: auto-deploy of the bot per licence (Docker, Stage 8), a dedicated upgrade flow (currently buying another variation creates a new licence), and the customer env form.
- Tests: 86 pass locally.

## Button colours (Telegram Bot API 9.4+ `style`)
- Buttons use `style`: `success` (green) for buy/paid/approve/save, `primary` (blue) for browse/plan/bot/licence/support, `danger` (red) for cancel/reject/hide/close, and no style for neutral buttons.
- Clients that do not support `style` show a normal button.
- Tests: 87 pass locally.

## Stage 8 (slice 1): deployer module (code only, not run on the VPS)
- `packages/deployer` added: converts a catalog plan's `{cpu, ramMb, diskMb}` into
  `docker run` flags (`--cpus`, `--memory`, `--memory-swap` to disable swap so the
  cap is real, `--pids-limit`), allocates a host port from the deployments
  table's own used-port list (not by asking the OS), writes decrypted env
  values to a private 0600 temp file for `--env-file` and deletes it right
  after container creation, and runs `docker` via `execFile` (argv array, never
  a shell string). Every container is labelled
  `vault.botfather.deployment-id=<id>` so `listManaged()` can read state back
  from Docker itself. `teardown()` only ever touches the one named container.
- `docs/DEPLOYER.md` documents the full pay → provision → running-bot flow and
  what is still manual (the runtime image, capacity accounting, nginx
  automation).
- `deploy/staging/install-docker.sh` added: installs Docker CE + compose
  plugin from Docker's official apt repo (not `docker.io`), enables only the
  docker service, verifies with `hello-world` and a `--cpus=0.25 --memory=256m`
  resource-limit test, and never adds any user to the docker group. **Not yet
  run on the real VPS** — this session had no SSH access to it; an operator
  with VPS access needs to run it (see that file's header for the one-line
  command) before any deployment is attempted there.
- Tests: 20 new (`packages/deployer/test`), 107 pass locally in total. No
  existing test changed or removed.
- Not yet: the actual `vault-botfather/bot-runtime` image, capacity accounting
  wired to `listManaged()`, per-deployment nginx vhosts.

## Owner panel: dashboard, and a reachability fix
- Bug fix: `owner:repos` (the "Bots" management screen) existed and worked
  (`handlers.js` already routed it) but had **no button anywhere** — the owner
  could only reach it by typing the raw callback data. Added to the main menu.
- Added "Owner: dashboard" — one screen with pending orders, open support
  tickets, active licences (and how many expire within 7 days), and
  registered vs. customer-visible bot counts, each read live from the existing
  in-memory commerce/support/repos state (nothing new to keep in sync). Links
  straight into Prices, Templates and Bots; a Refresh button re-reads the
  same counts.
- Tests: 3 new (`apps/bot/test/bot.test.js`), 110 pass locally in total. No
  existing test changed or removed.
- Not yet: live deployer/container status on this screen (needs Stage 8's
  runtime image and a real Docker host wired to the bot process first).

## Cleanup: removed the dead `templates` prototype (owner's call)
- `apps/bot/src/templates.js` (Stage 5's in-memory "add Name|URL, review,
  publish" flow) was never wired to anything else: not `repos.js`, `offers.js`,
  `catalog.js`, `commerce.js`, `wizard.js`, or `packages/licensing`. The actual
  thing customers buy and get (a bot + its pricing variations) has been
  `repos.js`/`offers.js` the whole time; `templates.js` was a superseded,
  disconnected prototype still taking up a menu button, 2 handler cases
  (`tpl*`), a wizard-pending flag, and 4 tests.
- `packages/db` migrations `0002`-`0005` (the real `templates` /
  `template_versions` / `template_env_fields` tables) are **unchanged** — they
  describe the planned durable schema, not this in-memory file, and the
  owner asked to keep them. When the database layer (Stage 2) is actually
  wired, the bot registry (`repos.js`'s shape: name, description, URL, env
  fields, priced variations) is what should be mapped onto that schema, not
  a second parallel code path.
- Removed: `apps/bot/src/templates.js`; `owner:templates`/`tpl`/`tplrev`/
  `tplpub` handling in `handlers.js`; `ownerTemplatesMenu`/`templateDetailMenu`/
  `askTemplateMenu` and the `owner:templates` button in `menus.js`; the
  `createTemplates()` wiring in `index.js`; 4 tests in `bot.test.js` that only
  tested this dead path.
- Tests: 119 pass locally (123 − 4 removed, 0 new needed — nothing else
  referenced this code). No other file's behaviour changed.

## New: `vault-botfather-admin` web panel (read-only dashboard + logs)
- Owner asked for a small web version of the admin panel so logs and stats
  are easier to read than raw JSON lines / Telegram menus. Built as a
  password-protected, `127.0.0.1`-only HTTP server that runs **inside the
  same bot process**, so it shares live state with the Telegram bot instead
  of needing its own database or IPC.
- Off by default: only starts if `ADMIN_WEB_PASSWORD` is set in `.env`
  (`ADMIN_WEB_PORT`, default `3711`, is the only other setting). See
  `docs/ADMIN_WEB.md` for enabling it and reaching it over an SSH tunnel.
- `apps/bot/src/dashboard.js` — extracted `dashboardStats()` out of
  `handlers.js` into its own pure function so the Telegram "Owner: dashboard"
  screen and the new web `/api/stats` endpoint share one implementation
  (avoids repeating the exact kind of duplication just cleaned up above).
- `apps/bot/src/adminServer.js` — HTTP server, Basic Auth on every route
  (`crypto.timingSafeEqual` over SHA-256 digests, so password length/content
  can't be timed), routes: `/` (dashboard page), `/api/stats`, `/api/bots`,
  `/api/logs?limit=N`.
- `apps/bot/src/adminPage.js` — one self-contained dark-themed HTML page
  (stats cards, bots table, live log viewer), auto-refreshing every 5s, no
  build step or external assets.
- `packages/shared/src/logger.js` — added an optional in-memory ring buffer
  (`ringSize`, `.recent(limit)`) so already-redacted recent log lines can be
  read back; `index.js` turns this on with `ringSize: 500` for the bot's
  logger.
- Explicitly **not** the pre-existing `vault-panel` VPS app — different name,
  different process, nothing shared.
- Tests: 14 new (`packages/shared/test/redaction.test.js` +3 ring-buffer
  tests, `apps/bot/test/dashboard.test.js` 2, `apps/bot/test/adminServer.test.js`
  9). 133 pass locally in total, 0 removed, 0 existing test changed.
- Not yet: TLS/reverse-proxy in front of it (SSH tunnel for now), multi-user
  accounts, persistent log storage beyond the last 500 in-memory lines.

## Admin panel: "Add a bot" form, bulk env entry, per-variable video link
- Owner asked to add a bot from the web admin panel instead of the Telegram
  wizard's one-variable-at-a-time flow, pasting all env variable names at
  once, and to attach a help video link per variable for customers later.
- `apps/bot/src/repos.js` — `envFields` now accepts an optional
  `helpVideoUrl` per field (validated as a full `http(s)://` URL, defaults to
  `null`). Same `repos.add()` used by both the Telegram wizard and the new
  endpoint, so there's one validation path, not two.
- `apps/bot/src/adminServer.js` — new `POST /api/repos` (Basic-Auth
  protected like every other route, body capped at 64KB, bad JSON/validation
  errors return 400 with the same error codes `RepoError` already uses, not
  a 500).
- `apps/bot/src/adminPage.js` — "Add a bot" section: name/description/URL/
  database type fields, a bulk textarea for env variable names ("Load into
  table" parses one-per-line, dedupes, uppercases), then an editable table
  (label, required, secret, video link) per variable before submit.
- `apps/bot/src/menus.js` — the Telegram "Bots" detail screen now shows
  `[video]` next to an env field that has a help link set, so the two
  surfaces (Telegram + web) stay legible about the same data.
- The new bot is created **hidden**, same as the Telegram wizard — pricing/
  variations and "show to customers" still happen in Telegram; this form
  doesn't duplicate that yet.
- The video link is stored now but **not yet shown to the customer** —
  there is no customer-facing env-collection flow built at all yet (see
  `docs/DEPLOYER.md`'s "what's still manual"); when that's built it reads
  this same field.
- Tests: 7 new (`apps/bot/test/repos.test.js` 3, `apps/bot/test/
  adminServer.test.js` +4). 140 pass locally in total, 0 removed; one
  existing test (`bot.test.js`) updated for the new `helpVideoUrl: null`
  field in `envFields`'s shape.

## Automatic payment verification: UPI email + Binance Pay
- Owner pointed out that "Mark as paid" was a fully manual, unverified owner
  click and that nothing deployed a bot afterwards either — confirmed both by
  reading `commerce.js`/`handlers.js` directly (no automated check existed;
  `packages/deployer`'s `provision()` was never called from any bot code).
  Then asked to port the UPI-email and Binance-API payment verification from
  a reference project they uploaded (a separate Python/aiogram bot).
- New package `packages/payments/` — dependency-free verification logic
  (`core.js`: parses a UPI app's "payment received" email, checks sender
  keyword + DKIM pass, signs/verifies Binance Pay history rows field by
  field) plus two thin I/O wrappers: `binancePay.js` (signed `fetch` against
  Binance's read-only Pay history API) and `upiMailWatcher.js` (an IMAP
  poller/matcher with an injectable `fetchMails`, so the pure matching logic
  is fully unit-tested without a real mailbox or network). The real IMAP
  implementation (`imapflow` + `mailparser`) is `require()`d lazily inside
  the one function that needs it, so these two new npm dependencies are
  never touched by a test — only by a real, configured watcher.
- `apps/bot/src/paymentWatchers.js` wires that package into `commerce.js`:
  the UPI watcher settles the one open order whose exact payable amount
  matches an incoming email, automatically, no owner click; Binance works by
  the customer sending only a transaction ID, which is looked up in the
  shop's own signed Pay history and checked (order type, currency, exact
  USDT amount, that it was paid to the shop's own Binance Pay ID, that it
  isn't older than the order) before settling — nothing from the customer's
  own claim is trusted either way.
- `apps/bot/src/menus.js`'s order screen now actually shows where to pay
  (UPI ID and/or Binance Pay ID + USDT amount) — it didn't show any payment
  destination at all before. A new "I paid via Binance" button starts a
  short text-submission flow in `handlers.js` (mirrors the existing
  `pendingSupport` pattern), with a plain-language reason shown back to the
  customer on a mismatch so they can retry. Owner's "Mark as paid" button is
  unchanged and still works as a manual override either way.
- `packages/shared/src/config.js` / `.env.example` — new `payments.*` env
  vars: `UPI_ID`, `UPI_MAIL_HOST`/`UPI_MAIL_USER`/`UPI_MAIL_APP_PASSWORD`/
  `UPI_MAIL_SENDER`, `BINANCE_PAY_ID`/`BINANCE_API_KEY`/`BINANCE_API_SECRET`/
  `BINANCE_API_BASE_URL`, and `INR_PER_USDT` (plans are priced in INR,
  Binance Pay settles in USDT; the owner sets and updates this rate
  themselves — there's no automatic feed). Either method is off until its
  own vars are fully set.
- `apps/bot/src/index.js` starts the UPI watcher only when configured, stops
  it on shutdown, and logs which of the two methods are on at boot. New
  owner command `/testupi` runs the real IMAP login right now and reports
  exactly why it failed, without ever printing the app password.
- Deliberately **not** ported: Binance withdrawals (the shop's own outgoing
  transfers) and Binance Pay webhook signature verification — out of scope,
  not forgotten; the user asked specifically for the email- and API-based
  verification paths.
- `docs/PAYMENTS.md` (new) explains setup for both methods and what's
  automated vs. still manual. `docs/STAGING.md`'s "Update" section now
  includes `npm install` (first new npm dependency this project has had)
  and its "Known limits" section is corrected to reflect this.
- Tests: 47 new (`packages/payments/test/core.test.js` 12,
  `binancePay.test.js` 6, `upiMailWatcher.test.js` 9, `apps/bot/test/
  paymentWatchers.test.js` 12, `apps/bot/test/binanceFlow.test.js` 8).
  187 pass locally in total, 0 removed. A real bug was caught and fixed
  while writing these tests:
  `binancePay.js`'s `fetchPayTransactions` never checked the HTTP response
  status at all before this, so a non-200 error from Binance (e.g. a 5xx or
  a block page) would have been silently treated as success.

## Wire real deployment: bot-licence payment -> env values -> running container
- Owner asked for immediate deployment after payment, confirmed the per-bot
  CPU/RAM/price ("variation") model over a single generic plan for every bot,
  and gave a second GitHub repo (a bot template with its own Dockerfile) to
  test the pipeline with before adding more.
- Found while wiring this that the per-bot "variation" purchase path
  (`apps/bot/src/offers.js`, offer codes `bot-<repoId>-<variationId>`) was
  already built and already correctly wired into `index.js` — confirmed
  end-to-end with a manual run (purchase, markPaid, licence) before writing
  any new code, so no time was spent re-building something that already
  worked. The real gap was everything *after* payment.
- New `packages/deployer/src/build.js` — clones a bot's own GitHub repo into
  a fresh, isolated temp directory (always removed after, success or
  failure) and runs `docker build` on its own Dockerfile. No shared "runtime"
  image; each bot builds and runs its own, as the owner specified.
- New `apps/bot/src/envWizard.js` — one-field-at-a-time customer value
  collection (mirrors the owner's existing field-*definition* wizard, but
  this one collects actual *values*), showing each field's help-video link,
  refusing a blank required field, allowing "skip" for optional ones.
- New `apps/bot/src/deployments.js` — in-memory per-purchase deployment
  record (status, assigned port, container name, error).
- New `apps/bot/src/deployRunner.js` — orchestrates build -> port allocation
  -> env file write -> `docker run` -> env file cleanup (cleanup always runs,
  even on failure), fully injectable so it's tested without a real Docker
  daemon or network (neither is available in this environment).
- `apps/bot/src/handlers.js` — a single `onPaid()` now runs for every way an
  order can be marked paid (owner's button, UPI auto-match, Binance
  submission): sends the payment-confirmed message, then — only for a
  bot-variation purchase, never a plain hosting-plan one — starts the env
  wizard (or deploys immediately if the bot defines no env fields at all).
  On success the customer is told their bot is live; on failure, both the
  customer and the owner get the real error message.
- `docs/DEPLOYER.md` rewritten to describe what's actually built (it
  previously described a different, unbuilt design — Postgres-backed
  deployments, `packages/secrets` encryption at rest, a shared runtime
  image); `docs/STAGING.md`'s known limits updated to match.
- Tests: 26 new (`packages/deployer/test/build.test.js` 5,
  `apps/bot/test/deployments.test.js` 7, `envWizard.test.js` 6,
  `deployRunner.test.js` 3, `deployFlow.test.js` 5 end-to-end through
  `handlers.js` covering: no-env-field bots deploying immediately, a
  multi-field bot asking each field in the right order with its video link,
  a required field being refused, a failed build notifying both customer and
  owner with the real error, and a plain catalog-plan purchase never
  triggering any of this). 213 pass locally in total, 0 removed.
- Not done yet, said plainly: Docker is still not installed on the VPS, so
  none of this has run against a real repository or a real Docker daemon —
  the first real purchase of a bot variation after Docker is installed is
  the actual first test. Also still open: capacity accounting across
  concurrent deployments, and tearing a container down on licence expiry —
  both called out in docs/DEPLOYER.md.

## Wire host-capacity enforcement before a deployment ever starts

While the owner's new VPS was being arranged, did the next item already
flagged as outstanding in docs/DEPLOYER.md: host capacity accounting was a
pure function (`packages/deployer/src/limits.js`'s `assertCapacity`) that
nothing ever called with real numbers.

- `apps/bot/src/deployments.js` gained `usage()`, summing the CPU/RAM of
  every deployment currently `deploying` or `running` (a deployment still
  waiting on the customer to type env values hasn't committed anything yet).
  `finishDeployment` now sets a deployment's status to `deploying` the moment
  the real build starts, so concurrent deployments are counted correctly.
- `packages/shared/src/config.js` gained `platform.totalCpu`/`totalRamMb`,
  read from new `HOST_TOTAL_CPU`/`HOST_TOTAL_RAM_MB` env vars. Both default
  to `null` (off) — matches how every other optional rail in this file
  behaves (UPI, Binance, etc.) — so nothing changes until the owner sets
  both to the new VPS's real specs.
- `handlers.js`'s `maybeStartDeployment` now calls `assertCapacity` *before*
  creating a deployment record or asking the customer for a single env
  value — a decline costs the customer nothing and wastes no time. On
  decline: the customer is told their payment stands but there's no server
  room right now; the owner gets the exact plan/order/customer and the
  real shortfall so they can act.
- `.env.example` documents the two new vars; `docs/DEPLOYER.md` and
  `docs/STAGING.md` updated to match (capacity accounting moved from "not
  yet wired" to "enforced automatically today").
- Also fixed a stray test-count typo in the previous entry above ("41 new"
  should have read 26 — the itemized list always summed to 26; the figure
  next to it was wrong).
- Tests: 3 new (`deployments.test.js` +1 for `usage()`, `deployFlow.test.js`
  +2: a purchase declined for lack of host capacity with no deployment
  record created and both customer and owner notified; a purchase that
  deploys normally once capacity is configured and there's enough
  headroom). 216 pass locally in total, 0 removed, 0 failing.
- Still not wired, unchanged from before: reverse-proxy automation;
  teardown/re-provision on licence expiry or renewal; per-deployment disk
  quotas (needs VPS project quotas enabled first). Docker is still not
  installed on any VPS — the owner is bringing up a new one and will test
  this evening; nothing in this entry has run against a real Docker daemon.
