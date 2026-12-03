-- migration_78.sql — v107: when the customer agrees to the order agreement, the agreed order value
-- (sum of quantity × agreed rate, before GST) is written to the Sales Order (order_sales.order_value) and orders.sales_order_value.
-- It is refreshed if the agreement is edited after the customer agreed. Run after migration_77.sql.
create or replace function agreement_order_value(p_order uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o orders%rowtype; a order_agreements%rowtype; total numeric := 0; it jsonb; rate numeric;
begin
  select * into o from orders where id = p_order;
  if not found then return 0; end if;
  select * into a from order_agreements where order_id = p_order order by created_at desc limit 1;
  if not found then return 0; end if;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    select coalesce(nullif(r->>'rate','')::numeric, 0) into rate
      from jsonb_array_elements(coalesce(a.item_rates, '[]'::jsonb)) r where r->>'description' = it->>'description' limit 1;
    total := total + coalesce(nullif(it->>'quantity','')::numeric, 0) * coalesce(rate, 0);
  end loop;
  return round(total, 2);
end $$;

create or replace function sync_agreed_sales_value(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric := agreement_order_value(p_order);
begin
  if v <= 0 then return; end if;
  update orders set sales_order_value = v where id = p_order;
  insert into order_sales (order_id, order_value) values (p_order, v)
  on conflict (order_id) do update set order_value = excluded.order_value;
end $$;

create or replace function trg_orders_agreed_value() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.agreement_status = 'Agreed' and new.agreement_status is distinct from old.agreement_status then
    perform sync_agreed_sales_value(new.id);
  end if;
  return null;
end $$;
drop trigger if exists orders_agreement_value on orders;
-- named so it fires after orders_agreement_lead (which creates the Sales Order row for lead orders)
create trigger orders_agreement_value after update of agreement_status on orders
  for each row execute function trg_orders_agreed_value();

create or replace function trg_agreement_edit_value() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from orders where id = new.order_id and agreement_status = 'Agreed') then
    perform sync_agreed_sales_value(new.order_id);
  end if;
  return null;
end $$;
drop trigger if exists order_agreements_value on order_agreements;
create trigger order_agreements_value after insert or update on order_agreements
  for each row execute function trg_agreement_edit_value();

-- one-off: orders already agreed get their value now
do $$ declare r record; begin
  for r in select id from orders where agreement_status = 'Agreed' loop perform sync_agreed_sales_value(r.id); end loop;
end $$;
