-- migration_127.sql — v198: GST on purchase requests, and the figures behind the Production Manager / General Manager KPI dashboards.
-- Run after migration_126.sql. Safe to run twice.
--
-- 1. purchase_requests gets base_amount (before GST), gst_percent (null = no GST chosen), gst_amount and vendor_gstin.
--    "amount" stays the TOTAL payable (GST included), so approvals, expenditures, payments and reports keep working unchanged.
-- 2. role_kpi_cost(): cost sheet (approved estimate, else the recorded cost sheet) versus actual cost per order, for Admin / GM / PM.
--    The cost sheets and actual costs are Finance-only tables, so the dashboards read them through this function.
-- 3. gm_kpi_finance(): monthly revenue / collections / expenses and the outstanding balance per order, for Admin / GM only.

alter table purchase_requests add column if not exists base_amount numeric;
alter table purchase_requests add column if not exists gst_percent numeric check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100));
alter table purchase_requests add column if not exists gst_amount numeric not null default 0;
alter table purchase_requests add column if not exists vendor_gstin text;

-- ============================================================ 2. cost sheet vs actual (Admin / GM / PM)
create or replace function role_kpi_cost(p_limit int default 40) returns json
language plpgsql stable security definer set search_path = public as $$
declare res json;
begin
  if coalesce(my_role(), '') not in ('admin', 'gm', 'pm') then raise exception 'Not allowed'; end if;
  select coalesce(json_agg(x order by x.created_at desc), '[]'::json) into res from (
    select o.id as order_id, o.order_number, o.customer_name, o.status, o.created_at,
           case when coalesce(f.approved_estimate, 0) > 0 then f.approved_estimate
                else coalesce(f.raw_material_cost, 0) + coalesce(f.labor_cost, 0) + coalesce(f.overhead_cost, 0) end as estimate,
           coalesce(((order_actual_cost_internal(o.id)::jsonb) -> 'totals' ->> 'total')::numeric, 0) as actual
      from order_finance f join orders o on o.id = f.order_id
     where coalesce(f.approved_estimate, 0) + coalesce(f.raw_material_cost, 0) + coalesce(f.labor_cost, 0) + coalesce(f.overhead_cost, 0) > 0
     order by o.created_at desc nulls last
     limit greatest(1, least(coalesce(p_limit, 40), 100))) x;
  return res;
end $$;
revoke execute on function role_kpi_cost(int) from public, anon;
grant execute on function role_kpi_cost(int) to authenticated;

-- ============================================================ 3. money figures for the GM (Admin / GM)
create or replace function gm_kpi_finance(p_months int default 6) returns json
language plpgsql stable security definer set search_path = public as $$
declare v_from date; v_months json; v_out json; v_total numeric;
begin
  if coalesce(my_role(), '') not in ('admin', 'gm') then raise exception 'Not allowed'; end if;
  v_from := (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) - ((greatest(coalesce(p_months, 6), 1) - 1) || ' months')::interval)::date;
  select coalesce(json_agg(json_build_object(
      'month', m.mk,
      'revenue',   coalesce((select sum(i.amount) from invoices i where coalesce(i.invoice_type, 'invoice') <> 'proforma' and to_char(i.issue_date, 'YYYY-MM') = m.mk), 0),
      'collected', coalesce((select sum(p.amount) from order_payments p where to_char(p.payment_date, 'YYYY-MM') = m.mk), 0),
      'expenses',  coalesce((select sum(e.amount) from expenditures e where to_char(e.expense_date, 'YYYY-MM') = m.mk), 0)
    ) order by m.mk), '[]'::json) into v_months
    from (select to_char(d, 'YYYY-MM') as mk
            from generate_series(v_from::timestamp, date_trunc('month', (now() at time zone 'Asia/Kolkata'))::timestamp, interval '1 month') d) m;

  with inv as (select linked_order_id as oid, sum(amount) as invoiced from invoices
                where linked_order_id is not null and coalesce(invoice_type, 'invoice') <> 'proforma' group by 1),
       pay as (select order_id as oid, sum(amount) as paid from order_payments where order_id is not null group by 1),
       bal as (select o.id, o.order_number, o.customer_name, o.status, inv.invoiced, coalesce(pay.paid, 0) as paid,
                      inv.invoiced - coalesce(pay.paid, 0) as balance
                 from inv join orders o on o.id = inv.oid left join pay on pay.oid = inv.oid
                where inv.invoiced - coalesce(pay.paid, 0) > 0.5)
  select coalesce(sum(balance), 0),
         coalesce((select json_agg(t) from (select order_number, customer_name, status, invoiced, paid, balance from bal order by balance desc limit 8) t), '[]'::json)
    into v_total, v_out from bal;

  return json_build_object('months', v_months, 'outstanding_total', v_total, 'outstanding', v_out);
end $$;
revoke execute on function gm_kpi_finance(int) from public, anon;
grant execute on function gm_kpi_finance(int) to authenticated;

notify pgrst, 'reload schema';
