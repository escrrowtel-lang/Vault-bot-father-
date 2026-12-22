-- 0005: row-level security.
--
-- Roles:
--   vault_api     the Telegram bot and API. Every request sets app.telegram_id, and
--                 reads and customer-initiated writes are scoped to that identity.
--   vault_worker  background jobs. Trusted; no customer scoping.
--   anon/authenticated (Supabase REST) get no table access at all.
--
-- Every public table must have RLS enabled. The test suite checks this, so a new
-- migration that forgets RLS fails CI.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'vault_api') then
    create role vault_api nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'vault_worker') then
    create role vault_worker nologin;
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['customers', 'admins', 'platform_settings', 'audit_logs', 'templates',
    'template_env_fields', 'template_versions', 'template_reviews', 'hosting_plans', 'plan_durations',
    'promo_codes', 'purchases', 'capacity_reservations', 'payments', 'payment_events', 'refunds',
    'promo_redemptions', 'referrals', 'licenses', 'license_renewals', 'deployments', 'deployment_jobs',
    'deployment_env_values', 'resource_metrics', 'support_tickets', 'support_messages', 'broadcasts',
    'schema_migrations']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Supabase REST roles: no direct access.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from authenticated;
  end if;
end $$;

grant usage on schema public to vault_api, vault_worker;
grant select, insert, update, delete on all tables in schema public to vault_api, vault_worker;
grant usage, select on all sequences in schema public to vault_api, vault_worker;
revoke all on schema_migrations from vault_api, vault_worker;
revoke update, delete on audit_logs from vault_api, vault_worker;

-- Customers may change only their own profile fields. Blocking is a staff action.
revoke update on customers from vault_api;
grant update (username, first_name, language_code) on customers to vault_api;

