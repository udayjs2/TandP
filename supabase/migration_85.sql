-- migration_85.sql — v125: Sales Manager assigns salespeople to orders; per-lead commission %; commission once the
-- customer has agreed; Admin can approve a purchase request at any stage. Run after migration_84.sql. Safe to run twice.

-- 1. Commission percentage lives on the lead (entered by Admin / HR / GM / PM / Sales Manager) and is copied onto the order link
alter table sales_leads add column if not exists commission_pct numeric;
alter table sales_leads drop constraint if exists sales_leads_commission_pct_check;
alter table sales_leads add constraint sales_leads_commission_pct_check check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100));
alter table order_sales add column if not exists commission_pct numeric;
alter table order_sales drop constraint if exists order_sales_commission_pct_check;
alter table order_sales add constraint order_sales_commission_pct_check check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100));

-- 2. The Sales Manager role is a sales manager (sees all leads, assigns salespeople) and may see order values and commission
create or replace function is_sales_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','hr','gm','pm','sales_manager'))
$$;
create or replace function is_sales_finance_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','gm','pm','sales_manager'))
$$;

-- only a sales manager (not the salesperson who owns the lead) can set or change the percentage
create or replace function trg_lead_commission_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not is_sales_manager() then new.commission_pct := null; end if;
  elsif new.commission_pct is distinct from old.commission_pct and not is_sales_manager() then
    new.commission_pct := old.commission_pct;
  end if;
  return new;
end $$;
drop trigger if exists lead_commission_guard on sales_leads;
create trigger lead_commission_guard before insert or update on sales_leads
  for each row execute function trg_lead_commission_guard();

-- a changed lead percentage flows to the orders linked to that lead (Approved / Paid commissions are never touched)
create or replace function trg_lead_commission_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update order_sales set commission_pct = new.commission_pct where lead_id = new.id and commission_pct is distinct from new.commission_pct;
  return null;
end $$;
drop trigger if exists lead_commission_sync on sales_leads;
create trigger lead_commission_sync after update of commission_pct on sales_leads
  for each row when (old.commission_pct is distinct from new.commission_pct)
  execute function trg_lead_commission_sync();

-- an order linked to a lead takes that lead's percentage
create or replace function trg_order_sales_pct() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.commission_pct is null and new.lead_id is not null then
    select commission_pct into new.commission_pct from sales_leads where id = new.lead_id;
  end if;
  return new;
end $$;
drop trigger if exists order_sales_pct on order_sales;
create trigger order_sales_pct before insert on order_sales for each row execute function trg_order_sales_pct();

-- 3. Assign a salesperson (and the percentage) to an order: Admin, HR, GM, PM or Sales Manager
drop function if exists set_order_sales(uuid, uuid, numeric, uuid);
create or replace function set_order_sales(p_order uuid, p_salesperson uuid, p_value numeric, p_lead uuid default null, p_pct numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead uuid;
begin
  if not is_sales_manager() then
    return jsonb_build_object('ok', false, 'error', 'Only Admin, HR, GM, PM or the Sales Manager can assign an order to a salesperson.');
  end if;
  if p_pct is not null and (p_pct < 0 or p_pct > 100) then
    return jsonb_build_object('ok', false, 'error', 'Commission % must be between 0 and 100.');
  end if;
  if p_salesperson is null and coalesce(p_value, 0) = 0 and p_lead is null then
    delete from order_sales where order_id = p_order;
    return jsonb_build_object('ok', true);
  end if;
  insert into order_sales (order_id, salesperson_id, order_value, lead_id, customer_id, commission_pct)
  values (p_order, p_salesperson, coalesce(p_value, 0), p_lead, (select customer_id from sales_leads where id = p_lead), p_pct)
  on conflict (order_id) do update
     set salesperson_id = excluded.salesperson_id, order_value = excluded.order_value,
         lead_id = coalesce(excluded.lead_id, order_sales.lead_id),
         customer_id = coalesce(excluded.customer_id, order_sales.customer_id),
         commission_pct = coalesce(p_pct, order_sales.commission_pct);
  -- the percentage belongs to the lead too, so the lead and its orders agree
  select lead_id into v_lead from order_sales where order_id = p_order;
  if p_pct is not null and v_lead is not null then
    update sales_leads set commission_pct = p_pct where id = v_lead and commission_pct is distinct from p_pct;
  end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_order_sales(uuid, uuid, numeric, uuid, numeric) to authenticated;

-- 4. Commission rules
--    * an order with a commission % (from its lead) earns  order value x %  as soon as the CUSTOMER HAS AGREED to the order agreement;
--    * orders without a % keep the standard rule (combined value over the threshold, once completed / confirmed).
--    Approved / Paid rows are never changed or removed.
create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text, pct numeric, direct boolean) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name,
         os.commission_pct, os.commission_pct is not null
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp
    and (   (os.commission_pct is not null and o.agreement_status = 'Agreed')
         or (os.commission_pct is null and (s.basis = 'confirmed' or o.status in ('Completed','Shipped'))));

  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (
            select 1 from _comm_elig e
             where e.order_id = c.order_id and e.val > 0
               and (e.direct or (select sum(val) from _comm_elig x where x.period_key = e.period_key and not x.direct) > s.threshold)));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val,
         case when e.direct then e.pct else s.rate_pct end,
         round(e.val * (case when e.direct then e.pct else s.rate_pct end) / 100, 2)
    from _comm_elig e
   where e.val > 0 and (e.direct or (select sum(val) from _comm_elig x where x.period_key = e.period_key and not x.direct) > s.threshold)
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- recalculate when the customer's agreement answer changes
drop trigger if exists order_status_commission on orders;
create trigger order_status_commission after update of status, order_date, agreement_status on orders
  for each row execute function trg_order_status_commission();

