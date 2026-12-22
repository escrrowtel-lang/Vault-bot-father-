-- 0006: initial hosting plans and duration rows. Plans are editable in the Owner Panel.
-- No prices are seeded and every duration starts disabled, so nothing can be sold until
-- the owner sets prices and enables the duration.

insert into hosting_plans (slug, name, description, is_custom, cpu_cores, memory_mb, storage_mb, sort_order) values
  ('starter',    'Starter',    'Entry plan for small bots',       false, 0.25,  256,  1024, 10),
  ('basic',      'Basic',      'Light workloads',                 false, 0.50,  512,  2048, 20),
  ('standard',   'Standard',   'General-purpose bots',            false, 1.00, 2048,  5120, 30),
  ('pro',        'Pro',        'Busy bots and small services',    false, 2.00, 4096, 10240, 40),
  ('business',   'Business',   'Heavier production workloads',    false, 3.00, 6144, 20480, 50),
  ('premium',    'Premium',    'Largest standard allocation',     false, 4.00, 8192, 30720, 60),
  ('enterprise', 'Enterprise', 'Custom resources, quoted per deal', true,  null,  null,  null, 70)
on conflict (slug) do nothing;

insert into plan_durations (plan_id, duration_code)
select p.id, d.code
from hosting_plans p
cross join (values ('15d'), ('1m'), ('3m'), ('6m'), ('1y'), ('lifetime')) as d(code)
on conflict (plan_id, duration_code) do nothing;
