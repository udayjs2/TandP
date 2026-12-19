-- v161: price estimate — costs per garment (from the cost sheets), swatch-book fabrics with colours, shorts, edit / delete estimates.
-- Run after migration_109.sql. Safe to re-run.

alter table estimate_settings add column if not exists garment_costs jsonb;
alter table estimate_settings add column if not exists kg_short numeric not null default 0.25;
alter table estimate_settings add column if not exists m_short numeric not null default 0.8;

-- Rs per piece, per garment (T-shirt, pant, short, skirt). Values from the Mars / Locosto T-shirt and Superpoly pant cost sheets;
-- short and skirt start from the pant values — edit them in Inventory & Procurement -> Estimate Rates.
update estimate_settings set garment_costs = jsonb_build_object(
  'tshirt', jsonb_build_object('stitching', 60, 'printing', 9, 'elastic', 0, 'drawcord', 0, 'collar_cuff', 20, 'accessories', 0, 'electricity', 3, 'transport', 2),
  'pant',   jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 2, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3),
  'short',  jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 2, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3),
  'skirt',  jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 0, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3))
 where id = 1 and garment_costs is null;

-- fabrics from the vendors' swatch books: name, colours available, and either a rate per kg / m or a fixed fabric cost per piece for a garment
create table if not exists estimate_fabrics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vendor text,
  unit text not null default 'kg' check (unit in ('kg', 'm')),
  rate numeric not null default 0,
  colors text[] not null default '{}',
  piece_cost jsonb not null default '{}',          -- fixed fabric cost per piece, e.g. {"tshirt": 53, "pant": 63}
  note text,
  created_at timestamptz default now(), updated_at timestamptz default now(), updated_by text
);
alter table estimate_fabrics enable row level security;
drop policy if exists estimate_fabrics_select on estimate_fabrics;
create policy estimate_fabrics_select on estimate_fabrics for select using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));
drop policy if exists estimate_fabrics_write on estimate_fabrics;
create policy estimate_fabrics_write on estimate_fabrics for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager')) with check (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));

insert into estimate_fabrics (name, unit, piece_cost, note)
select v.name, 'kg', v.pc, 'from the cost sheet' from (values
  ('Mars', '{"tshirt": 53}'::jsonb), ('Locosto', '{"tshirt": 46}'::jsonb), ('Superpoly', '{"pant": 63}'::jsonb)) as v(name, pc)
where not exists (select 1 from estimate_fabrics);

-- estimates: the person who saves it owns it; owner or managers can edit / delete
alter table price_estimates alter column created_by set default auth.uid();
drop policy if exists price_estimates_update on price_estimates;
create policy price_estimates_update on price_estimates for update
  using (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid())
  with check (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid());
drop policy if exists price_estimates_delete on price_estimates;
create policy price_estimates_delete on price_estimates for delete
  using (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid());
alter table price_estimates add column if not exists updated_at timestamptz;

-- estimate_data now also lists the swatch-book fabrics (with colours and fixed per-piece costs)
create or replace function estimate_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_old jsonb;
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from estimate_settings s where id = 1),
    'fabrics', coalesce((
      select jsonb_agg(r order by r->>'label') from (
        select jsonb_build_object('key', 'sw-' || x.id, 'fabric_id', null, 'rate_id', null, 'sw_id', x.id,
                 'label', x.name || coalesce(' (' || nullif(x.vendor, '') || ')', ''), 'name', x.name, 'vendor', x.vendor,
                 'unit', x.unit, 'rate', x.rate, 'source', 'swatch', 'colors', to_jsonb(x.colors), 'piece_cost', x.piece_cost,
                 'stock_kg', null, 'stock_m', null) as r
          from estimate_fabrics x
        union all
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
