-- migration_95.sql — v139: discount % on Retail invoices (order invoices have none). Run after migration_94.sql. Safe to run twice.
alter table retail_invoices add column if not exists discount_percent numeric not null default 0;
alter table retail_invoices add column if not exists discount_amount numeric not null default 0;

drop function if exists retail_create_invoice(text, text, jsonb, text);
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null, p_discount numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid;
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
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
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
  -- discount comes off the items total first; GST is then charged on the discounted value
  disc := round(sub * dp / 100, 2);
  gst_net := round(gst * (1 - dp / 100), 2);
  tot := sub - disc + gst_net;
  update retail_invoices set subtotal = sub, discount_percent = dp, discount_amount = disc, gst_amount = gst_net, total = tot where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', tot);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text, numeric) to authenticated;
