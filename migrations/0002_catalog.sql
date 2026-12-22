-- 0002: software templates, versions, review records, hosting plans, durations, promo codes.
-- Prices are stored in paise (1 INR = 100 paise) as integers. No prices are seeded.

create table templates (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  display_name          text not null check (length(display_name) between 2 and 80),
  description           text not null default '' check (length(description) <= 1000),
  icon_file_id          text check (icon_file_id is null or length(icon_file_id) <= 256),
  repository_url        text not null
                        check (repository_url ~ '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  database_requirement  text not null default 'none'
                        check (database_requirement in ('none', 'platform_provided', 'customer_external')),
  install_command       text check (install_command is null or length(install_command) <= 500),
  startup_command       text not null check (length(startup_command) between 1 and 500),
  health_check_path     text not null default '/' check (health_check_path ~ '^/[A-Za-z0-9/_-]{0,100}$'),
  review_status         text not null default 'draft'
                        check (review_status in ('draft', 'pending_review', 'approved', 'rejected')),
  is_enabled            boolean not null default false,
  created_by            uuid references admins(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- Nothing can be sold unless it passed review.
  check (not is_enabled or review_status = 'approved')
);
create trigger templates_set_updated_at before update on templates
  for each row execute function set_updated_at();

create table template_env_fields (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references templates(id) on delete cascade,
  env_key     text not null check (env_key ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  label       text not null check (length(label) between 1 and 80),
  field_type  text not null check (field_type in ('text', 'password', 'url', 'number', 'boolean')),
  is_required boolean not null default true,
  is_secret   boolean not null default false,
  validation  jsonb not null default '{}'::jsonb check (jsonb_typeof(validation) = 'object'),
  sort_order  integer not null default 0,
  unique (template_id, env_key),
  check (field_type <> 'password' or is_secret)
);

create table template_versions (
  id              uuid primary key default gen_random_uuid(),
  template_id     uuid not null references templates(id) on delete restrict,
  version_label   text not null check (length(version_label) between 1 and 40),
  git_ref         text not null check (length(git_ref) between 1 and 100),
  commit_sha      text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  status          text not null default 'draft' check (status in ('draft', 'published', 'disabled')),
  is_default      boolean not null default false,
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (template_id, version_label),
  unique (template_id, git_ref),
  unique (id, template_id),
  -- Published and disabled versions must be pinned to an immutable commit.
  check (status = 'draft' or commit_sha is not null),
  check (status = 'draft' or published_at is not null),
  check (not is_default or status = 'published')
);
create unique index template_versions_one_default on template_versions (template_id)
  where is_default;

create or replace function enforce_version_lifecycle() returns trigger
language plpgsql as $$
begin
  if old.status = 'published' and new.status = 'draft' then
    raise exception 'a published version cannot return to draft'
      using errcode = 'check_violation';
  end if;
  if old.status in ('published', 'disabled') and (
       new.version_label is distinct from old.version_label
    or new.git_ref       is distinct from old.git_ref
    or new.commit_sha    is distinct from old.commit_sha) then
    raise exception 'pinned version identity is immutable once published'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger template_versions_lifecycle before update on template_versions
  for each row execute function enforce_version_lifecycle();

create or replace function forbid_non_draft_delete() returns trigger
language plpgsql as $$
begin
  if old.status <> 'draft' then
    raise exception 'only draft versions can be deleted; disable the version instead'
      using errcode = 'check_violation';
  end if;
  return old;
end $$;

create trigger template_versions_delete_guard before delete on template_versions
  for each row execute function forbid_non_draft_delete();

create table template_reviews (
  id                uuid primary key default gen_random_uuid(),
  template_id       uuid not null references templates(id) on delete cascade,
  version_id        uuid references template_versions(id) on delete set null,
  reviewer_admin_id uuid references admins(id) on delete set null,
  decision          text not null check (decision in ('approved', 'rejected', 'changes_requested')),
  checklist         jsonb not null default '{}'::jsonb check (jsonb_typeof(checklist) = 'object'),
  notes             text not null default '' check (length(notes) <= 2000),
  created_at        timestamptz not null default now()
);

create table hosting_plans (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name         text not null check (length(name) between 2 and 60),
  description  text not null default '' check (length(description) <= 500),
  is_custom    boolean not null default false,
  cpu_cores    numeric(5, 2),
  memory_mb    integer,
  storage_mb   integer,
  max_users    integer check (max_users is null or max_users > 0),
  is_enabled   boolean not null default false,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- Standard plans must declare resources. Custom (Enterprise) plans may leave them open until configured.
  check (is_custom or (cpu_cores is not null and cpu_cores > 0
                       and memory_mb is not null and memory_mb > 0
                       and storage_mb is not null and storage_mb > 0)),
  check (not is_enabled or (cpu_cores is not null and memory_mb is not null and storage_mb is not null))
);
create trigger hosting_plans_set_updated_at before update on hosting_plans
  for each row execute function set_updated_at();

create table plan_durations (
  id                uuid primary key default gen_random_uuid(),
  plan_id           uuid not null references hosting_plans(id) on delete cascade,
  duration_code     text not null check (duration_code in ('15d', '1m', '3m', '6m', '1y', 'lifetime')),
  price_paise       bigint check (price_paise is null or price_paise >= 0),
  promo_price_paise bigint check (promo_price_paise is null or promo_price_paise >= 0),
  promo_ends_at     timestamptz,
  is_enabled        boolean not null default false,
  updated_by        uuid references admins(id) on delete set null,
  updated_at        timestamptz not null default now(),
  unique (plan_id, duration_code),
  check (not is_enabled or price_paise is not null),
  check (promo_price_paise is null or price_paise is null or promo_price_paise <= price_paise),
  check (promo_price_paise is null or promo_ends_at is not null)
);
create trigger plan_durations_set_updated_at before update on plan_durations
  for each row execute function set_updated_at();

create table promo_codes (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z0-9_-]{3,32}$'),
  discount_type    text not null check (discount_type in ('percent', 'fixed_paise')),
  discount_value   integer not null check (discount_value > 0),
  max_redemptions  integer check (max_redemptions is null or max_redemptions > 0),
  redemption_count integer not null default 0 check (redemption_count >= 0),
  valid_from       timestamptz not null default now(),
  expires_at       timestamptz,
  is_enabled       boolean not null default true,
  created_by       uuid references admins(id) on delete set null,
  created_at       timestamptz not null default now(),
  check (discount_type <> 'percent' or discount_value <= 100),
  check (expires_at is null or expires_at > valid_from),
  check (max_redemptions is null or redemption_count <= max_redemptions)
);

-- Customers never query promo_codes directly. They validate a code through this
-- function, which returns only an active, unexhausted code.
create or replace function lookup_active_promo(p_code text) returns promo_codes
language sql stable security definer set search_path = public as $$
  select p.* from promo_codes p
  where p.code = upper(p_code)
    and p.is_enabled
    and p.valid_from <= now()
    and (p.expires_at is null or p.expires_at > now())
    and (p.max_redemptions is null or p.redemption_count < p.max_redemptions)
$$;
