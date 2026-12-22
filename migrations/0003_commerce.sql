-- 0003: purchases, capacity holds, payments, webhook events, refunds, promos, referrals, licenses.

create table purchases (
  id                 uuid primary key default gen_random_uuid(),
  public_ref         text not null unique
                     default 'VB' || upper(substr(md5(gen_random_uuid()::text), 1, 10))
                     check (public_ref ~ '^VB[A-Z0-9]{10}$'),
  customer_id        uuid not null references customers(id) on delete restrict,
  template_id        uuid not null references templates(id) on delete restrict,
  plan_id            uuid not null references hosting_plans(id) on delete restrict,
  duration_code      text not null check (duration_code in ('15d', '1m', '3m', '6m', '1y', 'lifetime')),
  list_price_paise   bigint not null check (list_price_paise >= 0),
  discount_paise     bigint not null default 0 check (discount_paise >= 0),
  final_price_paise  bigint not null check (final_price_paise >= 0),
  promo_code_id      uuid references promo_codes(id) on delete restrict,
  status             text not null default 'awaiting_payment'
                     check (status in ('awaiting_payment', 'paid', 'cancelled', 'expired', 'failed')),
  idempotency_key    text not null check (length(idempotency_key) between 8 and 100),
  expires_at         timestamptz not null default now() + interval '30 minutes',
  paid_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (customer_id, idempotency_key),
  unique (id, customer_id),
  check (final_price_paise = list_price_paise - discount_paise),
  check (discount_paise <= list_price_paise),
  check (status <> 'paid' or paid_at is not null),
  check (discount_paise = 0 or promo_code_id is not null)
);
create index purchases_customer_idx on purchases (customer_id, created_at desc);
-- Blocks accidental double orders for the same product while one is still awaiting payment.
create unique index purchases_one_open_order on purchases (customer_id, template_id, plan_id, duration_code)
  where status = 'awaiting_payment';
create trigger purchases_set_updated_at before update on purchases
  for each row execute function set_updated_at();

-- Capacity held while an order awaits payment, so the platform cannot oversell the VPS.
create table capacity_reservations (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null unique references purchases(id) on delete cascade,
  cpu_cores   numeric(5, 2) not null check (cpu_cores > 0),
  memory_mb   integer not null check (memory_mb > 0),
  storage_mb  integer not null check (storage_mb > 0),
  status      text not null default 'held' check (status in ('held', 'committed', 'released')),
  created_at  timestamptz not null default now(),
  released_at timestamptz,
  check ((status = 'released') = (released_at is not null))
);
create index capacity_reservations_active_idx on capacity_reservations (status)
  where status in ('held', 'committed');

create table payments (
  id                  uuid primary key default gen_random_uuid(),
  purchase_id         uuid not null references purchases(id) on delete restrict,
  provider            text not null check (provider ~ '^[a-z][a-z_]{1,19}$'),
  provider_order_id   text check (provider_order_id is null or length(provider_order_id) <= 128),
  provider_payment_id text check (provider_payment_id is null or length(provider_payment_id) <= 128),
  amount_paise        bigint not null check (amount_paise > 0),
  currency            char(3) not null default 'INR' check (currency = 'INR'),
  status              text not null default 'pending'
                      check (status in ('pending', 'succeeded', 'failed', 'refunded', 'partially_refunded')),
  failure_code        text check (failure_code is null or length(failure_code) <= 64),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (provider, provider_payment_id)
);
create index payments_purchase_idx on payments (purchase_id);
-- A purchase can have at most one successful payment record.
create unique index payments_one_success_per_purchase on payments (purchase_id)
  where status in ('succeeded', 'refunded', 'partially_refunded');
create trigger payments_set_updated_at before update on payments
  for each row execute function set_updated_at();

-- Webhook de-duplication. Only signature-verified events are stored.
create table payment_events (
  id                 uuid primary key default gen_random_uuid(),
  provider           text not null check (provider ~ '^[a-z][a-z_]{1,19}$'),
  provider_event_id  text not null check (length(provider_event_id) between 1 and 128),
  event_type         text not null check (length(event_type) between 1 and 80),
  payload_sha256     text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  signature_verified boolean not null check (signature_verified),
  status             text not null default 'received'
                     check (status in ('received', 'processed', 'ignored', 'failed')),
  error_code         text check (error_code is null or length(error_code) <= 64),
  received_at        timestamptz not null default now(),
  processed_at       timestamptz,
  unique (provider, provider_event_id)
);

