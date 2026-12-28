# Vault BotFather: staging operations (VPS)

Staging runs only the Vault BotFather bot on this VPS. It does not touch other projects, other PM2 apps, or existing databases.

## Locations
- App: `/opt/vault-botfather/app` (owned by `vaultdeploy`)
- Secrets: `/opt/vault-botfather/app/.env` (mode 600). Never paste it into chat or commit it.
- Logs: `/opt/vault-botfather/logs/bot-out.log` and `bot-error.log`
- PM2 app name: `vault-botfather-staging`
- Health port: `127.0.0.1:3710` (not public)

## Health check
```bash
curl -s http://127.0.0.1:3710/healthz; echo
```
Fields:
- `uptimeSeconds`: time since the bot started.
- `lastPollAgoSeconds`: time since the bot last connected to Telegram. A small value means the connection is healthy.
- `lastUpdateAgoSeconds`: time since the last message or button press. `null` means none since the last restart.
- `pollErrors`: count of failed Telegram connections since start. It rises during network trouble and the bot retries with backoff.

## Status and logs
```bash
pm2 ls | grep vault-botfather-staging
pm2 logs vault-botfather-staging --lines 100 --nostream
```
Stop tailing with Ctrl+C.

## Update (deploy new code)
```bash
sudo -u vaultdeploy bash -c 'cd /opt/vault-botfather/app && git pull --ff-only && npm install && npm test | grep -E "^# (pass|fail)"'
pm2 restart vault-botfather-staging
sleep 3 && curl -s http://127.0.0.1:3710/healthz; echo
```
Expected: `fail 0` and healthz `ok`.
If `npm test` fails, do not restart. Fix or roll back first.
`npm install` is required from this point on (the UPI payment watcher added a new
dependency, see docs/PAYMENTS.md) — `git pull && npm test` alone is no longer enough.

## Stop and start (only this app)
```bash
pm2 stop vault-botfather-staging
pm2 start /opt/vault-botfather/app/apps/bot/ecosystem.config.cjs
```

## Rollback to the previous version
```bash
sudo -u vaultdeploy bash -c 'cd /opt/vault-botfather/app && git log --oneline -5'
```
Pick the commit to return to (`<sha>`), then:
```bash
sudo -u vaultdeploy bash -c 'cd /opt/vault-botfather/app && git status --short && git reset --hard <sha> && npm test | grep -E "^# (pass|fail)"'
pm2 restart vault-botfather-staging
sleep 3 && curl -s http://127.0.0.1:3710/healthz; echo
```
`git status --short` should print nothing. `reset --hard` discards local changes on this VPS, so run it only when that output is empty.

## Do not run
- `pm2 kill`, `pm2 delete all`, `pm2 restart all`, `pm2 save`. These affect the existing apps (`setanbot`, `vault-panel`, `welcome-thaka`, `welcome-thaka-v2`, `queue-dm-retries`).
- Migrations against Supabase project `lsugersgnnwzcbgayxyc` without explicit owner approval.

## Known limits (staging)
- Orders, licences, prices, the bot registry and support tickets are in-memory. A restart clears them until the database layer is approved and wired.
- The owner's "Mark as paid" button always works as a manual override. UPI and Binance Pay
  can each additionally be auto-verified once configured — see docs/PAYMENTS.md. Any other
  payment method is still fully manual.
- Docker is still not installed on this VPS (`deploy/staging/install-docker.sh`, not yet
  run) — this is now the only thing blocking a real deployment from actually happening.
- The full rent → running-bot pipeline is built and wired (see docs/DEPLOYER.md): buying a
  bot variation, getting paid (any method), the customer filling in env values one by one,
  and building + running that bot's own Docker image. It's unit-tested with fakes only — the
  very first real purchase of a bot variation, once Docker is installed, is its first real run.
- Host capacity (CPU/RAM) is checked before every new deployment, but only once `HOST_TOTAL_CPU`
  and `HOST_TOTAL_RAM_MB` are set in `.env` to this VPS's real specs — set these once the new
  VPS is sized, or purchases will never be refused for lack of room.
- Per-deployment disk quotas are not enforceable on this VPS until project quotas are enabled.
