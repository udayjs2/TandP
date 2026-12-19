-- v162: record fabric received without a purchase request (e.g. fabric brought by a customer for job work).
-- Shows in Reports -> Fabric Yield & Forecast statements as fabric received / purchased. Records only: it does not change stock.
-- Run after migration_110.sql. Safe to re-run.

alter table fabric_receipts add column if not exists manual boolean not null default false;

create or replace function fabric_receipt_add(p_fabric uuid, p_order uuid, p_kg numeric, p_meters numeric, p_source text, p_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_label text; v_name text;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  if p_fabric is null then raise exception 'Choose the fabric'; end if;
  if coalesce(p_kg, 0) <= 0 and coalesce(p_meters, 0) <= 0 then raise exception 'Enter the kg or metres received'; end if;
  select fabric_type || coalesce(' - ' || nullif(color, ''), '') into v_label from inventory_fabric where id = p_fabric;
  if not found then raise exception 'Fabric not found'; end if;
  select name into v_name from profiles where id = auth.uid();
  insert into fabric_receipts (fabric_id, order_id, vendor, kg, meters, received_on, received_by, fabric_label, manual)
  values (p_fabric, p_order, coalesce(nullif(trim(p_source), ''), 'Received'), greatest(coalesce(p_kg, 0), 0), greatest(coalesce(p_meters, 0), 0),
          coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date), v_name, v_label, true)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function fabric_receipt_add(uuid, uuid, numeric, numeric, text, date) to authenticated;

-- only entries added by hand can be removed this way (purchase receipts are the purchase record)
create or replace function fabric_receipt_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  delete from fabric_receipts where id = p_id and manual;
  if not found then raise exception 'Only a quantity added by hand can be removed'; end if;
end $$;
grant execute on function fabric_receipt_delete(uuid) to authenticated;
