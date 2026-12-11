-- migration_97.sql — v141: fabric cost showing ₹0 in Actual cost ("no price").
-- Cause: a fabric line was priced per kg only (or not at all) while cutting used it in metres (or the reverse). Using the fabric up never removes its price.
-- Run after migration_96.sql. Safe to run twice.

-- 1. receiving fabric: price BOTH per kg and per metre whenever both quantities are received (cost is the same either way)
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('v_m > 0 and v_kg = 0 and v_amt > 0' in d) > 0 then
    d := replace(d, 'v_m > 0 and v_kg = 0 and v_amt > 0', 'v_m > 0 and v_amt > 0');
    execute d;
  end if;
end $$;

-- 2. fill the gaps for fabric that was already received: price from the purchase receipts (total paid ÷ total received)
update inventory_fabric f set price_per_meter = x.p
from (select fabric_id, round(sum(amount) / sum(meters), 2) as p from fabric_receipts where coalesce(meters, 0) > 0 and coalesce(amount, 0) > 0 group by fabric_id) x
where x.fabric_id = f.id and f.price_per_meter is null;
update inventory_fabric f set price_per_kg = x.p
from (select fabric_id, round(sum(amount) / sum(kg), 2) as p from fabric_receipts where coalesce(kg, 0) > 0 and coalesce(amount, 0) > 0 group by fabric_id) x
where x.fabric_id = f.id and f.price_per_kg is null;

-- 3. set the price of a fabric line (also after it has been used up) and apply it to the cutting that used it with no price
create or replace function set_fabric_price(p_fabric uuid, p_price_kg numeric default null, p_price_meter numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_gm_pm_or_admin() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if not exists (select 1 from inventory_fabric where id = p_fabric) then return jsonb_build_object('ok', false, 'error', 'Fabric not found.'); end if;
  if coalesce(p_price_kg, 0) < 0 or coalesce(p_price_meter, 0) < 0 then return jsonb_build_object('ok', false, 'error', 'Price cannot be negative.'); end if;
  if p_price_kg is null and p_price_meter is null then return jsonb_build_object('ok', false, 'error', 'Enter a price per kg or per metre.'); end if;
  update inventory_fabric set price_per_kg = coalesce(p_price_kg, price_per_kg), price_per_meter = coalesce(p_price_meter, price_per_meter) where id = p_fabric;
  -- cutting entries that used this fabric while it had no price now carry that price (their order's cost then stays fixed)
  if p_price_kg is not null then update fabric_usage set price_per_kg = p_price_kg where fabric_id = p_fabric and price_per_kg is null; end if;
  if p_price_meter is not null then update fabric_usage set price_per_meter = p_price_meter where fabric_id = p_fabric and price_per_meter is null; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_fabric_price(uuid, numeric, numeric) to authenticated;

-- 4. Actual cost: tell the screen which fabric line each row is (so the missing price can be set right there)
do $$ declare d text; begin
  select pg_get_functiondef('order_actual_cost_internal(uuid)'::regprocedure) into d;
  if position('select u.fabric_id, u.created_at::date as cut_date' in d) = 0 then
    if position('select u.created_at::date as cut_date, f.fabric_type' in d) = 0 then raise exception 'order_actual_cost_internal has an unexpected shape'; end if;
    d := replace(d, 'select u.created_at::date as cut_date, f.fabric_type', 'select u.fabric_id, u.created_at::date as cut_date, f.fabric_type');
    execute d;
  end if;
end $$;
