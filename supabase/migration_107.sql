-- migration_107.sql — v157
-- 1. Actual cost now includes the cutting team (Cutting Master + cutters): each day's salary of the cutting team (everyone not marked
--    absent) is shared between the orders cut that day in proportion to pieces cut. It is part of "manpower" (labour) everywhere.
-- 2. Price estimate (CRM & Sales): fabric rates, cost settings (transport, electricity, elastic, collar & cuffs, design/sublimation, stitching,
--    profit %, bargain %), saved estimates, and estimate_data() which gives sales people the rates without exposing purchase records.
-- Run after migration_106.sql. Safe to run twice.

-- ============================================================ 1. actual cost incl. cutting team
create or replace function order_actual_cost_internal(p_order uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare fabric json; mats json; other json; crew json; stocked json; cutters json;
        t_fabric numeric; t_mats numeric; t_other numeric; t_transport numeric; t_crew numeric; t_cut numeric; unpriced int;
begin

  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into fabric, t_fabric from (
    select u.created_at::date as cut_date, f.fabric_type, f.color, u.kg_used, u.meters_used,
           coalesce(u.price_per_kg, f.price_per_kg) as price_per_kg, coalesce(u.price_per_meter, f.price_per_meter) as price_per_meter,
           coalesce(u.kg_used,0) * coalesce(u.price_per_kg, f.price_per_kg, 0)
             + coalesce(u.meters_used,0) * coalesce(u.price_per_meter, f.price_per_meter, 0) as cost
    from fabric_usage u left join inventory_fabric f on f.id = u.fabric_id
    where u.order_id = p_order and u.restored = false) x;

  select coalesce(json_agg(x order by x.used_on), '[]'::json), coalesce(sum(x.cost), 0) into mats, t_mats from (
    select m.used_on, m.item_name, m.category, m.unit, m.quantity, m.unit_price, m.quantity * coalesce(m.unit_price, 0) as cost
    from order_material_usage m where m.order_id = p_order and not m.returned) x;

  select coalesce(json_agg(x order by x.expense_date), '[]'::json), coalesce(sum(x.amount), 0),
         coalesce(sum(x.amount) filter (where x.category = 'Transport'), 0) into other, t_other, t_transport from (
    select e.expense_date, e.category, e.item, e.vendor, e.amount from expenditures e
    where e.linked_order_id = p_order and e.category <> 'Salary'
      and not exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x), '[]'::json) into stocked from (
    select e.expense_date, e.item, e.amount from expenditures e
    where e.linked_order_id = p_order
      and exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x order by x.work_date, x.name), '[]'::json), coalesce(sum(x.cost), 0) into crew, t_crew from (
    select e.name, l.work_date,
           round((coalesce(e.base_salary,0) / extract(day from (date_trunc('month', l.work_date) + interval '1 month - 1 day')))
                 / (select count(distinct l2.order_id) from order_labor l2 where l2.employee_id = l.employee_id and l2.work_date = l.work_date), 2) as cost
    from order_labor l join employees e on e.id = l.employee_id where l.order_id = p_order) x;

  -- cutting team (Cutting Master + cutters): the day's salary of everyone not marked absent, shared between the orders cut that day by pieces cut
  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into cutters, t_cut from (
    select d.cut_date, d.pieces as pieces_cut, d.day_pieces, t.team_cost as team_day_cost, t.members,
           round(t.team_cost * d.pieces / nullif(d.day_pieces, 0), 2) as cost
    from (
      select ce.cut_date,
             sum(case when ce.order_id = p_order then ce.pcs else 0 end) as pieces,
             sum(ce.pcs) as day_pieces
        from (select e2.order_id, e2.cut_date, (select coalesce(sum(nullif(v.value, '')::numeric), 0) from jsonb_each_text(e2.sizes) v) as pcs
                from cutting_entries e2 where e2.status <> 'Rejected') ce
       where ce.cut_date in (select e3.cut_date from cutting_entries e3 where e3.order_id = p_order and e3.status <> 'Rejected')
       group by ce.cut_date) d
    cross join lateral (
      select coalesce(sum(coalesce(m.base_salary, 0) / extract(day from (date_trunc('month', d.cut_date) + interval '1 month - 1 day'))), 0) as team_cost,
             count(*) as members
        from employees m
       where m.role in ('Cutting Master', 'Cutter') and coalesce(m.status, 'Active') = 'Active'
         and not exists (select 1 from attendance a where a.employee_id = m.id and a.date = d.cut_date and a.status ilike 'absent%')) t
    where d.pieces > 0) x;
  t_crew := t_crew + t_cut;

  select (select count(*) from json_array_elements(fabric) r where coalesce((r->>'cost')::numeric,0) = 0)
       + (select count(*) from json_array_elements(mats) r where coalesce((r->>'unit_price')::numeric,0) = 0) into unpriced;

  return json_build_object('fabric', fabric, 'materials', mats, 'other', other, 'stock_purchases', stocked, 'crew', crew, 'cutting_team', cutters,
    'totals', json_build_object('fabric', t_fabric, 'materials', t_mats, 'other', t_other, 'transport', t_transport, 'manpower', t_crew, 'cutting', t_cut,
                                'total', t_fabric + t_mats + t_other + t_crew),
    'unpriced_lines', unpriced);
end $$;
grant execute on function order_actual_cost_internal(uuid) to service_role;
revoke execute on function order_actual_cost_internal(uuid) from public, anon, authenticated;
grant execute on function order_actual_cost_internal(uuid) to service_role;

