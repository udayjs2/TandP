-- migration_89.sql — v130: (1) every assigned order shows in Commission with its % and expected commission, even before the customer agrees;
-- (2) re-assigning an order to another salesperson moves its commission (an Approved one goes back to Pending for re-approval; a Paid one stays with who was paid).
-- Run after migration_88.sql. Safe to run twice.

create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text, pct numeric) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name, os.commission_pct
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp and os.commission_pct is not null and o.agreement_status = 'Agreed';

  -- Pending rows that are no longer earned by this person; Approved rows only when the order was given to someone else
  delete from sales_commissions c
   where c.salesperson_id = p_sp
     and ((c.status = 'Pending' and (c.order_id is null or not exists (select 1 from _comm_elig e where e.order_id = c.order_id and e.val > 0)))
       or (c.status = 'Approved' and (c.order_id is null or not exists (select 1 from order_sales os where os.order_id = c.order_id and os.salesperson_id = p_sp))));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, e.pct, round(e.val * e.pct / 100, 2)
    from _comm_elig e where e.val > 0
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- one row per assigned order: who, value, %, expected commission and where it stands
create or replace function commission_order_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_date desc nulls last, t.order_number), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.order_date, o.agreement_status,
           os.salesperson_id, e.name as salesperson_name,
           commission_order_value(o.id, os.order_value) as order_value, os.commission_pct,
           case when os.commission_pct is null then null else round(commission_order_value(o.id, os.order_value) * os.commission_pct / 100, 2) end as expected,
           c.id as commission_id, c.status as commission_status, c.amount as commission_amount, c.salesperson_id as commission_salesperson_id
      from order_sales os
      join orders o on o.id = os.order_id
      left join employees e on e.id = os.salesperson_id
      left join sales_commissions c on c.order_id = o.id
     where is_sales_finance_viewer() or os.salesperson_id = my_employee_id()
  ) t;
  return out;
end $$;
grant execute on function commission_order_overview() to authenticated;

select refresh_all_commissions();
