-- migration_105.sql — v154: Order Profitability uses the same labour figure as the Actual cost window.
-- orders_cost_summary() now also returns 'manpower' (labour: monthly salary / days, split across orders a person worked on the same day).
-- Run after migration_104.sql. Safe to run twice.
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', greatest(coalesce((c->'totals'->>'other')::numeric, 0)
                 - coalesce((select sum(e.amount) from expenditures e where e.linked_order_id = o.id and e.category = 'Commission'), 0), 0),
      'manpower', coalesce((c->'totals'->>'manpower')::numeric, 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;
