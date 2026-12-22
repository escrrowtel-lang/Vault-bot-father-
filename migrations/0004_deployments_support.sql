-- 0004: deployments, job queue, encrypted environment values, metrics, support, broadcasts.

create table deployments (
  id                  uuid primary key default gen_random_uuid(),
  public_ref          text not null unique
                      default 'DEP' || upper(substr(md5(gen_random_uuid()::text), 1, 10))
                      check (public_ref ~ '^DEP[A-Z0-9]{10}$'),
  license_id          uuid not null unique,
  customer_id         uuid not null references customers(id) on delete restrict,
  template_id         uuid not null references templates(id) on delete restrict,
  template_version_id uuid,
  plan_id             uuid not null references hosting_plans(id) on delete restrict,
  display_name        text not null check (length(display_name) between 1 and 60),
  status              text not null default 'pending_config'
                      check (status in ('pending_config', 'queued', 'provisioning', 'running',
                                        'stopped', 'failed', 'expired_stopped', 'removed')),
  failed_stage        text check (failed_stage is null or failed_stage in (
                        'validation', 'repository', 'dependencies', 'build',
                        'secrets', 'capacity', 'startup', 'health_check')),
  last_error_code     text check (last_error_code is null or length(last_error_code) <= 64),
  last_error_summary  text check (last_error_summary is null or length(last_error_summary) <= 300),
  container_ref       text check (container_ref is null or length(container_ref) <= 128),
  cpu_limit           numeric(5, 2) check (cpu_limit is null or cpu_limit > 0),
  memory_limit_mb     integer check (memory_limit_mb is null or memory_limit_mb > 0),
  storage_quota_mb    integer check (storage_quota_mb is null or storage_quota_mb > 0),
  last_health_at      timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (id, customer_id),
  -- A deployment cannot be "running" without a verified version and a container.
  check (status <> 'running' or (template_version_id is not null and container_ref is not null)),
  check (status <> 'failed' or failed_stage is not null),
  -- License, customer and template must agree.
  foreign key (license_id, customer_id, template_id)
    references licenses (id, customer_id, template_id) on delete restrict,
  foreign key (template_version_id, template_id)
    references template_versions (id, template_id) on delete restrict
);
create index deployments_customer_idx on deployments (customer_id);
create index deployments_status_idx on deployments (status);
create trigger deployments_set_updated_at before update on deployments
  for each row execute function set_updated_at();

alter table licenses
  add constraint licenses_deployment_fk foreign key (deployment_id)
  references deployments (id) on delete restrict;

-- Job queue. The worker claims rows with FOR UPDATE SKIP LOCKED.
create table deployment_jobs (
  id                uuid primary key default gen_random_uuid(),
  deployment_id     uuid not null references deployments(id) on delete restrict,
  job_type          text not null check (job_type in ('provision', 'start', 'stop', 'restart',
                                                      'update', 'rollback', 'remove', 'health_check')),
  status            text not null default 'queued'
                    check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  idempotency_key   text not null unique check (length(idempotency_key) between 8 and 120),
  requested_by_customer uuid references customers(id) on delete set null,
  requested_by_admin    uuid references admins(id) on delete set null,
  target_version_id uuid references template_versions(id) on delete restrict,
  attempts          integer not null default 0 check (attempts >= 0),
  max_attempts      integer not null default 3 check (max_attempts between 1 and 10),
  run_after         timestamptz not null default now(),
  locked_by         text check (locked_by is null or length(locked_by) <= 120),
  locked_at         timestamptz,
  failed_stage      text check (failed_stage is null or length(failed_stage) <= 40),
  error_summary     text check (error_summary is null or length(error_summary) <= 300),
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  check (status <> 'running' or (locked_by is not null and locked_at is not null))
);
-- Only one active job per deployment, so duplicate deployment jobs cannot run together.
create unique index deployment_jobs_one_active on deployment_jobs (deployment_id)
  where status in ('queued', 'running');
create index deployment_jobs_claim_idx on deployment_jobs (run_after)
  where status = 'queued';

-- Environment values are stored only as AES-256-GCM ciphertext (see packages/secrets).
create table deployment_env_values (
  id            uuid primary key default gen_random_uuid(),
  deployment_id uuid not null references deployments(id) on delete cascade,
  env_key       text not null check (env_key ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ciphertext    bytea not null check (octet_length(ciphertext) between 30 and 8192),
  key_version   integer not null check (key_version > 0),
  is_secret     boolean not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (deployment_id, env_key)
);
create trigger deployment_env_values_set_updated_at before update on deployment_env_values
  for each row execute function set_updated_at();

-- Resource samples. Retention is enforced by the worker (METRICS_RETENTION_DAYS).
create table resource_metrics (
  id              bigint generated always as identity primary key,
  scope           text not null check (scope in ('host', 'container')),
  deployment_id   uuid references deployments(id) on delete cascade,
  cpu_percent     numeric(7, 2) check (cpu_percent is null or cpu_percent >= 0),
  memory_used_mb  integer check (memory_used_mb is null or memory_used_mb >= 0),
  memory_limit_mb integer check (memory_limit_mb is null or memory_limit_mb > 0),
  storage_used_mb integer check (storage_used_mb is null or storage_used_mb >= 0),
  recorded_at     timestamptz not null default now(),
  check ((scope = 'host') = (deployment_id is null))
);
create index resource_metrics_recorded_idx on resource_metrics (recorded_at);
create index resource_metrics_deployment_idx on resource_metrics (deployment_id, recorded_at desc);

create table support_tickets (
  id            uuid primary key default gen_random_uuid(),
  public_ref    text not null unique
                default 'TKT' || upper(substr(md5(gen_random_uuid()::text), 1, 8))
                check (public_ref ~ '^TKT[A-Z0-9]{8}$'),
  customer_id   uuid not null references customers(id) on delete restrict,
  deployment_id uuid,
  category      text not null check (category in ('billing', 'deployment', 'configuration', 'rental', 'other')),
  subject       text not null check (length(subject) between 3 and 120),
  status        text not null default 'open' check (status in ('open', 'pending', 'resolved', 'closed')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  closed_at     timestamptz,
  check ((status = 'closed') = (closed_at is not null)),
  foreign key (deployment_id, customer_id) references deployments (id, customer_id) on delete restrict
);
create index support_tickets_customer_idx on support_tickets (customer_id, created_at desc);
create trigger support_tickets_set_updated_at before update on support_tickets
  for each row execute function set_updated_at();

create table support_messages (
  id                 bigint generated always as identity primary key,
  ticket_id          uuid not null references support_tickets(id) on delete cascade,
  author_type        text not null check (author_type in ('customer', 'admin', 'system')),
  author_telegram_id bigint,
  body               text not null check (length(body) between 1 and 4000),
  created_at         timestamptz not null default now()
);
create index support_messages_ticket_idx on support_messages (ticket_id, created_at);

create table broadcasts (
  id              uuid primary key default gen_random_uuid(),
  created_by      uuid references admins(id) on delete set null,
  audience        text not null check (audience in ('all_customers', 'active_rentals', 'with_deployments')),
  body            text not null check (length(body) between 1 and 4000),
  status          text not null default 'draft' check (status in ('draft', 'sending', 'sent', 'failed')),
  recipient_count integer not null default 0 check (recipient_count >= 0),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
