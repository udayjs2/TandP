-- migration_133.sql — v208: standard measurement chart (garment + size -> measurements) and the garments chosen per order.
-- Run after migration_132.sql. Safe to run twice.

-- 1) the chart: e.g. T-Shirt, size 24 -> {"Length":"17","Shoulder":"13","Chest":"27"}
create table if not exists measurement_size_chart (
  garment text not null references measurement_items(name) on update cascade on delete cascade,
  size text not null,
  m jsonb not null default '{}'::jsonb,
  sort_no int not null default 100,
  updated_by text,
  updated_at timestamptz default now(),
  primary key (garment, size)
);

-- 2) which garments an order uses (no rows = all garments, as before)
create table if not exists measurement_order_items (
  order_id uuid not null references orders(id) on delete cascade,
  item text not null references measurement_items(name) on update cascade on delete cascade,
  primary key (order_id, item)
);

alter table measurement_size_chart enable row level security;
alter table measurement_order_items enable row level security;
do $$ declare t text; begin
  foreach t in array array['measurement_size_chart','measurement_order_items'] loop
    execute format('drop policy if exists "%1$s_select" on %1$s', t);
    execute format('drop policy if exists "%1$s_insert" on %1$s', t);
    execute format('drop policy if exists "%1$s_update" on %1$s', t);
    execute format('drop policy if exists "%1$s_delete" on %1$s', t);
    execute format('create policy "%1$s_select" on %1$s for select using (can_measure())', t);
    execute format('create policy "%1$s_insert" on %1$s for insert with check (can_measure())', t);
    execute format('create policy "%1$s_update" on %1$s for update using (can_measure())', t);
    execute format('create policy "%1$s_delete" on %1$s for delete using (can_measure())', t);
  end loop;
end $$;
revoke all on measurement_size_chart from anon;
revoke all on measurement_order_items from anon;

-- 3) the customer sheet: still returns every garment (so older sheets keep importing) plus which ones this order uses
create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'selected', (select coalesce(json_agg(x.item order by x.item), '[]'::json) from measurement_order_items x where x.order_id = o.id),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no, 'remarks', s.notes,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
grant execute on function public_order_measurements(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