create or replace function set_customer_blocked(p_customer_id uuid, p_blocked boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_staff() then
    raise exception 'not authorized' using errcode = 'insufficient_privilege';
  end if;
  update customers set is_blocked = p_blocked where id = p_customer_id;
  if not found then
    raise exception 'customer not found' using errcode = 'no_data_found';
  end if;
end $$;

grant execute on function set_customer_blocked(uuid, boolean) to vault_api;
grant execute on function lookup_active_promo(text) to vault_api, vault_worker;
grant execute on function app_telegram_id(), is_platform_staff(), is_platform_owner(),
  current_customer_id() to vault_api, vault_worker;

-- Worker: full access to operational tables.
do $$
declare t text;
begin
  foreach t in array array['customers', 'admins', 'platform_settings', 'audit_logs', 'templates',
    'template_env_fields', 'template_versions', 'template_reviews', 'hosting_plans', 'plan_durations',
    'promo_codes', 'purchases', 'capacity_reservations', 'payments', 'payment_events', 'refunds',
    'promo_redemptions', 'referrals', 'licenses', 'license_renewals', 'deployments', 'deployment_jobs',
    'deployment_env_values', 'resource_metrics', 'support_tickets', 'support_messages', 'broadcasts']
  loop
    execute format(
      'create policy %I on %I for all to vault_worker using (true) with check (true)',
      t || '_worker_all', t);
  end loop;
end $$;

-- Customers
create policy customers_select on customers for select to vault_api
  using (telegram_id = app_telegram_id() or is_platform_staff());
create policy customers_self_insert on customers for insert to vault_api
  with check (telegram_id = app_telegram_id());
create policy customers_self_update on customers for update to vault_api
  using (telegram_id = app_telegram_id()) with check (telegram_id = app_telegram_id());

-- Staff and owner tables
create policy admins_staff_select on admins for select to vault_api using (is_platform_staff());
create policy admins_owner_write on admins for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy platform_settings_staff_select on platform_settings for select to vault_api
  using (is_platform_staff());
create policy platform_settings_owner_write on platform_settings for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy audit_logs_staff_select on audit_logs for select to vault_api using (is_platform_staff());
create policy audit_logs_insert on audit_logs for insert to vault_api, vault_worker with check (true);

create policy template_reviews_staff_select on template_reviews for select to vault_api
  using (is_platform_staff());
create policy template_reviews_owner_write on template_reviews for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy payment_events_staff_select on payment_events for select to vault_api
  using (is_platform_staff());
create policy payment_events_api_insert on payment_events for insert to vault_api
  with check (true);

create policy capacity_reservations_staff_select on capacity_reservations for select to vault_api
  using (is_platform_staff());
create policy capacity_reservations_staff_write on capacity_reservations for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy broadcasts_staff_all on broadcasts for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy promo_codes_staff_select on promo_codes for select to vault_api using (is_platform_staff());
create policy promo_codes_owner_write on promo_codes for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

-- Catalog: enabled items are public to bot users; drafts are staff-only.
create policy templates_read on templates for select to vault_api
  using (is_enabled or is_platform_staff());
create policy templates_owner_write on templates for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy template_env_fields_read on template_env_fields for select to vault_api
  using (exists (select 1 from templates t where t.id = template_id and t.is_enabled)
         or is_platform_staff());
create policy template_env_fields_owner_write on template_env_fields for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy template_versions_read on template_versions for select to vault_api
  using ((status = 'published' and exists (select 1 from templates t
                                           where t.id = template_id and t.is_enabled))
         or is_platform_staff());
create policy template_versions_owner_write on template_versions for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy hosting_plans_read on hosting_plans for select to vault_api
  using (is_enabled or is_platform_staff());
create policy hosting_plans_owner_write on hosting_plans for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

create policy plan_durations_read on plan_durations for select to vault_api
  using (is_enabled or is_platform_staff());
create policy plan_durations_owner_write on plan_durations for all to vault_api
  using (is_platform_owner()) with check (is_platform_owner());

-- Purchases and payments
create policy purchases_select on purchases for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy purchases_customer_insert on purchases for insert to vault_api
  with check (customer_id = current_customer_id() and status = 'awaiting_payment');
create policy purchases_staff_write on purchases for update to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy payments_select on payments for select to vault_api
  using (exists (select 1 from purchases p
                 where p.id = purchase_id and p.customer_id = current_customer_id())
         or is_platform_staff());
create policy payments_staff_write on payments for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy refunds_select on refunds for select to vault_api
  using (exists (select 1 from payments pay
                 join purchases p on p.id = pay.purchase_id
                 where pay.id = payment_id and p.customer_id = current_customer_id())
         or is_platform_staff());
create policy refunds_staff_write on refunds for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy promo_redemptions_select on promo_redemptions for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy promo_redemptions_customer_insert on promo_redemptions for insert to vault_api
  with check (customer_id = current_customer_id());
create policy promo_redemptions_staff_write on promo_redemptions for update to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy referrals_select on referrals for select to vault_api
  using (referrer_customer_id = current_customer_id()
         or referee_customer_id = current_customer_id()
         or is_platform_staff());
create policy referrals_referee_insert on referrals for insert to vault_api
  with check (referee_customer_id = current_customer_id());
create policy referrals_staff_write on referrals for update to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

-- Licences, renewals and deployments
create policy licenses_select on licenses for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy licenses_staff_write on licenses for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy license_renewals_select on license_renewals for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy license_renewals_staff_write on license_renewals for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy deployments_select on deployments for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy deployments_staff_write on deployments for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

-- Customers may only queue lifecycle actions on their own deployments. Provisioning,
-- updates, rollbacks and removal are staff or worker actions.
create policy deployment_jobs_select on deployment_jobs for select to vault_api
  using (exists (select 1 from deployments d
                 where d.id = deployment_id and d.customer_id = current_customer_id())
         or is_platform_staff());
create policy deployment_jobs_customer_insert on deployment_jobs for insert to vault_api
  with check (job_type in ('start', 'stop', 'restart', 'health_check')
              and requested_by_customer = current_customer_id()
              and exists (select 1 from deployments d
                          where d.id = deployment_id and d.customer_id = current_customer_id()));
create policy deployment_jobs_staff_write on deployment_jobs for all to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

-- Environment values: customers manage their own, staff can view ciphertext for support.
create policy deployment_env_values_owner on deployment_env_values for all to vault_api
  using (exists (select 1 from deployments d
                 where d.id = deployment_id and d.customer_id = current_customer_id())
         or is_platform_staff())
  with check (exists (select 1 from deployments d
                      where d.id = deployment_id and d.customer_id = current_customer_id())
              or is_platform_staff());

-- Resource metrics: container rows follow deployment ownership; host rows are staff-only.
create policy resource_metrics_select on resource_metrics for select to vault_api
  using (exists (select 1 from deployments d
                 where d.id = deployment_id and d.customer_id = current_customer_id())
         or is_platform_staff());

-- Support
create policy support_tickets_select on support_tickets for select to vault_api
  using (customer_id = current_customer_id() or is_platform_staff());
create policy support_tickets_customer_insert on support_tickets for insert to vault_api
  with check (customer_id = current_customer_id());
create policy support_tickets_staff_write on support_tickets for update to vault_api
  using (is_platform_staff()) with check (is_platform_staff());

create policy support_messages_select on support_messages for select to vault_api
  using (exists (select 1 from support_tickets t
                 where t.id = ticket_id and t.customer_id = current_customer_id())
         or is_platform_staff());
create policy support_messages_customer_insert on support_messages for insert to vault_api
  with check (author_type = 'customer' and exists (
    select 1 from support_tickets t
    where t.id = ticket_id and t.customer_id = current_customer_id()));
create policy support_messages_staff_insert on support_messages for insert to vault_api
  with check (author_type in ('admin', 'system') and is_platform_staff());

-- Schema history is not readable through the application roles.
create policy schema_migrations_none on schema_migrations for all to vault_api, vault_worker
  using (false) with check (false);
