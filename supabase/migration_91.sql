-- migration_91.sql — v133: a separate barcode for every SIZE of an order item (finished goods labels), size noted on stock scans.
-- Run after migration_90.sql. Safe to run twice.

alter table finished_goods_log add column if not exists size text;

create table if not exists item_size_barcodes (
  code text primary key,
  order_id uuid not null references orders(id) on delete cascade,
  item_index int not null,
  item_description text not null,
  size text not null,
  created_at timestamptz default now(),
  unique (order_id, item_index, size)
);
alter table item_size_barcodes enable row level security;
drop policy if exists "item_size_barcodes_select" on item_size_barcodes;
create policy "item_size_barcodes_select" on item_size_barcodes for select using (stock_user());

-- p_item_index is 1-based (same as item_barcodes); returns one row per requested size
create or replace function ensure_item_size_barcodes(p_order uuid, p_item_index int, p_sizes text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; sz text; c text; base text; desc_ text;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select * into o from orders where id = p_order;
  if not found then return '[]'::jsonb; end if;
  desc_ := coalesce(o.items -> (p_item_index - 1) ->> 'description', 'Item ' || p_item_index);
  base := 'O' || regexp_replace(coalesce(o.order_number, ''), '[^0-9A-Za-z]', '', 'g') || '-' || p_item_index;
  foreach sz in array coalesce(p_sizes, '{}') loop
    sz := btrim(coalesce(sz, ''));
    if sz = '' then continue; end if;
    c := base || '-' || upper(regexp_replace(sz, '[^0-9A-Za-z]', '', 'g'));
    if exists (select 1 from item_size_barcodes b where b.code = c and (b.order_id <> p_order or b.item_index <> p_item_index or b.size <> sz)) then
      c := c || 'X' || substr(md5(sz), 1, 3);
    end if;
    insert into item_size_barcodes (code, order_id, item_index, item_description, size) values (c, p_order, p_item_index, desc_, sz)
    on conflict (order_id, item_index, size) do update set item_description = excluded.item_description;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.size) from item_size_barcodes b where b.order_id = p_order and b.item_index = p_item_index and b.size = any(p_sizes)), '[]'::jsonb);
end $$;
grant execute on function ensure_item_size_barcodes(uuid, int, text[]) to authenticated;

-- one scanner: a size barcode returns the item and its size
create or replace function scan_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_code, '')); b item_barcodes%rowtype; sb item_size_barcodes%rowtype; pr own_products%rowtype; it jsonb;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;
  select * into pr from own_products where barcode = c or upper(barcode) = upper(c);
  if found then return jsonb_build_object('kind', 'product', 'product', to_jsonb(pr)); end if;
  select * into sb from item_size_barcodes where code = c or upper(code) = upper(c);
  if found then
    select e into it from jsonb_array_elements(fg_items(sb.order_id)) e where (e->>'item_index')::int = sb.item_index;
    return jsonb_build_object('kind', 'order_item', 'item', it, 'size', sb.size);
  end if;
  select * into b from item_barcodes where code = c or upper(code) = upper(c);
  if found then
    select e into it from jsonb_array_elements(fg_items(b.order_id)) e where (e->>'item_index')::int = b.item_index;
    return jsonb_build_object('kind', 'order_item', 'item', it);
  end if;
  return jsonb_build_object('kind', 'unknown');
end $$;
grant execute on function scan_code(text) to authenticated;

-- fg_add now remembers the size of a scanned piece
drop function if exists fg_add(uuid, text, text, numeric, text, text);
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual', p_size text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric;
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
  if p_kind = 'out' and p_qty > bal then
    return jsonb_build_object('ok', false, 'error', 'Only ' || bal || ' in finished stock for this item.');
  end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, nullif(btrim(coalesce(p_size, '')), ''), auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text, text) to authenticated;