-- 5. Admin approves a purchase request at any stage (General Manager -> Finance -> Admin); the Admin's approval covers the stages still open
create or replace function approve_purchase_request(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; r purchase_requests%rowtype; v_exp uuid; v_cat text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Request is already ' || r.status); end if;

  if v_role = 'gm' then
    if r.gm_approved_at is not null then return json_build_object('ok', false, 'error', 'The General Manager has already approved'); end if;
    update purchase_requests set gm_approved_by = v_name, gm_approved_at = now() where id = p_id;
  elsif v_role = 'finance' then
    if r.gm_approved_at is null then return json_build_object('ok', false, 'error', 'The General Manager must approve first'); end if;
    if r.finance_approved_at is not null then return json_build_object('ok', false, 'error', 'Finance has already approved'); end if;
    update purchase_requests set finance_approved_by = v_name, finance_approved_at = now() where id = p_id;
  elsif v_role = 'admin' then
    update purchase_requests set
      gm_approved_by = coalesce(gm_approved_by, v_name || ' (Admin)'), gm_approved_at = coalesce(gm_approved_at, now()),
      finance_approved_by = coalesce(finance_approved_by, v_name || ' (Admin)'), finance_approved_at = coalesce(finance_approved_at, now()),
      admin_approved_by = coalesce(admin_approved_by, v_name), admin_approved_at = coalesce(admin_approved_at, now())
     where id = p_id;
  elsif v_role = 'hr' then
    if r.finance_approved_at is null then return json_build_object('ok', false, 'error', 'Finance must approve before the Admin'); end if;
    if r.admin_approved_at is not null then return json_build_object('ok', false, 'error', 'The Admin has already approved'); end if;
    update purchase_requests set admin_approved_by = v_name, admin_approved_at = now() where id = p_id;
  else
    return json_build_object('ok', false, 'error', 'Only the General Manager, Finance or an Admin can approve');
  end if;

  select * into r from purchase_requests where id = p_id;
  if r.gm_approved_at is not null and r.finance_approved_at is not null and r.admin_approved_at is not null then
    v_cat := case r.category when 'Machine' then 'Machinery' when 'Spare Parts' then 'Maintenance'
                             when 'Fabric' then 'Raw Material' when 'Accessories' then 'Raw Material' else 'Other' end;
    insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, investor_id)
    values (v_cat,
            r.category || ' — ' || r.item || case when r.quantity is not null then ' (' || r.quantity || coalesce(' ' || r.unit, '') || ')' else '' end,
            r.vendor, r.amount, (now() at time zone 'Asia/Kolkata')::date,
            coalesce(r.notes,'') || ' [Purchase request approved by ' || r.gm_approved_by || ', ' || r.finance_approved_by || ' & ' || r.admin_approved_by || ']',
            r.order_id, r.investor_id)
    returning id into v_exp;
    update purchase_requests set status = 'Approved', expenditure_id = v_exp where id = p_id;
  end if;
  return json_build_object('ok', true);
end;
$$;
grant execute on function approve_purchase_request(uuid) to authenticated;

select refresh_all_commissions();
