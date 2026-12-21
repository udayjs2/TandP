-- migration_117.sql — v174: orders the customer never confirmed can be sent back to the lead (follow up again)
-- or closed as a Lost lead. The order is removed from Production; a copy is kept in orders_returned.
-- Run after migration_116.sql. Safe to run twice.
create table if not exists orders_returned (
  id uuid primary key default gen_random_uuid(),
  order_id uuid, order_number text, lead_id uuid references sales_leads(id) on delete set null,
  outcome text not null check (outcome in ('back','lost')),
  reason text not null, order_snapshot jsonb,
  done_by text, done_at timestamptz not null default now()
);
alter table orders_returned enable row level security;
drop policy if exists orders_returned_select on orders_returned;
create policy orders_returned_select on orders_returned for select using (
  is_admin() or my_role() in ('pm','gm') or is_sales_manager()
  or exists (select 1 from sales_leads l where l.id = lead_id and l.salesperson_id = my_employee_id()));

create or replace function return_order_to_lead(p_order uuid, p_outcome text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; l sales_leads%rowtype; who text; today date := (now() at time zone 'Asia/Kolkata')::date; newstat text; note text; t text; has_work boolean;
begin
  if p_outcome not in ('back','lost') then return jsonb_build_object('ok', false, 'error', 'Choose: send back to lead, or mark the lead Lost.'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return jsonb_build_object('ok', false, 'error', 'Write the reason (for example: customer not responding).'); end if;
  select * into o from orders where id = p_order for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if o.lead_id is null then return jsonb_build_object('ok', false, 'error', 'This order has no lead behind it, so it cannot be sent back to a lead.'); end if;
  select * into l from sales_leads where id = o.lead_id for update;
  if not (coalesce(is_admin(), false) or coalesce(my_role() in ('pm','gm'), false) or coalesce(is_sales_manager(), false) or coalesce(l.salesperson_id = my_employee_id(), false)) then
    return jsonb_build_object('ok', false, 'error', 'Not allowed.');
  end if;
  if o.status <> 'Not Started' then return jsonb_build_object('ok', false, 'error', 'Only an order that has not started production can be sent back.'); end if;
  if o.agreement_status = 'Agreed' then return jsonb_build_object('ok', false, 'error', 'The customer has already agreed to this order.'); end if;
  foreach t in array array['cutting_entries','order_progress','order_deliveries','order_assignments','dispatch_lots'] loop
    if to_regclass(t) is not null then
      execute format('select exists (select 1 from %I where order_id = $1)', t) into has_work using o.id;
      if has_work then
        return jsonb_build_object('ok', false, 'error', 'Work has already been recorded on this order (cutting, progress, assignment or delivery), so it cannot be sent back.');
      end if;
    end if;
  end loop;
  select coalesce(name, email, 'User') into who from profiles where id = auth.uid();

  insert into orders_returned (order_id, order_number, lead_id, outcome, reason, order_snapshot, done_by)
  values (o.id, o.order_number, o.lead_id, p_outcome, trim(p_reason), to_jsonb(o), who);
  delete from orders where id = o.id;

  if p_outcome = 'back' then
    newstat := case when coalesce(l.quotation_value, 0) > 0 then 'Quotation Sent' else 'Interested' end;
    update sales_leads set status = newstat, lost_reason = null, next_followup_date = today + 3, last_activity_at = now() where id = l.id;
    note := 'Order ' || o.order_number || ' sent back to the lead by ' || who || ': ' || trim(p_reason) || '. Follow up with the customer again.';
    insert into lead_actions (lead_id, action, due_date, assigned_to, status, created_by_name)
    values (l.id, 'Follow up: order ' || o.order_number || ' was sent back to the lead (' || trim(p_reason) || ')', today + 3, l.salesperson_id, 'Open', who);
  else
    update lead_actions set status = 'Cancelled', outcome = 'Lead closed as lost', done_at = now(), done_by_name = who
     where lead_id = l.id and status in ('Open', 'In Progress');
    update sales_leads set status = 'Lost', lost_reason = trim(p_reason), next_followup_date = null, last_activity_at = now() where id = l.id;
    note := 'Order ' || o.order_number || ' removed and the lead marked Lost by ' || who || ': ' || trim(p_reason) || '.';
  end if;
  insert into lead_activities (lead_id, kind, activity_date, notes, logged_by) values (l.id, 'Note', today, note, who);
  return jsonb_build_object('ok', true, 'lead', l.lead_number);
end $$;
revoke all on function return_order_to_lead(uuid, text, text) from public;
grant execute on function return_order_to_lead(uuid, text, text) to authenticated;
notify pgrst, 'reload schema';
