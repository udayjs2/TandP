-- migration_94.sql — v138: (1) short, scannable size barcodes (old printed ones keep working), (2) dispatch/OUT scans never blocked by an empty store. Run after migration_93.sql. Safe to run twice.


-- ---------- 1. size barcodes: shorter codes (long ones printed as hair-thin bars that scanners cannot read) ----------
alter table item_size_barcodes add column if not exists legacy_codes text[] not null default '{}';

create or replace function ensure_item_size_barcodes(p_order uuid, p_item_index int, p_sizes text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; sz text; c text; base text; desc_ text; tok text; ex item_size_barcodes%rowtype;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select * into o from orders where id = p_order;
  if not found then return '[]'::jsonb; end if;
  desc_ := coalesce(o.items -> (p_item_index - 1) ->> 'description', 'Item ' || p_item_index);
  -- ORD-0037 -> O0037-1 (short: a long code prints with bars too thin to scan on a small label)
  base := 'O' || coalesce(nullif(regexp_replace(coalesce(o.order_number, ''), '\D', '', 'g'), ''), regexp_replace(coalesce(o.order_number, ''), '[^0-9A-Za-z]', '', 'g')) || '-' || p_item_index;
  foreach sz in array coalesce(p_sizes, '{}') loop
    sz := btrim(coalesce(sz, ''));
    if sz = '' then continue; end if;
    -- size token: last word containing a digit ("Pant / Trouser 32" -> 32, "T-shirt 24" -> 24), else the last word ("XL")
    select t into tok from regexp_split_to_table(sz, '\s+') with ordinality as x(t, n) where t ~ '\d' order by n desc limit 1;
    if tok is null then select t into tok from regexp_split_to_table(sz, '\s+') with ordinality as x(t, n) order by n desc limit 1; end if;
    tok := left(upper(regexp_replace(coalesce(tok, ''), '[^0-9A-Za-z]', '', 'g')), 6);
    if tok = '' then tok := left(upper(regexp_replace(sz, '[^0-9A-Za-z]', '', 'g')), 6); end if;
    if tok = '' then tok := 'X'; end if;
    c := base || '-' || tok;
    select * into ex from item_size_barcodes where order_id = p_order and item_index = p_item_index and size = sz;
    if found then
      if ex.code = c then continue; end if;
      -- keep the existing code if it is already short enough; otherwise switch to the short code and keep the old one working
      if length(ex.code) <= length(c) then continue; end if;
      if exists (select 1 from item_size_barcodes b where b.code = c) then c := c || 'X' || substr(md5(p_order::text || sz), 1, 2); end if;
      if exists (select 1 from item_size_barcodes b where b.code = c) then continue; end if;
      update item_size_barcodes set code = c, legacy_codes = array_append(legacy_codes, ex.code), item_description = desc_ where order_id = p_order and item_index = p_item_index and size = sz;
    else
      if exists (select 1 from item_size_barcodes b where b.code = c) then c := c || 'X' || substr(md5(p_order::text || sz), 1, 2); end if;
      insert into item_size_barcodes (code, order_id, item_index, item_description, size) values (c, p_order, p_item_index, desc_, sz)
      on conflict (order_id, item_index, size) do nothing;
    end if;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.size) from item_size_barcodes b where b.order_id = p_order and b.item_index = p_item_index and b.size = any(p_sizes)), '[]'::jsonb);
end $$;
grant execute on function ensure_item_size_barcodes(uuid, int, text[]) to authenticated;

-- scan_code: also recognises the codes printed earlier (before a size code was shortened), and ignores stray spaces / lower case
create or replace function scan_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := upper(btrim(coalesce(p_code, ''))); b item_barcodes%rowtype; sb item_size_barcodes%rowtype; pr own_products%rowtype; it jsonb;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;
  select * into pr from own_products where upper(barcode) = c;
  if found then return jsonb_build_object('kind', 'product', 'product', to_jsonb(pr)); end if;
  select * into sb from item_size_barcodes where upper(code) = c or c = any (select upper(x) from unnest(legacy_codes) x);
  if found then
    select e into it from jsonb_array_elements(fg_items(sb.order_id)) e where (e->>'item_index')::int = sb.item_index;
    if it is not null then return jsonb_build_object('kind', 'order_item', 'item', it, 'size', sb.size); end if;
  end if;
  select * into b from item_barcodes where upper(code) = c;
  if found then
    select e into it from jsonb_array_elements(fg_items(b.order_id)) e where (e->>'item_index')::int = b.item_index;
    if it is not null then return jsonb_build_object('kind', 'order_item', 'item', it); end if;
  end if;
  return jsonb_build_object('kind', 'unknown');
end $$;
grant execute on function scan_code(text) to authenticated;

-- ---------- 2. dispatch (OUT) scan: never refused because the store shows 0 ----------
-- Made is already "never below what has gone out", so dispatching an item that was not logged as made simply counts it as made.
drop function if exists fg_add(uuid, text, text, numeric, text, text, text);
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual', p_size text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric; over_ boolean := false;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  if p_source = 'scan' and exists (select 1 from finished_goods_log l where l.order_id = p_order and l.item_description = p_item and l.kind = p_kind
       and l.source = 'scan' and l.created_by is not distinct from auth.uid() and l.note is null and l.size is not distinct from p_size and l.created_at > now() - interval '1.5 seconds') then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', cur);
  end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then over_ := true; end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, nullif(btrim(coalesce(p_size, '')), ''), auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur, 'over', over_);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text, text) to authenticated;