create table refunds (
  id                uuid primary key default gen_random_uuid(),
  payment_id        uuid not null references payments(id) on delete restrict,
  provider_refund_id text check (provider_refund_id is null or length(provider_refund_id) <= 128),
  amount_paise      bigint not null check (amount_paise > 0),
  status            text not null default 'requested' check (status in ('requested', 'processed', 'failed')),
  reason            text not null default '' check (length(reason) <= 300),
  requested_by      uuid references admins(id) on delete set null,
  created_at        timestamptz not null default now(),
  processed_at      timestamptz,
  unique (payment_id, provider_refund_id)
);

create table promo_redemptions (
  id            uuid primary key default gen_random_uuid(),
  promo_code_id uuid not null references promo_codes(id) on delete restrict,
  customer_id   uuid not null references customers(id) on delete restrict,
  purchase_id   uuid not null unique references purchases(id) on delete restrict,
  created_at    timestamptz not null default now(),
  -- Default policy: one use per customer per code.
  unique (promo_code_id, customer_id)
);

create table referrals (
  id                      uuid primary key default gen_random_uuid(),
  referrer_customer_id    uuid not null references customers(id) on delete restrict,
  referee_customer_id     uuid not null unique references customers(id) on delete restrict,
  qualifying_purchase_id  uuid unique references purchases(id) on delete restrict,
  reward_status           text not null default 'pending' check (reward_status in ('pending', 'qualified', 'granted', 'void')),
  reward_paise            bigint not null default 0 check (reward_paise >= 0),
  created_at              timestamptz not null default now(),
  qualified_at            timestamptz,
  granted_at              timestamptz,
  check (referrer_customer_id <> referee_customer_id),
  -- Rewards are only qualified or granted against a verified, paid purchase.
  check (reward_status not in ('qualified', 'granted') or qualifying_purchase_id is not null)
);

create table licenses (
  id              uuid primary key default gen_random_uuid(),
  public_ref      text not null unique
                  default 'LIC' || upper(substr(md5(gen_random_uuid()::text), 1, 10))
                  check (public_ref ~ '^LIC[A-Z0-9]{10}$'),
  customer_id     uuid not null references customers(id) on delete restrict,
  template_id     uuid not null references templates(id) on delete restrict,
  plan_id         uuid not null references hosting_plans(id) on delete restrict,
  purchase_id     uuid not null unique references purchases(id) on delete restrict,
  deployment_id   uuid unique,
  duration_code   text not null check (duration_code in ('15d', '1m', '3m', '6m', '1y', 'lifetime')),
  purchased_at    timestamptz not null default now(),
  starts_at       timestamptz not null,
  expires_at      timestamptz,
  status          text not null default 'pending'
                  check (status in ('pending', 'active', 'expired', 'suspended', 'cancelled')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, customer_id, template_id),
  -- Lifetime licences never expire; every other duration must have an expiry after its start.
  check ((duration_code = 'lifetime') = (expires_at is null)),
  check (expires_at is null or expires_at > starts_at)
);
create index licenses_customer_idx on licenses (customer_id);
create index licenses_expiry_idx on licenses (expires_at)
  where status = 'active' and expires_at is not null;
create trigger licenses_set_updated_at before update on licenses
  for each row execute function set_updated_at();

create table license_renewals (
  id                 uuid primary key default gen_random_uuid(),
  license_id         uuid not null references licenses(id) on delete restrict,
  customer_id        uuid not null references customers(id) on delete restrict,
  purchase_id        uuid not null unique references purchases(id) on delete restrict,
  previous_expires_at timestamptz,
  new_expires_at     timestamptz,
  created_at         timestamptz not null default now(),
  check (new_expires_at is null or previous_expires_at is null or new_expires_at > previous_expires_at)
);
