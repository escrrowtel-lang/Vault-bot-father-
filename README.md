# Vault BotFather

A Telegram-operated bot rental and hosting platform. Customers and administrators
manage everything through inline-keyboard Telegram interfaces. There are no
separate websites in this phase; the backend API is structured so a web dashboard
can be added later without rewriting business logic.

## Layout

```
apps/
  api/            Backend REST API (business logic, auth, RBAC, rate limits)
  telegram-bot/   grammY bot. Talks to the API; holds no business logic
  worker/         Background jobs: deployments, health checks, expiry, metrics
packages/
  shared/         Config loader, structured logger with redaction, error types
  db/             SQL migrations and typed data access (Stage 2)
  deployer/       Docker orchestration with resource limits (Stage 8)
  payments/       Provider-independent payment interface (Stage 7)
  secrets/        AES-256-GCM encryption for environment values (Stage 2)
  templates/      Template schema and review rules (Stage 5)
  monitoring/     Host and container metrics collection (Stage 9)
  licensing/      Rental, expiry and renewal rules (Stage 11)
deploy/           PM2 ecosystem, VPS setup, Docker hardening (later stages)
migrations/       Numbered SQL migrations (Stage 2)
docs/             Architecture, security model, runbooks, final report
tests/            Cross-package integration tests
```

## Requirements

- Node.js 20.11 or newer
- A Supabase PostgreSQL project (Stage 2)
- A Telegram bot token and owner Telegram ID (Stage 3)
- A VPS with Docker (Stage 8)

## Configuration

Copy `.env.example` to `.env`. Never commit `.env`. Placeholder values
(`REPLACE_ME`) are rejected for any group a process requires, and error messages
name the missing keys without printing their values.

## Status

See `docs/REPORT.md` for the stage-by-stage status, test results and missing
credentials.
