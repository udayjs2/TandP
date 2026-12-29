-- migration_134.sql — v213: who an order's measurements are for (school / organization / cricket team) + cricket garments.
-- Run after migration_133.sql. Safe to run twice.

-- 1) the type of customer an order's measurement list is for (no row = school, as before)
create table if not exists measurement_order_kind (
  order_id uuid primary key references orders(id) on delete cascade,
  kind text not null default 'school' check (kind in ('school', 'organization', 'cricket')),
  updated_by text,
  updated_at timestamptz default now()
);
alter table measurement_order_kind enable row level security;
drop policy if exists "measurement_order_kind_select" on measurement_order_kind;
drop policy if exists "measurement_order_kind_insert" on measurement_order_kind;
drop policy if exists "measurement_order_kind_update" on measurement_order_kind;
drop policy if exists "measurement_order_kind_delete" on measurement_order_kind;
create policy "measurement_order_kind_select" on measurement_order_kind for select using (can_measure());
create policy "measurement_order_kind_insert" on measurement_order_kind for insert with check (can_measure());
create policy "measurement_order_kind_update" on measurement_order_kind for update using (can_measure());
create policy "measurement_order_kind_delete" on measurement_order_kind for delete using (can_measure());
revoke all on measurement_order_kind from anon;

-- 2) garments for cricket teams (the team sheet has Jersey Size and Lower Size)
insert into measurement_items (name, fields, sort_no) values
  ('Jersey', array['Length','Chest','Shoulder','Sleeve'], 70),
  ('Lower',  array['Waist','Length'], 80)
on conflict (name) do nothing;

-- 3) customer link: also tell the page what kind of list this is (labels and template columns follow it)
create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'kind', coalesce((select k.kind from measurement_order_kind k where k.order_id = o.id), 'school'),
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'selected', (select coalesce(json_agg(x.item order by x.item), '[]'::json) from measurement_order_items x where x.order_id = o.id),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no, 'remarks', s.notes,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
revoke execute on function public_order_measurements(text, text) from public;
grant execute on function public_order_measurements(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
