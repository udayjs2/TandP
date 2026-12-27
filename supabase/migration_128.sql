-- migration_128.sql — v203: Rate cards (standard + customer-specific), production cost sheet, agreement priced from measurements.
-- Run after migration_127.sql. Safe to run twice.

create table if not exists rate_cards (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'standard' check (kind in ('standard','customer')),
  customer_id uuid references sales_customers(id) on delete set null,
  customer_name text,
  valid_from date,
  valid_to date,
  gst_percent numeric check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  notes text,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz default now()
);

create table if not exists rate_card_items (
  id uuid primary key default gen_random_uuid(),
  rate_card_id uuid not null references rate_cards(id) on delete cascade,
  category text not null,
  description text not null default '',
  unit text not null default 'set',
  rate numeric not null default 0 check (rate >= 0),
  moq int,
  extra_charges numeric not null default 0,
  extra_note text,
  bulk_tiers jsonb not null default '[]'::jsonb,   -- [{min_qty, rate}]
  class_from int,                                   -- 0 = pre-primary (LKG/UKG/Nursery), 1..12 = class number
  class_to int,
  sort_no int not null default 0,
  created_at timestamptz default now()
);
create index if not exists rate_card_items_card on rate_card_items(rate_card_id);

-- cost sheet: only admin / finance / gm / pm can see or change it (sales never reads this table)
create table if not exists rate_card_item_costs (
  item_id uuid primary key references rate_card_items(id) on delete cascade,
  fabric numeric not null default 0,
  stitching numeric not null default 0,
  printing numeric not null default 0,
  labour numeric not null default 0,
  overhead numeric not null default 0,
  note text,
  updated_at timestamptz default now()
);

alter table rate_cards enable row level security;
alter table rate_card_items enable row level security;
alter table rate_card_item_costs enable row level security;

drop policy if exists rate_cards_select on rate_cards;
drop policy if exists rate_cards_write on rate_cards;
create policy rate_cards_select on rate_cards for select using (my_role() in ('admin','hr','gm','pm','sales_manager','sales','finance'));
create policy rate_cards_write on rate_cards for all using (is_sales_manager()) with check (is_sales_manager());

drop policy if exists rate_card_items_select on rate_card_items;
drop policy if exists rate_card_items_write on rate_card_items;
create policy rate_card_items_select on rate_card_items for select using (my_role() in ('admin','hr','gm','pm','sales_manager','sales','finance'));
create policy rate_card_items_write on rate_card_items for all using (is_sales_manager()) with check (is_sales_manager());

drop policy if exists rate_card_costs_all on rate_card_item_costs;
create policy rate_card_costs_all on rate_card_item_costs for all
  using (my_role() in ('admin','finance','gm','pm')) with check (my_role() in ('admin','finance','gm','pm'));

revoke all on rate_cards, rate_card_items, rate_card_item_costs from anon;
grant select, insert, update, delete on rate_cards, rate_card_items, rate_card_item_costs to authenticated;

-- agreement: priced lines built from the measurement counts x rate card
alter table order_agreements add column if not exists rate_card_id uuid references rate_cards(id) on delete set null;
alter table order_agreements add column if not exists rate_lines jsonb not null default '[]'::jsonb;  -- [{label, qty, rate, class_from, class_to, source}]
alter table order_agreements add column if not exists show_spec boolean not null default true;

create or replace function agreement_order_value(p_order uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o orders%rowtype; a order_agreements%rowtype; total numeric := 0; it jsonb; rate numeric;
begin
  select * into o from orders where id = p_order;
  if not found then return 0; end if;
  select * into a from order_agreements where order_id = p_order order by created_at desc limit 1;
  if not found then return 0; end if;
  if jsonb_array_length(coalesce(a.rate_lines, '[]'::jsonb)) > 0 then
    select coalesce(sum(coalesce(nullif(r->>'qty','')::numeric,0) * coalesce(nullif(r->>'rate','')::numeric,0)), 0)
      into total from jsonb_array_elements(a.rate_lines) r;
    return round(total, 2);
  end if;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    select coalesce(nullif(r->>'rate','')::numeric, 0) into rate
      from jsonb_array_elements(coalesce(a.item_rates, '[]'::jsonb)) r where r->>'description' = it->>'description' limit 1;
    total := total + coalesce(nullif(it->>'quantity','')::numeric, 0) * coalesce(rate, 0);
  end loop;
  return round(total, 2);
end $$;

-- customer agreement page: priced lines (when used) + the product design (spec only, no photos)
create or replace function public_agreement(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o record; a record; sp jsonb;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  select * into a from order_agreements where order_id = o.id order by created_at desc limit 1;
  select spec into sp from order_specs where order_id = o.id;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name, 'order_date', o.order_date,
    'due_date', o.due_date, 'agreement_status', o.agreement_status, 'responded_at', o.agreement_responded_at,
    'responder', o.agreement_responder,
    'items', case when a.id is not null and jsonb_array_length(coalesce(a.rate_lines,'[]'::jsonb)) > 0 then
      (select coalesce(json_agg(json_build_object(
          'description', r->>'label', 'quantity', nullif(r->>'qty','')::numeric, 'rate', nullif(r->>'rate','')::numeric
        )), '[]'::json) from jsonb_array_elements(a.rate_lines) r)
      else
      (select coalesce(json_agg(json_build_object(
        'description', it->>'description', 'quantity', (it->>'quantity')::numeric,
        'rate', (select (r->>'rate')::numeric from jsonb_array_elements(coalesce(a.item_rates,'[]'::jsonb)) r where r->>'description' = it->>'description' limit 1)
      )), '[]'::json) from jsonb_array_elements(o.items) it) end,
    'spec', case when a.id is not null and coalesce(a.show_spec, true) then sp else null end,
    'terms', case when a.id is null then null else json_build_object(
        'gst_percent', a.gst_percent, 'advance_pct', a.advance_pct, 'before_dispatch_pct', a.before_dispatch_pct,
        'balance_pct', a.balance_pct, 'balance_days', a.balance_days, 'transportation', a.transportation,
        'unclaimed_goods_days', a.unclaimed_goods_days) end
  );
end $$;
grant execute on function public_agreement(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
