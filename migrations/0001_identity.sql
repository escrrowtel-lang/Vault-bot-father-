-- 0001: customers, platform staff, settings and append-only audit trail.
-- Forward-only. Never edit a migration after it has been applied; add a new one.

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'table % is append-only', tg_table_name
    using errcode = 'insufficient_privilege';
end $$;

create table customers (
  id            uuid primary key default gen_random_uuid(),
  telegram_id   bigint not null unique check (telegram_id > 0),
  username      text check (username is null or length(username) <= 64),
  first_name    text check (first_name is null or length(first_name) <= 128),
  language_code text check (language_code is null or length(language_code) <= 10),
  referral_code text not null unique
                default upper(substr(md5(gen_random_uuid()::text), 1, 8))
                check (referral_code ~ '^[A-Z0-9]{6,16}$'),
  is_blocked    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger customers_set_updated_at before update on customers
  for each row execute function set_updated_at();

create table admins (
  id          uuid primary key default gen_random_uuid(),
  telegram_id bigint not null unique check (telegram_id > 0),
  role        text not null check (role in ('owner', 'admin', 'support')),
  is_active   boolean not null default true,
  created_by  uuid references admins(id) on delete set null,
  created_at  timestamptz not null default now()
);
-- Exactly one owner row can exist.
create unique index admins_single_owner on admins (role) where role = 'owner';

create table platform_settings (
  key        text primary key check (key ~ '^[a-z][a-z0-9_.]{1,63}$'),
  value      jsonb not null,
  updated_by uuid references admins(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger platform_settings_set_updated_at before update on platform_settings
  for each row execute function set_updated_at();

create table audit_logs (
  id                bigint generated always as identity primary key,
  actor_type        text not null check (actor_type in ('owner', 'admin', 'support', 'customer', 'system', 'provider')),
  actor_telegram_id bigint,
  action            text not null check (action ~ '^[a-z_]+\.[a-z_.]+$'),
  entity_type       text not null check (length(entity_type) between 1 and 40),
  entity_id         text check (entity_id is null or length(entity_id) <= 80),
  details           jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at        timestamptz not null default now()
);
create index audit_logs_created_idx on audit_logs (created_at desc);
create index audit_logs_entity_idx on audit_logs (entity_type, entity_id);
create trigger audit_logs_append_only before update or delete on audit_logs
  for each row execute function forbid_mutation();

-- Identity helpers used by row-level security. The API sets app.telegram_id
-- per transaction (set_config(..., true)) from the verified Telegram update.
create or replace function app_telegram_id() returns bigint
language sql stable as $$
  select nullif(current_setting('app.telegram_id', true), '')::bigint
$$;

create or replace function is_platform_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from admins a
    where a.telegram_id = app_telegram_id() and a.is_active
  )
$$;

create or replace function is_platform_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from admins a
    where a.telegram_id = app_telegram_id() and a.is_active and a.role = 'owner'
  )
$$;

create or replace function current_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select c.id from customers c
  where c.telegram_id = app_telegram_id() and not c.is_blocked
$$;
