# Vault BotFather: Project Report

Repository: https://github.com/escrrowtel-lang/vault-bot-father-

## Stage status

| Stage | Scope | Status |
|---|---|---|
| 1 | Architecture, repository layout, shared foundation | In progress (this commit) |
| 2 | Database schema, migrations, RLS | Not started. Needs Supabase credentials |
| 3 | Telegram bot foundation and owner authorization | Not started. Needs bot token and owner ID |
| 4 | Customer and owner panels (inline keyboards) | Not started |
| 5 | Template management | Not started |
| 6 | Hosting plans and six rental durations | Not started |
| 7 | Payment system | Not started. Needs a chosen provider and test keys |
| 8 | Docker deployment manager | Not started. Needs VPS access |
| 9 | Resource monitoring and live logs | Not started |
| 10 | Version management and rollback | Not started |
| 11 | License expiry and renewal automation | Not started |
| 12 | Support, security audit, production testing | Not started |

## Stage 1 results

- Monorepo with npm workspaces (`apps/*`, `packages/*`).
- `packages/shared`: config loader (reports missing keys by name only),
  JSON logger that redacts secret-named keys and inline credentials, and
  typed error codes.
- Tests: `npm test` runs 5 tests in `packages/shared/test`. All pass.

## Missing credentials

1. Supabase: project URL, service role key, direct Postgres connection string.
2. Telegram: customer bot token; owner and admin Telegram numeric IDs.
3. Payment provider (Razorpay, Cashfree or Stripe) and test-mode keys with webhook secret.
4. VPS: host, OS, vCPU, RAM, disk, SSH access. Confirm whether Docker quota
   enforcement works on the host filesystem (checked in Stage 8).
5. Domain for webhooks (optional until Stage 7).

## VPS action

None yet. Stage 8 will require Docker and an SSH user in the docker group.