-- ============================================================ 2. price estimate
create table if not exists estimate_settings (
  id int primary key default 1 check (id = 1),
  transport numeric not null default 0,        -- Rs per piece
  electricity numeric not null default 0,      -- Rs per piece
  elastic numeric not null default 0,          -- Rs per pant / skirt
  collar_cuff numeric not null default 0,      -- Rs per T-shirt
  design_extra numeric not null default 70,    -- Rs per piece for a design
  sublimation_extra numeric not null default 70,
  labour_tshirt numeric not null default 0,    -- stitching & finishing, Rs per piece
  labour_pant numeric not null default 0,
  labour_skirt numeric not null default 0,
  kg_tshirt numeric not null default 0.2, kg_pant numeric not null default 0.3, kg_skirt numeric not null default 0.25,   -- fabric per piece (kg)
  m_tshirt numeric not null default 0.75, m_pant numeric not null default 1.1, m_skirt numeric not null default 0.9,        -- fabric per piece (metres)
  profit_pct numeric not null default 30,
  bargain_pct numeric not null default 20,
  updated_at timestamptz default now(), updated_by text
);
insert into estimate_settings (id) values (1) on conflict do nothing;
alter table estimate_settings enable row level security;
drop policy if exists estimate_settings_manage on estimate_settings;
create policy estimate_settings_manage on estimate_settings for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm')) with check (my_role() in ('admin', 'finance', 'gm', 'pm'));

-- fabric types with a cost, typed in by hand (rate per kg or per metre); overrides the inventory / purchase rate when fabric_id is set
create table if not exists fabric_rates (
  id uuid primary key default gen_random_uuid(),
  fabric_id uuid references inventory_fabric(id) on delete cascade,
  name text not null,
  unit text not null default 'kg' check (unit in ('kg', 'm')),
  rate numeric not null default 0,
  note text,
  updated_at timestamptz default now(), updated_by text
);
alter table fabric_rates enable row level security;
drop policy if exists fabric_rates_manage on fabric_rates;
create policy fabric_rates_manage on fabric_rates for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm')) with check (my_role() in ('admin', 'finance', 'gm', 'pm'));

create table if not exists price_estimates (
  id uuid primary key default gen_random_uuid(),
  customer text, note text,
  lines jsonb not null default '[]',
  totals jsonb not null default '{}',
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now()
);
alter table price_estimates enable row level security;
drop policy if exists price_estimates_select on price_estimates;
create policy price_estimates_select on price_estimates for select
  using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales_manager') or (my_role() = 'sales' and created_by = auth.uid()));
drop policy if exists price_estimates_insert on price_estimates;
create policy price_estimates_insert on price_estimates for insert
  with check (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));
drop policy if exists price_estimates_delete on price_estimates;
create policy price_estimates_delete on price_estimates for delete
  using (my_role() in ('admin', 'sales_manager') or created_by = auth.uid());

-- rates + settings for the estimator. Fabric rate = hand-typed rate, else the price on the fabric in Inventory, else the latest purchase rate.
create or replace function estimate_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from estimate_settings s where id = 1),
    'fabrics', coalesce((
      select jsonb_agg(r order by r->>'label') from (
        select jsonb_build_object(
          'key', 'inv-' || f.id, 'fabric_id', f.id, 'rate_id', fr.id,
          'label', f.fabric_type || coalesce(' - ' || nullif(f.color, ''), '') || coalesce(' (' || f.weight_gsm::text || ' GSM)', ''),
          'unit', case when fr.id is not null then fr.unit when coalesce(f.price_per_kg, 0) > 0 then 'kg' when coalesce(f.price_per_meter, 0) > 0 then 'm'
                       when coalesce(pr.kg_rate, 0) > 0 then 'kg' when coalesce(pr.m_rate, 0) > 0 then 'm' else 'kg' end,
          'rate', coalesce(case when fr.id is not null then fr.rate end,
                           nullif(f.price_per_kg, 0), nullif(f.price_per_meter, 0), nullif(pr.kg_rate, 0), nullif(pr.m_rate, 0), 0),
          'source', case when fr.id is not null then 'typed' when coalesce(f.price_per_kg, f.price_per_meter, 0) > 0 then 'inventory'
                         when coalesce(pr.kg_rate, pr.m_rate, 0) > 0 then 'purchase' else 'none' end,
          'stock_kg', f.stock_kg, 'stock_m', f.stock_meters) as r
          from inventory_fabric f
          left join lateral (select * from fabric_rates x where x.fabric_id = f.id order by x.updated_at desc limit 1) fr on true
          left join lateral (select round(r1.amount / nullif(r1.kg, 0), 2) as kg_rate, round(r1.amount / nullif(r1.meters, 0), 2) as m_rate
                               from fabric_receipts r1 where r1.fabric_id = f.id and coalesce(r1.amount, 0) > 0 order by r1.received_on desc nulls last, r1.created_at desc limit 1) pr on true
        union all
        select jsonb_build_object('key', 'rate-' || x.id, 'fabric_id', null, 'rate_id', x.id, 'label', x.name, 'unit', x.unit, 'rate', x.rate, 'source', 'typed', 'stock_kg', null, 'stock_m', null)
          from fabric_rates x where x.fabric_id is null) t), '[]'::jsonb));
end $$;
grant execute on function estimate_data() to authenticated;
