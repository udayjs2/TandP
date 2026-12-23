-- migration_125.sql — v191: goods received now take every detail from the purchase request, and fabric that was
-- "received" but added nothing to Inventory can be fixed. Run after migration_124.sql. Safe to run twice.

-- 1. what is being bought, in full, on the request itself
--    Fabric: {fabric_type, color, weight_gsm}  ·  Accessories: {inv_category, name, size}  ·  Collar & Cuffs: {kind, size, color, tipping_type, tip1, tip2}
--    Machine: {model, model_other, machine_type}  ·  Spare Parts: {machine_id, part_name}
alter table purchase_requests add column if not exists spec jsonb;

-- 2. receiving fabric: when the request carries its fabric details, the stock line is found (or created) from them and the
--    quantity received (in the request's own unit, kg or metres) is what is added. Nothing is typed again at receiving.
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('v_fq numeric' in d) = 0 then
    if position($q$v_fid uuid;$q$ in d) = 0 or position($q$v_amt := coalesce(r.invoice_amount, r.amount);$q$ in d) = 0 then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    d := replace(d, $q$v_fid uuid;$q$, $q$v_fid uuid; v_fq numeric; v_fm boolean;$q$);
    d := replace(d, $q$v_amt := coalesce(r.invoice_amount, r.amount);$q$, $q$v_amt := coalesce(r.invoice_amount, r.amount);
  if r.category = 'Fabric' and coalesce(r.spec->>'fabric_type','') <> '' then
    v_fq := coalesce(p_received_qty, r.quantity, 0);
    v_fm := lower(btrim(coalesce(r.unit, 'kg'))) in ('m','mtr','meter','meters','metre','metres');
    select * into f from inventory_fabric
      where lower(btrim(fabric_type)) = lower(btrim(r.spec->>'fabric_type'))
        and coalesce(lower(btrim(color)),'') = coalesce(lower(btrim(r.spec->>'color')),'')
        and coalesce(weight_gsm,-1) = coalesce(nullif(r.spec->>'weight_gsm','')::numeric,-1)
      order by created_at limit 1;
    p_inv := jsonb_build_object('mode', case when found then 'existing' else 'new' end, 'id', case when found then f.id::text end,
      'fabric_type', r.spec->>'fabric_type', 'color', coalesce(r.spec->>'color',''), 'weight_gsm', coalesce(r.spec->>'weight_gsm',''),
      'kg', case when v_fm then 0 else v_fq end, 'meters', case when v_fm then v_fq else 0 end);
  end if;$q$);
    execute d;
  end if;
end $$;

-- 3. fix a fabric purchase that was marked received but added nothing to Inventory (kg and metres both 0)
create or replace function repair_fabric_receipt(p_id uuid, p_kg numeric, p_meters numeric, p_fabric uuid default null, p_type text default null, p_color text default null, p_gsm numeric default null)
returns json language plpgsql security definer set search_path = public as $$
declare r purchase_requests%rowtype; f inventory_fabric%rowtype; v_fid uuid; v_amt numeric; v_kg numeric := coalesce(p_kg,0); v_m numeric := coalesce(p_meters,0); v_name text; v_msg text; v_rc uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.category <> 'Fabric' or r.received_at is null then return json_build_object('ok', false, 'error', 'This is not a received fabric purchase'); end if;
  if exists (select 1 from fabric_receipts x where x.request_id = r.id and coalesce(x.kg,0) + coalesce(x.meters,0) > 0) then return json_build_object('ok', false, 'error', 'This purchase already added stock to Inventory'); end if;
  if v_kg <= 0 and v_m <= 0 then return json_build_object('ok', false, 'error', 'Enter the kg or metres received'); end if;
  select name into v_name from profiles where id = auth.uid();
  v_amt := coalesce(r.invoice_amount, r.amount);
  if p_fabric is not null then
    select * into f from inventory_fabric where id = p_fabric for update;
    if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
    update inventory_fabric set supplier = coalesce(nullif(r.vendor,''), supplier),
      stock_kg = coalesce(stock_kg,0) + v_kg, stock_meters = coalesce(stock_meters,0) + v_m,
      price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
      price_per_meter = case when v_m > 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
    where id = f.id;
    v_fid := f.id;
  else
    if coalesce(btrim(p_type),'') = '' then return json_build_object('ok', false, 'error', 'Enter the fabric type'); end if;
    insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
    values (btrim(p_type), nullif(btrim(coalesce(p_color,'')),''), p_gsm, v_kg, v_m, r.vendor,
            case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end, case when v_m > 0 and v_amt > 0 then round(v_amt / v_m, 2) end)
    returning id into v_fid;
  end if;
  select id into v_rc from fabric_receipts where request_id = r.id order by created_at limit 1;
  if v_rc is not null then
    update fabric_receipts set fabric_id = v_fid, kg = v_kg, meters = v_m, amount = v_amt where id = v_rc;
  else
    insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
    values (v_fid, r.id, r.vendor, v_kg, v_m, v_amt, coalesce(r.received_at, (now() at time zone 'Asia/Kolkata')::date), coalesce(r.received_by, v_name), r.item, r.order_id);
  end if;
  v_msg := 'Fabric +' || v_kg || ' kg / ' || v_m || ' m (corrected by ' || coalesce(v_name,'') || ')';
  update purchase_requests set inventory_posted = v_msg, received_qty = coalesce(nullif(received_qty,0), v_kg + v_m) where id = r.id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function repair_fabric_receipt(uuid, numeric, numeric, uuid, text, text, numeric) to authenticated;
revoke execute on function repair_fabric_receipt(uuid, numeric, numeric, uuid, text, text, numeric) from anon;

notify pgrst, 'reload schema';
