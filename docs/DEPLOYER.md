# Stage 8: deployer — the rent → running-bot flow

This is the piece that turns a paid rental into an actual running bot, with no
manual server work per customer. `packages/deployer` is the orchestration layer;
it does not decide *whether* to deploy (that is licensing + payments), only *how*.

## The flow, end to end

1. **Customer pays** for a plan + duration (`packages/licensing`, Stage 7's
   payment matching). A `deployments` row is created: `customer_id`, `plan_code`,
   `template_id`, `status='pending'`.
2. **Owner/customer fills the env form** in Telegram (`apps/bot/src/wizard.js` —
   already built, per-template env field schema). Each value is encrypted with
   `packages/secrets` (`encryptValue(value, masterKey, deploymentId:envKey)`) and
   only the ciphertext is stored. Plaintext never touches the database or logs.
3. **Deploy step** (new, this package):
   - Look up the plan's `{ cpu, ramMb, diskMb }` from the catalog
     (`apps/bot/src/catalog.js`).
   - `allocatePort()` reserves a host port from the deployments table's own
     "ports in use" list — not by asking the OS, so two deployments started at
     the same instant can't race for the same port.
   - Decrypt only this deployment's env values in memory, `writeEnvFile()` them
     to a private 0600 temp file.
   - `provision()` runs `docker run` with that plan's `--cpus`/`--memory`
     (hard caps, swap disabled so the cap is real), `--pids-limit`, a
     127.0.0.1-only port mapping, `--read-only` root filesystem, and
     `--restart unless-stopped`.
   - `envFile.cleanup()` deletes the temp file immediately — the secret existed
     on disk only for the few milliseconds `docker run` needed to read it.
   - Mark the deployment row `status='running'`, store the container name and
     host port (not secrets) for later lookups.
4. **Customer gets access** — the bot token they handed over is now live inside
   their own isolated container; a reverse-proxy entry (nginx, outside this
   package's scope — see `deploy/staging/`) maps their subdomain/path to
   `127.0.0.1:<hostPort>` if the template exposes a web port, or the container
   just runs the Telegram long-poll loop with no inbound port at all.
5. **Expiry/renewal** (`packages/licensing`): a background job (Stage 9/11)
   calls `teardown()` when a rental lapses, and `provision()` again on renewal
   if the container was already removed to free capacity.

## What's enforced automatically today

- A plan with any un-priced field (`enterprise`) is refused at
  `buildResourceArgs()` — it cannot be deployed until it has real limits.
- Every container is labelled `vault.botfather.deployment-id=<id>` —
  `listManaged()` reads that label back from Docker itself as the source of
  truth for reconciliation, not a cache that can drift.
- `teardown()` only ever touches the one named container
  (`vault-bot-<deploymentId>`) — it cannot reach PM2 apps, nginx, or Postgres,
  because it never shells out to anything but `docker rm -f <that name>`.

## What is still manual / not yet wired (be explicit with the owner about this)

- The actual bot runtime image (`vault-botfather/bot-runtime:*`) does not exist
  yet — `provision()` takes an `image` argument but nothing builds one here.
- Host capacity accounting (`assertCapacity`) takes `usedCpu`/`usedRamMb` as
  input; nothing yet sums them from `listManaged()` + the catalog. Wire this
  before accepting concurrent signups past a handful of customers.
- No reverse-proxy automation yet (nginx vhost per deployment) — out of scope
  for this package; needs its own stage and must not touch the existing
  nginx config paths used by the other VPS apps.
- Docker itself is not installed on the real VPS from this session — see
  `deploy/staging/install-docker.sh` and run it yourself (or give this session
  real SSH access) so `docker version` actually succeeds there.
