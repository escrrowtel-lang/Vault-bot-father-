# Stage 8: deployer — the rent → running-bot flow

This is the piece that turns a paid rental into an actual running bot, with no
manual server work per customer. It is now fully wired end to end (in-memory;
the same contract carries over once Postgres is wired).

## The flow, end to end

1. **Owner registers a bot** via the "Add a bot" form (Telegram wizard or admin
   panel) — name, description, GitHub repository URL, its env fields (each with
   an optional help-video link shown to the customer later), and one or more
   hosting **variations** (CPU/RAM/disk + its own price per duration). This is
   `apps/bot/src/repos.js`.
2. **Customer buys a variation.** Each bot variation has its own offer code
   `bot-<repoId>-<variationId>` (`apps/bot/src/offers.js`), which behaves like
   any other catalog plan — same buy/duration/price screens, same
   `commerce.createPurchase`/`markPaid`. The licence's `planCode` *is* the
   offer code, so which bot and which resource tier the customer bought is
   known the moment it's paid — no separate "pick a bot" step.
3. **Payment confirms** — by the owner's manual "Mark as paid" button, or
   automatically via UPI-email or Binance Pay (`docs/PAYMENTS.md`). All three
   paths converge on one function, `handlers.js`'s `onPaid()`.
4. **Customer fills in env values** (`apps/bot/src/envWizard.js`): one message
   per field, in the order the owner defined them, showing each field's help
   video link if the owner set one. A bot with no env fields skips straight to
   deploying. Values are held only in memory for the few seconds this takes —
   nothing is written to disk or to the (still in-memory) deployments record.
5. **Deploy step** (`apps/bot/src/deployRunner.js`, orchestrating
   `packages/deployer`):
   - `buildImage()` (new: `packages/deployer/src/build.js`) clones the bot's
     own GitHub repository into a fresh, isolated temp directory and runs
     `docker build` on its own Dockerfile — no shared "bot runtime" image;
     each bot builds and runs its own.
   - `allocatePort()` reserves a host port from the live deployments' own
     "ports in use" list (`apps/bot/src/deployments.js`) — not by asking the
     OS, so two deployments started at the same instant can't race for the
     same port.
   - `writeEnvFile()` writes the customer's values to a private 0600 temp
     file for exactly as long as `docker run` needs to read it, then
     `cleanup()` deletes it immediately.
   - `provision()` runs `docker run` with that variation's `--cpus`/`--memory`
     (hard caps, swap disabled so the cap is real), `--pids-limit`, a
     127.0.0.1-only port mapping, `--read-only` root filesystem, and
     `--restart unless-stopped`.
   - On success the deployment is marked `running` and the customer is told
     their bot is live. On any failure (bad repo, no Dockerfile, build error,
     Docker itself unavailable) the customer is told plainly and the owner is
     notified with the same error — nothing is silently left half-done.
6. **Expiry/renewal** (`packages/licensing` + `teardown()`): still not wired to
   a background job — see "What's still manual" below.

## What's enforced automatically today

- A plan/variation with no price, or not yet enabled, cannot be bought at all
  (`commerce.createPurchase` refuses it before any order exists).
- `buildResourceArgs()` turns a variation's `{cpu, ramMb, diskMb}` straight
  into Docker's own `--cpus`/`--memory`/`--pids-limit` flags — a plan without
  real numbers cannot be deployed.
- Every container is labelled `vault.botfather.deployment-id=<id>` —
  `listManaged()` reads that label back from Docker itself as the source of
  truth for reconciliation, not a cache that can drift.
- `teardown()` only ever touches the one named container
  (`vault-bot-<deploymentId>`) — it cannot reach PM2 apps, nginx, or Postgres,
  because it never shells out to anything but `docker rm -f <that name>`.
- Each deploy clones into, and always removes, its own fresh temp directory —
  one customer's repo build can't see or affect another's.
- **Host capacity is enforced before a deployment is ever created.** Set both
  `HOST_TOTAL_CPU` and `HOST_TOTAL_RAM_MB` (the VPS's real specs) in `.env`,
  alongside the existing `PLATFORM_RESERVE_CPU`/`PLATFORM_RESERVE_MEMORY_MB`.
  `apps/bot/src/deployments.js`'s `usage()` sums the CPU/RAM of every
  deployment currently `deploying` or `running`; `maybeStartDeployment` checks
  that against the host's real headroom (`packages/deployer`'s
  `assertCapacity`) *before* creating a deployment record or asking the
  customer for a single env value. If there's no room, the customer is told
  plainly (their payment stands; nothing is lost) and the owner is notified
  with the exact numbers, so they can upgrade the VPS or free up a
  deployment. Leaving both env vars blank keeps this off, same as before.

## What is still manual / not yet wired (be explicit with the owner about this)

- **Docker is not installed on the real VPS yet** — this whole pipeline is
  built and unit-tested (clone/build/port/env-file/provision are all tested
  with fakes, never a real Docker daemon or network, since this sandbox has
  neither), but it has never run against a real repository or a real Docker
  daemon. Run `deploy/staging/install-docker.sh`, then the very first real
  purchase of a bot variation is the real test.
- No reverse-proxy automation yet (nginx vhost per deployment) — only matters
  for a bot that exposes a web port; a plain Telegram long-poll bot needs none.
- `teardown()`/re-`provision()` on expiry or renewal is not wired to any
  background job — an expired licence does not stop its container yet.
- If `docker build` fails partway (bad Dockerfile, missing dependency, etc.),
  the customer sees the real error message and is told to contact the owner —
  there's no retry or auto-fix.
