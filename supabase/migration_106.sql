-- migration_106.sql — v155: Admin / GM / PM can move an order's quality stage BACK, step by step, down to "before the first-piece check is requested".
-- Targets (earlier than the order's current stage only):
--   gate2         → Gate 2 waiting for the quality team again
--   pm_review     → Production Manager review pending again (Gate 2 not started)
--   tl_completion → team lead has to submit the finished quantity again
--   first_piece   → Gate 1 (first piece) waiting for the quality team again
--   request       → back to the start: first-piece check not yet requested
-- The old inspection records are kept as history; every move-back is logged in quality_flow_log with the reason.
-- Not allowed once the order is Shipped / Completed. Run after migration_105.sql. Safe to run twice.
create table if not exists quality_flow_log (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  from_stage text, to_stage text, reason text,
  by_name text, by_id uuid, created_at timestamptz not null default now()
);
alter table quality_flow_log enable row level security;
drop policy if exists "qfl_select" on quality_flow_log;
create policy "qfl_select" on quality_flow_log for select using (auth.role() = 'authenticated');

create or replace function flow_stage_rank(f order_flow) returns int language sql immutable as $$
  select case
    when f.gate2_status = 'Approved' then 5
    when f.pm_review_status = 'Approved' then 4
    when f.pm_review_status in ('Pending', 'Rejected') then 3
    when f.first_piece_status = 'Approved' then 2
    when f.first_piece_status in ('Pending', 'Rejected') then 1
    else 0 end;
$$;

create or replace function quality_move_back(p_order uuid, p_target text, p_reason text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype; o orders%rowtype; cur int; tgt int; names text[] := array['request','first_piece','tl_completion','pm_review','gate2','done'];
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin', 'gm', 'pm') then return json_build_object('ok', false, 'error', 'Only admin, GM or the Production Manager can move a quality stage back'); end if;
  if coalesce(trim(p_reason), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for moving it back'); end if;
  tgt := case p_target when 'request' then 0 when 'first_piece' then 1 when 'tl_completion' then 2 when 'pm_review' then 3 when 'gate2' then 4 else null end;
  if tgt is null then return json_build_object('ok', false, 'error', 'Unknown stage'); end if;
  select * into o from orders where id = p_order;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Shipped', 'Completed') then return json_build_object('ok', false, 'error', 'This order is already ' || o.status || ' — its quality stages can no longer be moved back'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  cur := flow_stage_rank(f);
  if tgt >= cur then return json_build_object('ok', false, 'error', 'Choose a stage earlier than the current one'); end if;

  -- reset everything after the target stage
  if tgt <= 3 then
    update order_flow set gate2_status = 'Not started', gate2_by = null, gate2_at = null where order_id = p_order;
  end if;
  if tgt <= 2 then
    update order_flow set pm_review_status = 'Not submitted', pm_review_by = null, pm_review_at = null, pm_review_note = null,
      tl_completed = '{}'::jsonb, tl_note = null, tl_submitted_by = null, tl_submitted_at = null where order_id = p_order;
  end if;
  if tgt = 0 then
    update order_flow set first_piece_status = 'Not requested', first_piece_requested_by = null, first_piece_requested_at = null, first_piece_by = null, first_piece_at = null where order_id = p_order;
  elsif tgt = 1 then
    update order_flow set first_piece_status = 'Pending', first_piece_by = null, first_piece_at = null, first_piece_requested_at = coalesce(first_piece_requested_at, now()) where order_id = p_order;
  elsif tgt = 3 then
    update order_flow set pm_review_status = 'Pending', pm_review_by = null, pm_review_at = null, pm_review_note = null where order_id = p_order;
  elsif tgt = 4 then
    update order_flow set gate2_status = 'Pending', gate2_by = null, gate2_at = null where order_id = p_order;
  end if;
  update order_flow set updated_at = now() where order_id = p_order;
  -- the final inspection (Gate 3) result no longer stands once an earlier gate is reopened
  if tgt <= 4 and o.quality_status <> 'Not inspected' then
    update orders set quality_status = 'Not inspected', quality_approved_at = null, quality_approved_by = null where id = p_order;
  end if;
  insert into quality_flow_log (order_id, from_stage, to_stage, reason, by_name, by_id)
  values (p_order, names[cur + 1], p_target, trim(p_reason), v_name, auth.uid());
  return json_build_object('ok', true);
end $$;
grant execute on function flow_stage_rank(order_flow) to authenticated;
grant execute on function quality_move_back(uuid, text, text) to authenticated;
