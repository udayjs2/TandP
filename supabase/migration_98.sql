-- migration_98.sql — v143: Order Profitability uses the cost of what was actually USED (same figures as "Actual cost").
-- Run after migration_97.sql. Safe to run twice.
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', coalesce((c->'totals'->>'other')::numeric, 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;

-- Leads: the person who created a lead may also edit its contact details / address / notes, even if it was assigned to someone else.
drop policy if exists "leads_update" on sales_leads;
create policy "leads_update" on sales_leads for update
  using (is_sales_manager() or salesperson_id = my_employee_id() or created_by = auth.uid())
  with check (is_sales_manager() or salesperson_id = my_employee_id() or created_by = auth.uid());
