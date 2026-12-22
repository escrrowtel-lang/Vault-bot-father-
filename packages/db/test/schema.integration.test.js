'use strict';

// Integration tests against a real PostgreSQL server. They create and drop a temporary
// database. Set TEST_ADMIN_DATABASE_URL to a server where the role can CREATE DATABASE,
// for example: postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
// Without it, the suite is skipped (never run against production).

const { describe, before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { migrate, status } = require('../src/migrate');
const { runPsql, PsqlError } = require('../src/psql');

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL;

function withDatabase(url, name) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

async function expectFailure(url, script, pattern) {
  await assert.rejects(
    () => runPsql(url, script),
    (err) => {
      assert.ok(err instanceof PsqlError, `expected a database error, got: ${err.message}`);
      assert.match(err.message, pattern);
      return true;
    },
  );
}

/** Ids the owner can read, used as literals in API-role checks (API-role selects are RLS-filtered). */
async function lookupIds(url) {
  const out = await runPsql(url, `
    select 'alice=' || id from customers where telegram_id = 1001
    union all select 'bob=' || id from customers where telegram_id = 1002
    union all select 'template=' || id from templates where slug = 'demo-bot'
    union all select 'starter=' || id from hosting_plans where slug = 'starter';`);
  const map = Object.fromEntries(out.split('\n').filter(Boolean).map((l) => l.split('=')));
  for (const k of ["alice", "bob", "template", "starter"]) assert.match(map[k], /^[0-9a-f-]{36}$/, k);
  return map;
}

/** Runs a query as the bot/API role with a given Telegram identity; returns the last output line. */
async function asApi(url, telegramId, query) {
  const out = await runPsql(
    url,
    [
      'begin;',
      'set local role vault_api;',
      `select set_config('app.telegram_id', '${telegramId}', true);`,
      `${query}`,
      'rollback;',
    ].join('\n'),
  );
  const lines = out.split('\n').filter(Boolean);
  return lines[lines.length - 1];
}

describe('database schema', { skip: !ADMIN_URL && 'TEST_ADMIN_DATABASE_URL not set' }, () => {
  const dbName = `vault_test_${crypto.randomBytes(4).toString('hex')}`;
  let url;

  before(async () => {
    await runPsql(ADMIN_URL, `create database "${dbName}";`);
    url = withDatabase(ADMIN_URL, dbName);
    await migrate({ databaseUrl: url });
    await runPsql(url, FIXTURES);
  });

  after(async () => {
    if (ADMIN_URL) await runPsql(ADMIN_URL, `drop database if exists "${dbName}" with (force);`);
  });

  test('migrations apply once; a second run is a no-op and the history is verified', async () => {
    const again = await migrate({ databaseUrl: url });
    assert.deepEqual(again, []);
    const s = await status({ databaseUrl: url });
    assert.equal(s.pending.length, 0);
    assert.ok(s.applied.length >= 6);
  });

  test('every public table has row-level security enabled', async () => {
    const out = await runPsql(
      url,
      "select coalesce(string_agg(tablename, ','), '') from pg_tables where schemaname = 'public' and rowsecurity = false;",
    );
    assert.equal(out, '', `tables without RLS: ${out}`);
  });

  test('plan durations are seeded: 7 plans x 6 durations, none priced or enabled by default', async () => {
    // The fixtures enable exactly one duration (Starter 1 month) to create a sellable item.
    const out = await runPsql(url, "select count(*) || '/' || count(*) filter (where is_enabled) from plan_durations;");
    assert.equal(out, '42/1');
    const plans = await runPsql(url, 'select count(*) from hosting_plans;');
    assert.equal(plans, '7');
  });

  test('a duration cannot be enabled without a price', async () => {
    await expectFailure(
      url,
      "update plan_durations set is_enabled = true where duration_code = '3m' and plan_id = (select id from hosting_plans where slug = 'pro');",
      /violates check constraint/,
    );
  });

  test('a published template version must be pinned to a 40-character commit', async () => {
    await expectFailure(
      url,
      "insert into template_versions (template_id, version_label, git_ref, status, published_at) select id, '9.9.9', 'v9', 'published', now() from templates where slug = 'demo-bot';",
      /violates check constraint/,
    );
  });

  test('a published version identity cannot change, and published versions cannot be deleted', async () => {
    await expectFailure(url, "update template_versions set git_ref = 'v-hacked' where version_label = '1.0.0';", /immutable/);
    await expectFailure(url, "delete from template_versions where version_label = '1.0.0';", /only draft versions/);
  });

  test('a customer cannot have two open orders for the same product', async () => {
    // Bob already has an awaiting-payment order for Starter / 1 month.
    await expectFailure(
      url,
      "insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, idempotency_key) select c.id, t.id, p.id, '1m', 100000, 100000, 'idem-second-bob' from customers c, templates t, hosting_plans p where c.telegram_id = 1002 and t.slug = 'demo-bot' and p.slug = 'starter';",
      /purchases_one_open_order/,
    );
  });

  test('a duplicate idempotency key cannot create a second purchase', async () => {
    await expectFailure(
      url,
      "insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, idempotency_key) select c.id, t.id, p.id, '6m', 100, 100, 'idem-key-alice-0001' from customers c, templates t, hosting_plans p where c.telegram_id = 1001 and t.slug = 'demo-bot' and p.slug = 'standard';",
      /duplicate key|unique/,
    );
  });

  test('a lifetime licence cannot carry an expiry date, and a timed licence must have one', async () => {
    await expectFailure(
      url,
      "insert into licenses (customer_id, template_id, plan_id, purchase_id, duration_code, starts_at, expires_at) select p.customer_id, p.template_id, p.plan_id, p.id, 'lifetime', now(), now() + interval '1 day' from purchases p where p.idempotency_key = 'idem-key-bob-0001';",
      /violates check constraint/,
    );
    await expectFailure(
      url,
      "insert into licenses (customer_id, template_id, plan_id, purchase_id, duration_code, starts_at, expires_at) select p.customer_id, p.template_id, p.plan_id, p.id, '1m', now(), null from purchases p where p.idempotency_key = 'idem-key-bob-0001';",
      /violates check constraint/,
    );
  });

  test('a deployment cannot be marked running without a version and container', async () => {
    await expectFailure(
      url,
      "update deployments set status = 'running' where display_name = 'alice-bot';",
      /violates check constraint/,
    );
  });

  test('only one active job may exist per deployment', async () => {
    await expectFailure(
      url,
      "insert into deployment_jobs (deployment_id, job_type, idempotency_key) select id, 'stop', 'job-second-alice-0001' from deployments where display_name = 'alice-bot';",
      /deployment_jobs_one_active/,
    );
  });

  test('audit records are append-only', async () => {
    await expectFailure(url, "update audit_logs set action = 'x.y' where action = 'system.bootstrap';", /append-only/);
    await expectFailure(url, "delete from audit_logs where action = 'system.bootstrap';", /append-only/);
  });

  test('a payment event cannot be stored without a verified signature', async () => {
    await expectFailure(
      url,
      "insert into payment_events (provider, provider_event_id, event_type, payload_sha256, signature_verified) values ('razorpay', 'evt_1', 'payment.captured', repeat('a', 64), false);",
      /violates check constraint/,
    );
  });

  test('RLS: a customer sees only their own purchases', async () => {
    const count = await asApi(url, 1001, 'select count(*) from purchases;');
    assert.equal(count, '1');
  });

  test('RLS: a customer cannot create an order for another customer', async () => {
    // Enable Starter for this check so the insert sees a real plan row through the API role.
    await runPsql(url, "update plan_durations set is_enabled = true, price_paise = 300 where duration_code = '3m' and plan_id = (select id from hosting_plans where slug = 'starter');");
    const ids = await lookupIds(url);
    await expectFailure(
      url,
      [
        'begin;',
        'set local role vault_api;',
        "select set_config('app.telegram_id', '1001', true);",
        `insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, idempotency_key) values ('${ids.bob}', '${ids.template}', '${ids.starter}', '3m', 300, 300, 'idem-cross-customer');`,
        'commit;',
      ].join('\n'),
      /row-level security/,
    );
  });

  test('RLS: a customer cannot create an order already marked paid', async () => {
    const ids = await lookupIds(url);
    await expectFailure(
      url,
      [
        'begin;',
        'set local role vault_api;',
        "select set_config('app.telegram_id', '1001', true);",
        `insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, status, paid_at, idempotency_key) values ('${ids.alice}', '${ids.template}', '${ids.starter}', '3m', 300, 300, 'paid', now(), 'idem-self-paid-0001');`,
        'commit;',
      ].join('\n'),
      /row-level security/,
    );
  });

  test('RLS: a customer cannot change their own Telegram identity', async () => {
    await expectFailure(
      url,
      [
        'begin;',
        'set local role vault_api;',
        "select set_config('app.telegram_id', '1001', true);",
        "update customers set telegram_id = 4242 where telegram_id = 1001;",
        'commit;',
      ].join('\n'),
      /permission denied/,
    );
  });

  test('RLS: a customer cannot block another customer', async () => {
    await expectFailure(
      url,
      [
        'begin;',
        'set local role vault_api;',
        "select set_config('app.telegram_id', '1001', true);",
        "select set_customer_blocked((select id from customers where telegram_id = 1002), true);",
        'commit;',
      ].join('\n'),
      /not authorized/,
    );
  });

  test('RLS: audit logs and host metrics are not visible to customers', async () => {
    assert.equal(await asApi(url, 1001, 'select count(*) from audit_logs;'), '0');
    assert.equal(await asApi(url, 1001, "select count(*) from resource_metrics where scope = 'host';"), '0');
  });

  test('RLS: no Telegram identity means no customer data', async () => {
    const out = await runPsql(url, 'begin; set local role vault_api; select count(*) from purchases; commit;');
    assert.equal(out.split('\n').filter(Boolean).pop(), '0');
  });

  test('RLS: only the owner may change plans and prices', async () => {
    assert.equal(
      await asApi(url, 500, "update plan_durations set price_paise = 120000 where duration_code = '1m' and plan_id = (select id from hosting_plans where slug = 'starter') returning price_paise;"),
      '120000',
    );
    await expectFailure(
      url,
      [
        'begin;',
        'set local role vault_api;',
        "select set_config('app.telegram_id', '1001', true);",
        "insert into platform_settings (key, value) values ('x.y', '{}');",
        'commit;',
      ].join('\n'),
      /row-level security/,
    );
  });

  test('promo lookup returns only active, unexhausted codes', async () => {
    assert.equal(await asApi(url, 1001, "select (lookup_active_promo('launch10')).code;"), 'LAUNCH10');
    assert.equal(await asApi(url, 1001, "select coalesce((lookup_active_promo('EXPIRED1')).code, 'NONE');"), 'NONE');
  });
});

const FIXTURES = `
insert into customers (telegram_id, username) values (1001, 'alice'), (1002, 'bob');
insert into admins (telegram_id, role) values (500, 'owner');
insert into templates (slug, display_name, repository_url, startup_command, review_status, is_enabled)
  values ('demo-bot', 'Demo Bot', 'https://github.com/acme/demo-bot', 'node index.js', 'approved', true);
insert into template_versions (template_id, version_label, git_ref, commit_sha, status, published_at, is_default)
  select id, '1.0.0', 'v1.0.0', repeat('a', 40), 'published', now(), true from templates where slug = 'demo-bot';
update plan_durations set price_paise = 100000, is_enabled = true
  where plan_id = (select id from hosting_plans where slug = 'starter') and duration_code = '1m';
insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, idempotency_key)
  select c.id, t.id, p.id, '1m', 100000, 100000, 'idem-key-alice-0001'
  from customers c, templates t, hosting_plans p
  where c.telegram_id = 1001 and t.slug = 'demo-bot' and p.slug = 'starter';
insert into purchases (customer_id, template_id, plan_id, duration_code, list_price_paise, final_price_paise, idempotency_key)
  select c.id, t.id, p.id, '1m', 100000, 100000, 'idem-key-bob-0001'
  from customers c, templates t, hosting_plans p
  where c.telegram_id = 1002 and t.slug = 'demo-bot' and p.slug = 'starter';
update purchases set status = 'paid', paid_at = now() where idempotency_key = 'idem-key-alice-0001';
insert into licenses (customer_id, template_id, plan_id, purchase_id, duration_code, starts_at, expires_at, status)
  select p.customer_id, p.template_id, p.plan_id, p.id, '1m', now(), now() + interval '1 month', 'active'
  from purchases p where p.idempotency_key = 'idem-key-alice-0001';
insert into deployments (license_id, customer_id, template_id, template_version_id, plan_id, display_name, status)
  select l.id, l.customer_id, l.template_id,
         (select id from template_versions where version_label = '1.0.0'), l.plan_id, 'alice-bot', 'stopped'
  from licenses l;
update licenses set deployment_id = (select id from deployments where display_name = 'alice-bot');
insert into deployment_jobs (deployment_id, job_type, idempotency_key, requested_by_customer)
  select d.id, 'start', 'job-first-alice-0001', d.customer_id from deployments d where d.display_name = 'alice-bot';
insert into audit_logs (actor_type, action, entity_type) values ('system', 'system.bootstrap', 'database');
insert into promo_codes (code, discount_type, discount_value, is_enabled, valid_from)
  values ('LAUNCH10', 'percent', 10, true, now() - interval '1 day');
insert into promo_codes (code, discount_type, discount_value, is_enabled, valid_from, expires_at)
  values ('EXPIRED1', 'percent', 10, true, now() - interval '30 days', now() - interval '1 day');
`;
