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

## VPS action

None yet. Stage 8 needs Docker and a non-root deploy user on the VPS; preparation commands are given in the session reply and will be recorded here when Stage 8 starts.
