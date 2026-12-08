-- migration_87.sql — v127: the sales-target bonus is OPTIONAL (added to next month's salary only when the Admin approves it);
-- commission can be marked Paid in one step by the Admin, posting to Expenditures against the investor who paid.
-- Run after migration_86.sql. Safe to run twice.

alter table sales_targets add column if not exists bonus_approved boolean not null default false;
alter table sales_targets add column if not exists bonus_approved_by text;
alter table sales_targets add column if not exists bonus_approved_at timestamptz;

-- Admin approves (or withdraws) the bonus for one salesperson's month. Only a month whose target was achieved can be approved.
create or replace function sales_bonus_approve(p_employee uuid, p_month text, p_approve boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st sales_targets%rowtype; who text;
begin
  if not coalesce(is_admin(), false) then return jsonb_build_object('ok', false, 'error', 'Only the Admin can approve the sales-target bonus.'); end if;
  select * into st from sales_targets where employee_id = p_employee and month = p_month for update;
  if not found or coalesce(st.target, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'No target is set for this month.'); end if;
  if p_approve and sales_achieved(p_employee, p_month) < st.target then
    return jsonb_build_object('ok', false, 'error', 'The target has not been achieved yet.');
  end if;
  select name into who from profiles where id = auth.uid();
  update sales_targets set bonus_approved = p_approve,
         bonus_approved_by = case when p_approve then who end, bonus_approved_at = case when p_approve then now() end
   where id = st.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function sales_bonus_approve(uuid, text, boolean) to authenticated;

create or replace function sales_target_progress(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.name), '[]'::jsonb) into out from (
    select e.id as employee_id, e.name, coalesce(st.target, 0) as target, sales_achieved(e.id, p_month) as achieved,
           coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= coalesce(st.target, 0) as met,
           case when coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= st.target then round(st.target * pct / 100, 2) else 0 end as bonus,
           coalesce(st.bonus_approved, false) as bonus_approved, st.bonus_approved_by
      from employees e
      left join sales_targets st on st.employee_id = e.id and st.month = p_month
     where (st.employee_id is not null or exists (select 1 from order_sales x where x.salesperson_id = e.id))
       and (is_sales_finance_viewer() or e.id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_target_progress(text) to authenticated;

-- only an Admin-approved bonus falls due in the next month's salary
create or replace function sales_bonus_due(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare prev text := to_char(((p_month || '-01')::date - interval '1 month'), 'YYYY-MM'); out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', t.employee_id, 'amount', t.bonus, 'label', 'sales target ' || prev || ' achieved')), '[]'::jsonb) into out from (
    select st.employee_id, round(st.target * pct / 100, 2) as bonus
      from sales_targets st
     where st.month = prev and st.target > 0 and st.bonus_approved and sales_achieved(st.employee_id, prev) >= st.target
       and (coalesce(is_admin(), false) or my_role() in ('hr','gm','pm','finance') or st.employee_id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_bonus_due(text) to authenticated;

-- Commission: the Admin can mark it Paid straight away (Pending or Approved), choosing the investor who paid (or none = company funds).
-- The payment posts once to Finance -> Expenditures, against that investor.
drop function if exists commission_set_status(uuid[], text, text);
create or replace function commission_set_status(p_ids uuid[], p_status text, p_note text default null, p_investor uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; who text; paid_on date := (now() at time zone 'Asia/Kolkata')::date; sp_name text; inv_name text;
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can approve or pay commission.'); end if;
  if p_status not in ('Pending','Approved','Paid') then return jsonb_build_object('ok', false, 'error', 'Unknown status.'); end if;
  select name into who from profiles where id = auth.uid();
  if p_investor is not null then
    select name into inv_name from investors where id = p_investor;
    if inv_name is null then return jsonb_build_object('ok', false, 'error', 'Investor not found.'); end if;
  end if;
  for r in select * from sales_commissions where id = any(p_ids) for update loop
    if r.status = 'Paid' then continue; end if;                       -- never pay twice / never undo a payment
    if p_status = 'Approved' and r.status <> 'Pending' then continue; end if;
    if p_status = 'Pending' and r.status <> 'Approved' then continue; end if;
    if p_status = 'Approved' then
      update sales_commissions set status = 'Approved', approved_by = who, approved_at = now(), note = coalesce(p_note, note) where id = r.id;
    elsif p_status = 'Paid' then
      update sales_commissions set status = 'Paid', paid_by = who, paid_at = now(), note = coalesce(p_note, note),
             approved_by = coalesce(approved_by, who), approved_at = coalesce(approved_at, now()) where id = r.id;
      select name into sp_name from employees where id = r.salesperson_id;
      insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, commission_id, investor_id, created_by)
      values ('Commission', 'Sales commission ' || coalesce(r.order_number, '') || ' - ' || coalesce(sp_name, 'salesperson'),
              sp_name, r.amount, paid_on,
              'Auto-posted when commission was marked paid (' || r.period_key || ')' || case when inv_name is not null then ' — paid by investor ' || inv_name else '' end,
              r.order_id, r.id, p_investor, auth.uid())
      on conflict (commission_id) where commission_id is not null do nothing;
    else
      update sales_commissions set status = 'Pending', approved_by = null, approved_at = null where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
grant execute on function commission_set_status(uuid[], text, text, uuid) to authenticated;
