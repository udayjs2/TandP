-- migration_72: invoice types (proforma / invoice), scan double-count guard, collar/cuff size, tipping type, placket colour
alter table invoices add column if not exists invoice_type text default 'invoice' check (invoice_type in ('proforma','invoice'));


-- a label scanned twice within 1.5 seconds (double event / scanner sends Enter twice) counts once
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  if p_source = 'scan' and exists (select 1 from finished_goods_log l where l.order_id = p_order and l.item_description = p_item and l.kind = p_kind
       and l.source = 'scan' and l.created_by is not distinct from auth.uid() and l.note is null and l.created_at > now() - interval '1.5 seconds') then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', cur);
  end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then
    return jsonb_build_object('ok', false, 'error', 'Only ' || bal || ' in finished stock for this item.');
  end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text) to authenticated;

-- collar & cuffs (and elastic / thread) carry a size
alter table inventory_items add column if not exists size text;
alter table inventory_items drop constraint if exists inventory_items_category_check;
alter table inventory_items add constraint inventory_items_category_check check (category in ('Thread','Elastic','Collar & Cuffs','Accessory','Other'));
alter table purchase_requests add column if not exists size text;

create or replace function receive_purchase_request(p_id uuid, p_received_qty numeric, p_notes text, p_inv jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; r purchase_requests%rowtype; v_msg text := 'No inventory posting (category: Other)';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_amt numeric; v_kg numeric; v_m numeric; v_q numeric; f inventory_fabric%rowtype; it inventory_items%rowtype; v_fid uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select name into v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Request is not approved'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Already received'); end if;
  v_amt := coalesce(r.invoice_amount, r.amount);

  if r.category = 'Fabric' then
    v_kg := coalesce((p_inv->>'kg')::numeric, 0); v_m := coalesce((p_inv->>'meters')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into f from inventory_fabric where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
      update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,
        stock_meters = coalesce(stock_meters,0) + v_m,
        price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
        price_per_meter = case when v_m > 0 and v_kg = 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
      where id = f.id;
      v_fid := f.id;
    else
      insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
      values (p_inv->>'fabric_type', nullif(p_inv->>'color',''), nullif(p_inv->>'weight_gsm','')::numeric, v_kg, v_m, r.vendor,
              case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end,
              case when v_m > 0 and v_kg = 0 and v_amt > 0 then round(v_amt / v_m, 2) end)
      returning id into v_fid;
    end if;
    insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
    values (v_fid, r.id, r.vendor, v_kg, v_m, v_amt, v_today, v_name, r.item, r.order_id);
    v_msg := 'Fabric +' || coalesce(p_inv->>'kg','0') || ' kg / ' || coalesce(p_inv->>'meters','0') || ' m';

  elsif r.category = 'Accessories' then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into it from inventory_items where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
      update inventory_items set quantity = coalesce(quantity,0) + v_q,
        unit_price = case when v_q > 0 and v_amt > 0 then round((coalesce(it.quantity,0) * coalesce(it.unit_price,0) + v_amt) / (coalesce(it.quantity,0) + v_q), 4) else unit_price end
      where id = it.id;
    else
      insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)
      values (coalesce(nullif(p_inv->>'category',''),'Accessory'), p_inv->>'name', nullif(p_inv->>'size',''), v_q, coalesce(nullif(p_inv->>'unit',''),'pcs'),
              'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);
    end if;
    v_msg := 'Item +' || coalesce(p_inv->>'quantity','0');

  elsif r.category = 'Machine' then
    insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)
    values (coalesce(nullif(p_inv->>'model',''),'OTHER'), nullif(p_inv->>'model_other',''), p_inv->>'machine_type',
            coalesce((p_inv->>'quantity')::integer,1), 'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Machine +' || coalesce(p_inv->>'quantity','1');

  elsif r.category = 'Spare Parts' then
    insert into inventory_spare_parts (machine_id, part_name, quantity, status, supplier, amount, purchase_date, notes)
    values (nullif(p_inv->>'machine_id','')::uuid, p_inv->>'part_name', coalesce((p_inv->>'quantity')::numeric,1),
            'Purchased', r.vendor, v_amt, coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Spare part +' || coalesce(p_inv->>'quantity','1');
  end if;

  update purchase_requests set received_at = v_today, received_by = v_name, received_qty = p_received_qty,
    received_notes = nullif(p_notes,''), inventory_posted = v_msg where id = p_id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function receive_purchase_request(uuid, numeric, text, jsonb) to authenticated;
