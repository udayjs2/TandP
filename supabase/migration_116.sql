-- migration_116.sql — v173: Admin-only "Force close" for orders created before the software was used
-- (already dispatched earlier, so no QC / dispatch approval / delay RCA exists). Remarks are mandatory.
-- Run after migration_115.sql. Safe to run twice.
alter table orders add column if not exists force_closed boolean not null default false;
alter table orders add column if not exists force_close_remarks text;
alter table orders add column if not exists force_closed_by text;
alter table orders add column if not exists force_closed_at timestamptz;

-- the late-order RCA gate lets a force close through (only the RPC below sets this flag)
create or replace function block_late_completion_without_rca() returns trigger
language plpgsql security definer set search_path = public as $$
declare today_ist date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if coalesce(current_setting('app.force_close', true), '') = 'on' then
    return new;
  end if;
  if new.status in ('Completed','Shipped') and old.status is distinct from new.status
     and old.status not in ('Completed','Shipped')
     and new.due_date is not null and new.due_date < today_ist
     and not exists (select 1 from order_delay_rca r where r.order_id = new.id) then
    raise exception 'This order is past its due date. Submit the delay RCA and lessons learned before completing it.';
  end if;
  return new;
end $$;

-- the ship/complete gate also lets a force close through (flag is set only inside force_close_order)
create or replace function block_ship_without_quality()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.force_close', true), '') = 'on' then
    return new;
  end if;
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    if new.quality_status <> 'Approved' then
      raise exception 'Quality approval is required before this order can be shipped';
    end if;
    if new.dispatch_status <> 'Approved' then
      raise exception 'Dispatch approval (Production Manager, then General Manager) is required before this order can be shipped';
    end if;
  end if;
  if new.status = 'Rejected by Customer' and old.status is distinct from 'Rejected by Customer' then
    if old.status <> 'Shipped' then
      raise exception 'Only a Shipped order can be marked Rejected by Customer';
    end if;
    if auth.uid() is not null and my_role() not in ('admin','gm','pm') then
      raise exception 'Only the Admin, Production Manager or General Manager can mark an order Rejected by Customer';
    end if;
  end if;
  if new.status = 'Completed' and old.status is distinct from 'Completed' and old.status not in ('Shipped','Rejected by Customer') then
    raise exception 'The order must be Shipped before it can be marked Completed (delivered to the customer)';
  end if;
  return new;
end $$;

-- ADMIN ONLY (role = 'admin' exactly; HR and GM are refused): close an order without QC and dispatch
create or replace function force_close_order(p_order_id uuid, p_remarks text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; who text;
begin
  if coalesce(my_role(), '') <> 'admin' then
    return jsonb_build_object('ok', false, 'error', 'Only the Admin can force close an order.');
  end if;
  if length(trim(coalesce(p_remarks, ''))) < 5 then
    return jsonb_build_object('ok', false, 'error', 'Remarks are required: say why this order is being force closed.');
  end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if o.status = 'Completed' then return jsonb_build_object('ok', false, 'error', 'This order is already Completed.'); end if;
  select coalesce(name, email, 'Admin') into who from profiles where id = auth.uid();
  perform set_config('app.force_close', 'on', true);
  update orders set status = 'Completed', force_closed = true, force_close_remarks = trim(p_remarks),
         force_closed_by = who, force_closed_at = now()
   where id = p_order_id;
  perform set_config('app.force_close', 'off', true);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function force_close_order(uuid, text) from public;
grant execute on function force_close_order(uuid, text) to authenticated;

notify pgrst, 'reload schema';
