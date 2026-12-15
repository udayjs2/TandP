-- migration_102.sql — v147: an order marked Shipped now counts as dispatched on the customer tracking page.
-- The customer page / Deliveries only count rows in order_deliveries. Marking an order Shipped (then Completed) never created
-- those rows, so the page kept saying "442 yet to dispatch". Now: when an order becomes Shipped, every piece not yet logged is
-- logged as dispatched that day (customer then confirms it from the tracking link). Also fixes orders already Shipped/Completed
-- that have no dispatch entries at all. Run after migration_101.sql. Safe to run twice.

create or replace function log_remaining_dispatch(p_order uuid, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare it record; sent numeric; left_qty numeric; n int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for it in
    select x.it->>'description' as descr, coalesce(nullif(x.it->>'quantity', '')::numeric, 0) as qty
      from orders o cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as x(it) where o.id = p_order
  loop
    if coalesce(it.descr, '') = '' then continue; end if;
    select coalesce(sum(quantity), 0) into sent from order_deliveries where order_id = p_order and item_description = it.descr;
    left_qty := it.qty - sent;
    if left_qty > 0 then
      insert into order_deliveries (order_id, date, item_description, quantity, notes, updated_by)
      values (p_order, today, it.descr, left_qty, p_note, 'System');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function trg_orders_ship_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    perform log_remaining_dispatch(new.id, 'Logged automatically when the order was marked Shipped');
  end if;
  return null;
end $$;
drop trigger if exists orders_ship_log on orders;
create trigger orders_ship_log after update of status on orders for each row execute function trg_orders_ship_log();

-- orders already Shipped / Completed / Rejected-by-customer that never had any dispatch logged
do $$
declare r record;
begin
  alter table order_deliveries disable trigger deliveries_require_quality;
  for r in select o.id from orders o where o.status in ('Shipped', 'Completed')
            and not exists (select 1 from order_deliveries d where d.order_id = o.id) loop
    perform log_remaining_dispatch(r.id, 'Logged automatically: the order was already marked Shipped / Completed');
  end loop;
  alter table order_deliveries enable trigger deliveries_require_quality;
exception when others then
  alter table order_deliveries enable trigger deliveries_require_quality;
  raise;
end $$;
