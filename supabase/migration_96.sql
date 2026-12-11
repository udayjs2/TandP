-- migration_96.sql — v140: goods received from a purchase request now record the vendor and the price in Inventory.
-- Run after migration_95.sql. Safe to run twice.
alter table inventory_items add column if not exists supplier text;
alter table inventory_items add column if not exists last_purchase_amount numeric;
alter table inventory_items add column if not exists last_purchase_date date;
alter table inventory_machines add column if not exists supplier text;
alter table inventory_machines add column if not exists purchase_amount numeric;   -- total paid for the machines received
alter table inventory_machines add column if not exists unit_price numeric;        -- per machine

do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('last_purchase_amount' in d) = 0 then
    if position($q$update inventory_items set quantity = coalesce(quantity,0) + v_q,$q$ in d) = 0
       or position($q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)$q$ in d) = 0
       or position($q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)$q$ in d) = 0
    then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    -- accessories already in stock: keep the vendor and the amount of this purchase
    d := replace(d, $q$update inventory_items set quantity = coalesce(quantity,0) + v_q,$q$,
      $q$update inventory_items set supplier = coalesce(nullif(r.vendor,''), supplier), last_purchase_amount = case when v_amt > 0 then v_amt else last_purchase_amount end, last_purchase_date = v_today, quantity = coalesce(quantity,0) + v_q,$q$);
    -- new accessory item
    d := replace(d, $q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)$q$,
      $q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price, supplier, last_purchase_amount, last_purchase_date)$q$);
    d := replace(d, $q$'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);$q$,
      $q$'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end, nullif(r.vendor,''), case when v_amt > 0 then v_amt end, v_today);$q$);
    -- machines
    d := replace(d, $q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)$q$,
      $q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes, supplier, purchase_amount, unit_price)$q$);
    d := replace(d, $q$'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');$q$,
      $q$'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request', nullif(r.vendor,''), case when v_amt > 0 then v_amt end,
            case when v_amt > 0 then round(v_amt / greatest(coalesce((p_inv->>'quantity')::integer,1),1), 2) end);$q$);
    execute d;
  end if;
end $$;

-- fabric topped up from an existing line: show the latest vendor too (every receipt is still kept in fabric_receipts)
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position($q$update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$ in d) > 0 then
    d := replace(d, $q$update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$, $q$update inventory_fabric set
        supplier = coalesce(nullif(r.vendor,''), supplier),
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$);
    execute d;
  end if;
end $$;
