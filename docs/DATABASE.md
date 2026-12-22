# Database: schema, migrations and access model

## Migrations

| File | Contents |
|---|---|
| `0001_identity.sql` | customers, admins (single owner), platform settings, append-only audit log, identity helper functions |
| `0002_catalog.sql` | templates, env field definitions, versions (immutable once published), reviews, hosting plans, six rental durations, promo codes |
| `0003_commerce.sql` | purchases, capacity holds, payments, webhook de-duplication, refunds, promo redemptions, referrals, licences, renewals |
| `0004_deployments_support.sql` | deployments, job queue, encrypted env values, resource metrics, support tickets, broadcasts |
| `0005_rls.sql` | roles `vault_api` and `vault_worker`, row-level security on every table, policies, grants |
| `0006_seed_plans.sql` | Starter to Premium plans and Enterprise (custom); 42 duration rows, unpriced and disabled |

Rules:
- Forward-only. An applied file is checksummed; editing it makes the runner refuse to continue.
- Each migration runs in its own transaction, together with its history row.
- A run takes a session advisory lock so two migrators cannot run at once.
- Sequence gaps and duplicate numbers are rejected.

Commands: `DATABASE_URL=... npm run migrate` and `npm run migrate:status`.

## Money and time

- All amounts are integer paise (1 INR = 100 paise). No floating-point money.
- Prices are never seeded. Each duration is disabled until the owner sets a price.
- Durations: `15d`, `1m`, `3m`, `6m`, `1y`, `lifetime`. Lifetime rows have `expires_at IS NULL`, enforced by a check constraint.
- Calendar months are counted on the IST wall clock, with month-end clamping.

## Integrity guarantees (enforced by the database, not only the app)

- A duration cannot be enabled without a price.
- A published or disabled template version must have a 40-character commit SHA. Its ref and SHA cannot change, and it cannot be deleted.
- One open (awaiting payment) order per customer, template, plan and duration.
- One purchase per idempotency key per customer.
- One active job per deployment (duplicate deployment jobs cannot run together).
- A deployment cannot be `running` without a version and a container.
- A deployment's license, customer and template must agree (composite foreign keys).
- Payment webhook events are stored only with a verified signature, and are unique per provider event ID.
- At most one successful payment per purchase.
- Audit rows cannot be updated or deleted.

## Access model

Supabase's REST roles (`anon`, `authenticated`) have no table privileges. All access goes through the backend.

- `vault_api`: used by the Telegram bot and API. Each transaction sets `app.telegram_id` from the verified Telegram update. Customers can read and write only their own rows (purchases, licences, deployments, tickets, and so on). Staff functions check `admins`. Only the owner can change plans, prices, templates, promo codes and settings. Customers cannot change their own Telegram ID or block status.
- `vault_worker`: used by background jobs. It is trusted and not customer-scoped.
- The table owner (migration user) bypasses RLS, as it does on Supabase. Keep this connection out of request handlers.

`lookup_active_promo(code)` lets customers validate a promo code without being able to list codes.

Known limits:
- `vault_api` is trusted to write operational tables, so RLS protects reads and customer-initiated writes. Input validation in the API is still required.
- RLS does not replace the application's Telegram ID check. The API must set `app.telegram_id` from a verified update on every transaction.

## Secrets

Environment values are stored only as AES-256-GCM ciphertext (`packages/secrets`). The additional authenticated data is `deployment_id:ENV_KEY`, so a value cannot be copied to another slot. The master key is never stored in the database. `key_version` supports rotation.

## Testing

`packages/db/test/schema.integration.test.js` creates a temporary database, runs every migration, and checks the guarantees above and the RLS boundaries. Run it with:

```
TEST_ADMIN_DATABASE_URL=postgres://USER:PASS@HOST:5432/postgres?sslmode=disable npm test
```

Never point this at production. Without the variable, the suite is skipped.
