-- migration_86.sql — v126: commission % set by the Admin only; old threshold rule removed; Sales Manager earns commission too;
-- monthly sales target with a bonus (5% of the target) paid in the next month's salary. Run after migration_85.sql. Safe to run twice.

alter table commission_settings add column if not exists target_bonus_pct numeric not null default 5;

-- 1. Only the Admin sets / changes a commission %
create or replace function trg_lead_commission_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not coalesce(is_admin(), false) then new.commission_pct := null; end if;
  elsif new.commission_pct is distinct from old.commission_pct and not coalesce(is_admin(), false) then
    new.commission_pct := old.commission_pct;
  end if;
  return new;
end $$;

-- Admin / HR / GM / PM / Sales Manager assign the salesperson (the Sales Manager can assign himself); the % is only taken from the Admin
create or replace function set_order_sales(p_order uuid, p_salesperson uuid, p_value numeric, p_lead uuid default null, p_pct numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead uuid; v_pct numeric := case when coalesce(is_admin(), false) then p_pct else null end;
begin
  if not is_sales_manager() then
    return jsonb_build_object('ok', false, 'error', 'Only Admin, HR, GM, PM or the Sales Manager can assign an order to a salesperson.');
  end if;
  if v_pct is not null and (v_pct < 0 or v_pct > 100) then
    return jsonb_build_object('ok', false, 'error', 'Commission % must be between 0 and 100.');
  end if;
  if p_salesperson is null and coalesce(p_value, 0) = 0 and p_lead is null then
    delete from order_sales where order_id = p_order;
    return jsonb_build_object('ok', true);
  end if;
  insert into order_sales (order_id, salesperson_id, order_value, lead_id, customer_id, commission_pct)
  values (p_order, p_salesperson, coalesce(p_value, 0), p_lead, (select customer_id from sales_leads where id = p_lead), v_pct)
  on conflict (order_id) do update
     set salesperson_id = excluded.salesperson_id, order_value = excluded.order_value,
         lead_id = coalesce(excluded.lead_id, order_sales.lead_id),
         customer_id = coalesce(excluded.customer_id, order_sales.customer_id),
         commission_pct = coalesce(v_pct, order_sales.commission_pct);
  select lead_id into v_lead from order_sales where order_id = p_order;
  if v_pct is not null and v_lead is not null then
    update sales_leads set commission_pct = v_pct where id = v_lead and commission_pct is distinct from v_pct;
  end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_order_sales(uuid, uuid, numeric, uuid, numeric) to authenticated;

-- 2. Commission: order value x % once the customer agrees. The old "combined value over a threshold" rule is gone.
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

  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (select 1 from _comm_elig e where e.order_id = c.order_id and e.val > 0));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, e.pct, round(e.val * e.pct / 100, 2)
    from _comm_elig e where e.val > 0
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- 3. Monthly targets. Achieved = value of the salesperson's orders the customer agreed to in that month.
create or replace function sales_achieved(p_emp uuid, p_month text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(commission_order_value(o.id, os.order_value)), 0)
    from order_sales os join orders o on o.id = os.order_id
   where os.salesperson_id = p_emp and o.agreement_status = 'Agreed'
     and to_char(coalesce((o.agreement_responded_at at time zone 'Asia/Kolkata')::date, o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM') = p_month
$$;

create or replace function sales_target_progress(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.name), '[]'::jsonb) into out from (
    select e.id as employee_id, e.name, coalesce(st.target, 0) as target, sales_achieved(e.id, p_month) as achieved,
           coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= coalesce(st.target, 0) as met,
           case when coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= st.target then round(st.target * pct / 100, 2) else 0 end as bonus
      from employees e
      left join sales_targets st on st.employee_id = e.id and st.month = p_month
     where (st.employee_id is not null or exists (select 1 from order_sales x where x.salesperson_id = e.id))
       and (is_sales_finance_viewer() or e.id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_target_progress(text) to authenticated;

-- bonus that falls due in p_month's salary = the bonus earned in the previous month
create or replace function sales_bonus_due(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare prev text := to_char(((p_month || '-01')::date - interval '1 month'), 'YYYY-MM'); out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', t.employee_id, 'amount', t.bonus, 'label', 'sales target ' || prev || ' achieved')), '[]'::jsonb) into out from (
    select st.employee_id, round(st.target * pct / 100, 2) as bonus
      from sales_targets st
     where st.month = prev and st.target > 0 and sales_achieved(st.employee_id, prev) >= st.target
       and (coalesce(is_admin(), false) or my_role() in ('hr','gm','pm','finance') or st.employee_id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_bonus_due(text) to authenticated;

select refresh_all_commissions();
