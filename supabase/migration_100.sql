-- migration_100.sql — v145: T&P Kids — own kids-wear catalogue (images, sizes, counts, prices), per-size barcodes, stock in Inventory, sold through Retail.
-- Run after migration_99.sql. Safe to run twice.

create or replace function kids_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales','cutting_master','tl'))
$$;
create or replace function kids_manager() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager'))
$$;

create sequence if not exists kids_dress_seq;
create table if not exists kids_dresses (
  id uuid primary key default gen_random_uuid(),
  dress_no int not null unique default nextval('kids_dress_seq'),
  name text not null,
  description text,
  price numeric not null default 0,            -- selling price before GST (a size can override it)
  gst_rate numeric,                            -- null = use the Retail default GST %
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists kids_dress_images (
  id uuid primary key default gen_random_uuid(),
  dress_id uuid not null references kids_dresses(id) on delete cascade,
  url text not null,                           -- shown on the page (a /kids/... file or a public storage URL)
  storage_path text,                           -- set when the file was uploaded to storage (so Delete removes it)
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists kids_dress_images_dress on kids_dress_images(dress_id, sort_order);
create table if not exists kids_dress_sizes (
  id uuid primary key default gen_random_uuid(),
  dress_id uuid not null references kids_dresses(id) on delete cascade,
  size text not null,
  size_no int,
  qty int not null default 0 check (qty >= 0),
  price numeric,                               -- null = same as the dress price
  barcode text unique,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (dress_id, size)
);
create table if not exists kids_stock_log (
  id uuid primary key default gen_random_uuid(),
  size_id uuid references kids_dress_sizes(id) on delete set null,
  dress_name text, size text,
  change int not null,
  balance int,
  reason text not null default 'edit',         -- initial | edit | sale | cancel
  invoice_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table retail_invoice_lines add column if not exists kids_size_id uuid references kids_dress_sizes(id) on delete set null;
alter table retail_invoice_lines drop constraint if exists retail_invoice_lines_kind_check;
alter table retail_invoice_lines add constraint retail_invoice_lines_kind_check check (kind in ('order_item','product','manual','kids'));

-- barcode: KD + dress number + - + size number, e.g. KD005-3 (short, so it prints big enough to scan)
create or replace function trg_kids_size_barcode() returns trigger
language plpgsql security definer set search_path = public as $$
declare dn int;
begin
  if new.size_no is null then new.size_no := coalesce((select max(size_no) from kids_dress_sizes where dress_id = new.dress_id), 0) + 1; end if;
  if new.barcode is null or btrim(new.barcode) = '' then
    select dress_no into dn from kids_dresses where id = new.dress_id;
    new.barcode := 'KD' || lpad(dn::text, 3, '0') || '-' || new.size_no;
  end if;
  new.barcode := upper(btrim(new.barcode));
  return new;
end $$;
drop trigger if exists kids_size_barcode on kids_dress_sizes;
create trigger kids_size_barcode before insert or update of barcode on kids_dress_sizes for each row execute function trg_kids_size_barcode();

-- every change of a count is written to the stock log (reason comes from the caller, default 'edit')
create or replace function trg_kids_size_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text; why text := coalesce(nullif(current_setting('app.kids_reason', true), ''), 'edit'); inv uuid := nullif(current_setting('app.kids_invoice', true), '')::uuid;
begin
  select name into nm from kids_dresses where id = new.dress_id;
  if tg_op = 'INSERT' then
    if new.qty <> 0 then insert into kids_stock_log (size_id, dress_name, size, change, balance, reason, created_by) values (new.id, nm, new.size, new.qty, new.qty, case when why = 'edit' then 'initial' else why end, auth.uid()); end if;
  elsif new.qty <> old.qty then
    insert into kids_stock_log (size_id, dress_name, size, change, balance, reason, invoice_id, created_by) values (new.id, nm, new.size, new.qty - old.qty, new.qty, why, inv, auth.uid());
  end if;
  return null;
end $$;
drop trigger if exists kids_size_log on kids_dress_sizes;
create trigger kids_size_log after insert or update of qty on kids_dress_sizes for each row execute function trg_kids_size_log();

alter table kids_dresses enable row level security;
alter table kids_dress_images enable row level security;
alter table kids_dress_sizes enable row level security;
alter table kids_stock_log enable row level security;
do $$ declare t text; begin
  foreach t in array array['kids_dresses','kids_dress_images','kids_dress_sizes'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using (kids_user())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('create policy %I on %I for all to authenticated using (kids_manager()) with check (kids_manager())', t || '_write', t);
  end loop;
end $$;
drop policy if exists kids_stock_log_read on kids_stock_log;
create policy kids_stock_log_read on kids_stock_log for select to authenticated using (kids_user());
do $$ begin alter publication supabase_realtime add table kids_dresses; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table kids_dress_images; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table kids_dress_sizes; exception when others then null; end $$;

-- storage bucket for uploaded dress photos (public read so the page and Retail can show them)
do $$ begin
  insert into storage.buckets (id, name, public) values ('kids', 'kids', true) on conflict (id) do update set public = true;
exception when others then raise notice 'storage bucket kids not created: %', sqlerrm; end $$;
do $$ begin
  drop policy if exists kids_obj_insert on storage.objects;
  create policy kids_obj_insert on storage.objects for insert to authenticated with check (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_update on storage.objects;
  create policy kids_obj_update on storage.objects for update to authenticated using (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_delete on storage.objects;
  create policy kids_obj_delete on storage.objects for delete to authenticated using (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_select on storage.objects;
  create policy kids_obj_select on storage.objects for select using (bucket_id = 'kids');
exception when others then raise notice 'storage policies for kids not created: %', sqlerrm; end $$;

-- ===== selling from Retail =====
-- takes qty off a size (never below 0) and logs it against the invoice
create or replace function kids_sell(p_size uuid, p_qty numeric, p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cur int;
begin
  select qty into cur from kids_dress_sizes where id = p_size for update;
  if cur is null then return; end if;
  perform set_config('app.kids_reason', 'sale', true); perform set_config('app.kids_invoice', p_invoice::text, true);
  update kids_dress_sizes set qty = greatest(0, qty - p_qty::int) where id = p_size;
  perform set_config('app.kids_reason', '', true); perform set_config('app.kids_invoice', '', true);
end $$;

create or replace function kids_restore_invoice(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  perform set_config('app.kids_reason', 'cancel', true); perform set_config('app.kids_invoice', p_invoice::text, true);
  for l in select kids_size_id, qty from retail_invoice_lines where invoice_id = p_invoice and kids_size_id is not null loop
    update kids_dress_sizes set qty = qty + l.qty::int where id = l.kids_size_id;
  end loop;
  perform set_config('app.kids_reason', '', true); perform set_config('app.kids_invoice', '', true);
end $$;

-- scan_code: a T&P Kids barcode returns the dress, size, price, stock and photo
do $$
declare d text;
begin
  select pg_get_functiondef('scan_code(text)'::regprocedure) into d;
  if position('kids_dress_sizes' in d) = 0 then
    if position($m$  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$m$ in d) = 0 then raise exception 'scan_code has an unexpected shape'; end if;
    d := replace(d, $m$  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$m$,
$q$  if kids_user() or retail_user() or stock_user() or is_finance_admin() then
    select jsonb_build_object('size_id', s.id, 'dress_id', k.id, 'name', k.name, 'size', s.size, 'barcode', s.barcode, 'qty', s.qty,
             'price', coalesce(s.price, k.price), 'gst_rate', k.gst_rate,
             'image_url', (select i.url from kids_dress_images i where i.dress_id = k.id order by i.sort_order, i.created_at limit 1))
      into it from kids_dress_sizes s join kids_dresses k on k.id = s.dress_id where upper(s.barcode) = c;
    if it is not null then return jsonb_build_object('kind', 'kids', 'kids', it); end if;
  end if;
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$q$);
    execute d;
  end if;
end $$;

-- retail_create_invoice: kind 'kids' lines remember their size and take the count off T&P Kids stock
drop function if exists retail_create_invoice(text, text, jsonb, text, numeric);
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null, p_discount numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid; ksid uuid;
        dp numeric := least(100, greatest(0, coalesce(p_discount, 0))); disc numeric; gst_net numeric; tot numeric;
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
    ksid := case when coalesce(l->>'kind', '') = 'kids' then nullif(l->>'kids_size_id', '')::uuid else null end;
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, kids_size_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, ksid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
    if ksid is not null then
      perform kids_sell(ksid, q, inv.id);
    elsif coalesce(l->>'kind', '') = 'order_item' and nullif(l->>'order_id', '') is not null and coalesce(l->>'item_description', '') <> '' then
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
  disc := round(sub * dp / 100, 2);
  gst_net := round(gst * (1 - dp / 100), 2);
  tot := sub - disc + gst_net;
  update retail_invoices set subtotal = sub, discount_percent = dp, discount_amount = disc, gst_amount = gst_net, total = tot where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', tot);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text, numeric) to authenticated;

-- cancelling a retail invoice puts the T&P Kids pieces back
do $$
declare d text;
begin
  select pg_get_functiondef('retail_cancel(uuid)'::regprocedure) into d;
  if position('kids_restore_invoice' in d) = 0 then
    if position($m$  update retail_invoices set status = 'Cancelled' where id = p_id;$m$ in d) = 0 then raise exception 'retail_cancel has an unexpected shape'; end if;
    d := replace(d, $m$  update retail_invoices set status = 'Cancelled' where id = p_id;$m$, $q$  perform kids_restore_invoice(p_id);
  update retail_invoices set status = 'Cancelled' where id = p_id;$q$);
    execute d;
  end if;
end $$;

-- ===== first load: the 20 dresses and counts from the T&P Kids stock sheet (only when the catalogue is empty) =====
do $$ begin
  if not exists (select 1 from pg_type where typname = 'kids_seed_size') then create type kids_seed_size as (size text, qty int); end if;
end $$;
create or replace function kids_seed_dress(p_name text, p_desc text, p_img text, p_sizes kids_seed_size[]) returns void
language plpgsql security definer set search_path = public as $$
declare did uuid; s kids_seed_size; i int := 0;
begin
  insert into kids_dresses (name, description, sort_order) values (p_name, nullif(p_desc, ''), (select coalesce(max(sort_order), 0) + 1 from kids_dresses)) returning id into did;
  insert into kids_dress_images (dress_id, url) values (did, p_img);
  foreach s in array p_sizes loop
    i := i + 1;
    insert into kids_dress_sizes (dress_id, size, qty, sort_order) values (did, s.size, s.qty, i);
  end loop;
end $$;
do $$ begin
  if not exists (select 1 from kids_dresses) then
    perform kids_seed_dress('Red Floral Puff-Sleeve Frock', '', '/kids/dress-01.jpg', array[('1-2Y',1),('2-3Y',3),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',1),('7-8Y',1),('8-9Y',2)]::kids_seed_size[]);
    perform kids_seed_dress('Lavender Paisley Pinafore Dress', '', '/kids/dress-02.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',6),('5-6Y',5),('6-7Y',4),('7-8Y',3),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Purple Paisley Top & Pant Set', '', '/kids/dress-03.jpg', array[('1-2Y',0),('2-3Y',6),('3-4Y',4),('4-5Y',4),('5-6Y',3),('6-7Y',12),('7-8Y',4),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Ruffle-Sleeve Frock', '', '/kids/dress-04.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Yellow Schiffli Dress', '', '/kids/dress-05.jpg', array[('1-2Y',7),('2-3Y',6),('3-4Y',7),('4-5Y',7),('5-6Y',4),('6-7Y',6),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Red Printed Top & Pant Set', '', '/kids/dress-06.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',1),('5-6Y',4),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Floral Full-Sleeve Dress', '', '/kids/dress-07.jpg', array[('1-2Y',0),('2-3Y',3),('3-4Y',4),('4-5Y',3),('5-6Y',2),('6-7Y',3),('7-8Y',1),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Check Party Dress', '', '/kids/dress-08.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Blue Print Flutter-Sleeve Dress', '', '/kids/dress-09.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',2),('5-6Y',0),('6-7Y',1),('7-8Y',3),('8-9Y',1)]::kids_seed_size[]);
    perform kids_seed_dress('Grey Floral Tassel Dress', '', '/kids/dress-10.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',2),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Twirl Dress with Back Bow', '', '/kids/dress-11.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Blue Print Ruffle Dress', '', '/kids/dress-12.jpg', array[('1-2Y',3),('2-3Y',4),('3-4Y',0),('4-5Y',5),('5-6Y',5),('6-7Y',5),('7-8Y',5),('8-9Y',5)]::kids_seed_size[]);
    perform kids_seed_dress('Navy Print Tiered Dress', '', '/kids/dress-13.jpg', array[('1-2Y',7),('2-3Y',10),('3-4Y',8),('4-5Y',10),('5-6Y',9),('6-7Y',10),('7-8Y',5),('8-9Y',9)]::kids_seed_size[]);
    perform kids_seed_dress('Red Tiered Ruffle Frock', '', '/kids/dress-14.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Green Print Co-ord Set', 'Stock sheet note: 3-4Y has 1 extra top; 5-6Y and 6-7Y are each 1 top short.', '/kids/dress-15.jpg', array[('1-2Y',0),('2-3Y',10),('3-4Y',6),('4-5Y',3),('5-6Y',7),('6-7Y',7),('7-8Y',7),('8-9Y',4)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Top & Maroon Shorts Set', '', '/kids/dress-16.jpg', array[('1-2Y',0),('2-3Y',1),('3-4Y',0),('4-5Y',1),('5-6Y',1),('6-7Y',5),('7-8Y',3),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Top & Red Shorts Set', '', '/kids/dress-17.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Green Floral Pinafore Dress', '', '/kids/dress-18.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Cream Floral Collar Dress', '', '/kids/dress-19.jpg', array[('1-2Y',0),('2-3Y',3),('3-4Y',6),('4-5Y',4),('5-6Y',4),('6-7Y',5),('7-8Y',6),('8-9Y',1)]::kids_seed_size[]);
    perform kids_seed_dress('Navy Floral Flutter Dress', '', '/kids/dress-20.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
  end if;
end $$;
drop function if exists kids_seed_dress(text, text, text, kids_seed_size[]);
