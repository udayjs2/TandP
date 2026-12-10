-- migration_92.sql — v134: Retail module (scan-to-sell school uniforms, invoice with UPI QR, payment received -> revenue).
-- Run after migration_91.sql. Safe to run twice.

create or replace function retail_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales'))
$$;

create table if not exists retail_settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'T&P Textiles — Retail',
  address text default 'Chintavaram Village, Chillakur Mandal, Nellore District, AP 524412',
  phone text default '7416216691',
  gst_number text,
  upi_id text not null default 'paytmqr5d4wiq@ptys',
  payee_name text not null default 'ROYAL DINIYS',
  default_gst numeric not null default 0,
  footer_note text default 'Thank you for shopping with us.'
);
insert into retail_settings (id) values (1) on conflict (id) do nothing;

create sequence if not exists retail_inv_seq;
create table if not exists retail_invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique not null,
  invoice_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  customer_name text,
  customer_phone text,
  subtotal numeric not null default 0,
  gst_amount numeric not null default 0,
  total numeric not null default 0,
  status text not null default 'Unpaid' check (status in ('Unpaid','Paid','Cancelled')),
  payment_mode text,
  payment_ref text,
  paid_amount numeric,
  paid_at timestamptz,
  received_by text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists retail_invoices_date on retail_invoices(invoice_date);
create table if not exists retail_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references retail_invoices(id) on delete cascade,
  kind text not null default 'manual' check (kind in ('order_item','product','manual')),
  order_id uuid references orders(id) on delete set null,
  item_description text,
  size text,
  product_id uuid references own_products(id) on delete set null,
  description text not null,
  qty numeric not null check (qty > 0),
  unit_price numeric not null default 0,
  gst_rate numeric not null default 0,
  line_total numeric not null default 0
);
create index if not exists retail_invoice_lines_inv on retail_invoice_lines(invoice_id);

alter table retail_settings enable row level security;
alter table retail_invoices enable row level security;
alter table retail_invoice_lines enable row level security;
drop policy if exists retail_settings_read on retail_settings;
create policy retail_settings_read on retail_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists retail_invoices_read on retail_invoices;
create policy retail_invoices_read on retail_invoices for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists retail_lines_read on retail_invoice_lines;
create policy retail_lines_read on retail_invoice_lines for select to authenticated using (retail_user() or is_finance_admin());
do $$ begin alter publication supabase_realtime add table retail_invoices; exception when others then null; end $$;

create or replace function retail_save_settings(p_shop text, p_address text, p_phone text, p_gst text, p_upi text, p_payee text, p_default_gst numeric, p_footer text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Only the Admin / Finance can change retail settings.'); end if;
  if coalesce(btrim(p_upi), '') = '' then return jsonb_build_object('ok', false, 'error', 'UPI ID is required.'); end if;
  update retail_settings set shop_name = coalesce(nullif(btrim(p_shop), ''), shop_name), address = p_address, phone = p_phone, gst_number = nullif(btrim(coalesce(p_gst, '')), ''),
         upi_id = btrim(p_upi), payee_name = coalesce(nullif(btrim(p_payee), ''), payee_name), default_gst = coalesce(p_default_gst, 0), footer_note = p_footer where id = 1;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_save_settings(text, text, text, text, text, text, numeric, text) to authenticated;

-- p_lines: [{kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate}]
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'Scan or add at least one item.'); end if;
  select name into who from profiles where id = auth.uid();
  num := 'RINV/' || to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY') || '/' || lpad(nextval('retail_inv_seq')::text, 5, '0');
  insert into retail_invoices (number, customer_name, customer_phone, notes, created_by, created_by_name)
  values (num, nullif(btrim(coalesce(p_customer, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), p_notes, auth.uid(), who) returning * into inv;
  for l in select * from jsonb_array_elements(p_lines) loop
    q := coalesce(nullif(l->>'qty', '')::numeric, 0); pr := coalesce(nullif(l->>'unit_price', '')::numeric, 0); g := coalesce(nullif(l->>'gst_rate', '')::numeric, 0);
    if q <= 0 then continue; end if;
    lt := round(q * pr, 2); sub := sub + lt; gst := gst + round(lt * g / 100, 2); n := n + 1;
    pid := nullif(l->>'product_id', '')::uuid;
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
    -- stock out: finished goods (order items) or own products
    if coalesce(l->>'kind', '') = 'order_item' and nullif(l->>'order_id', '') is not null and coalesce(l->>'item_description', '') <> '' then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
      values ((l->>'order_id')::uuid, l->>'item_description', 'out', q, 'scan', 'retail:' || inv.id::text, nullif(l->>'size', ''), auth.uid());
    elsif pid is not null then
      select stock_qty into cur from own_products where id = pid for update;
      if cur is not null then
        update own_products set stock_qty = greatest(0, stock_qty - q) where id = pid;
        insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (pid, -q, 'sale', null, 'retail:' || inv.id::text, auth.uid());
      end if;
    end if;
  end loop;
  if n = 0 then raise exception 'No valid items.'; end if;
  update retail_invoices set subtotal = sub, gst_amount = gst, total = sub + gst where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', sub + gst);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text) to authenticated;

create or replace function retail_mark_paid(p_id uuid, p_mode text, p_ref text default null, p_amount numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; who text;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  if inv.status <> 'Unpaid' then return jsonb_build_object('ok', false, 'error', 'This invoice is already ' || lower(inv.status) || '.'); end if;
  select name into who from profiles where id = auth.uid();
  update retail_invoices set status = 'Paid', payment_mode = coalesce(nullif(btrim(coalesce(p_mode, '')), ''), 'UPI'), payment_ref = nullif(btrim(coalesce(p_ref, '')), ''),
         paid_amount = coalesce(p_amount, inv.total), paid_at = now(), received_by = who where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_mark_paid(uuid, text, text, numeric) to authenticated;

-- cancel an invoice and put the stock back (Admin only once it has been paid)
create or replace function retail_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; l record;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  if inv.status = 'Cancelled' then return jsonb_build_object('ok', true); end if;
  if inv.status = 'Paid' and not is_admin() then return jsonb_build_object('ok', false, 'error', 'Only the Admin can cancel a paid invoice.'); end if;
  delete from finished_goods_log where note = 'retail:' || p_id::text;
  for l in select product_id, qty from retail_invoice_lines where invoice_id = p_id and product_id is not null and kind = 'product' loop
    update own_products set stock_qty = stock_qty + l.qty where id = l.product_id;
    insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (l.product_id, l.qty, 'adjust', null, 'retail cancel:' || p_id::text, auth.uid());
  end loop;
  update retail_invoices set status = 'Cancelled' where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_cancel(uuid) to authenticated;
