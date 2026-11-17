-- v93 — Order spec (fabric / colours / trims), requirement planning, cutting plans, 3 quality gates.
-- Run after migration_70.sql. Safe to re-run.

-- ============================================================ 1. Order spec (one row per order)
create table if not exists order_specs (
  order_id uuid primary key references orders(id) on delete cascade,
  spec jsonb not null default '{}',          -- { tshirt:{…}, pant:{…}, other:{…} }
  photos jsonb not null default '{}',        -- { tshirt:[paths], pant:[paths] } in the 'bills' bucket
  requirements jsonb not null default '[]',  -- last calculated fabric + accessories lines
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table order_specs enable row level security;
drop policy if exists "order_specs_select" on order_specs;
drop policy if exists "order_specs_write" on order_specs;
create policy "order_specs_select" on order_specs for select using (auth.role() = 'authenticated');
create policy "order_specs_write" on order_specs for all
  using (my_role() in ('admin','hr','gm','pm','tl'))
  with check (my_role() in ('admin','hr','gm','pm','tl'));

-- ============================================================ 2. Cutting plan (size-wise counts sent to the cutting master)
create table if not exists order_cutting_plans (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_description text not null,
  sizes jsonb not null default '{}',           -- current plan, keys like "T-32"
  original_sizes jsonb not null default '{}',  -- as first sent
  extra jsonb not null default '[]',           -- [{description, quantity, note}] added by the cutting master
  source text not null default 'manual',       -- measurements | manual
  note text,
  sent_by text,
  sent_at timestamptz not null default now(),
  modified_by text,
  modified_at timestamptz,
  unique (order_id, item_description)
);
alter table order_cutting_plans enable row level security;
drop policy if exists "ocp_select" on order_cutting_plans;
drop policy if exists "ocp_write" on order_cutting_plans;
create policy "ocp_select" on order_cutting_plans for select using (auth.role() = 'authenticated');
create policy "ocp_write" on order_cutting_plans for all
  using (my_role() in ('admin','hr','gm','pm','tl','cutting_master','cutting','sales_manager'))
  with check (my_role() in ('admin','hr','gm','pm','tl','cutting_master','cutting','sales_manager'));

-- ============================================================ 3. Quality gates
-- Gate 1 = first stitched piece, Gate 2 = full professional checklist on the finished lot. Gate 3 = the existing order inspection.
create table if not exists order_flow (
  order_id uuid primary key references orders(id) on delete cascade,
  first_piece_status text not null default 'Not requested'
    check (first_piece_status in ('Not requested','Pending','Approved','Rejected')),
  first_piece_requested_by text, first_piece_requested_at timestamptz,
  first_piece_by text, first_piece_at timestamptz,
  tl_completed jsonb not null default '{}',     -- { item description: finished qty } submitted by the team lead
  tl_note text, tl_submitted_by text, tl_submitted_at timestamptz,
  pm_review_status text not null default 'Not submitted'
    check (pm_review_status in ('Not submitted','Pending','Approved','Rejected')),
  pm_review_by text, pm_review_at timestamptz, pm_review_note text,
  gate2_status text not null default 'Not started'
    check (gate2_status in ('Not started','Pending','Approved','Rejected')),
  gate2_by text, gate2_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table order_flow enable row level security;
drop policy if exists "order_flow_select" on order_flow;
create policy "order_flow_select" on order_flow for select using (auth.role() = 'authenticated');
-- writes only through the functions below

create table if not exists quality_gate_checks (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  gate text not null check (gate in ('G1','G2')),
  item_description text,
  size text,
  decision text not null check (decision in ('Approved','Rejected')),
  checks jsonb not null default '[]',       -- [{key,section,label,result: Pass|Fail|NA, severity, note}]
  measurements jsonb not null default '[]', -- [{point, chart, actual, tol, ok}]
  aql jsonb not null default '{}',          -- gate 2: lot / sample / defects found
  comments text,
  photos text[] default '{}',
  inspected_by uuid references profiles(id) on delete set null,
  inspected_by_name text,
  created_at timestamptz default now()
);
alter table quality_gate_checks enable row level security;
drop policy if exists "qgc_select" on quality_gate_checks;
create policy "qgc_select" on quality_gate_checks for select using (auth.role() = 'authenticated');

create or replace function flow_row(p_order uuid) returns void language sql security definer set search_path = public as $$
  insert into order_flow (order_id) values (p_order) on conflict (order_id) do nothing;
$$;

-- Team lead / PM / admin asks quality to check the first stitched piece
create or replace function request_first_piece(p_order uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','hr','gm','pm','tl') then return json_build_object('ok', false, 'error', 'Only the team lead, PM, GM or admin can request the first-piece check'); end if;
  perform flow_row(p_order);
  update order_flow set first_piece_status = 'Pending', first_piece_requested_by = v_name, first_piece_requested_at = now(), updated_at = now()
   where order_id = p_order and first_piece_status in ('Not requested','Rejected');
  return json_build_object('ok', true);
end $$;

-- Quality records a Gate 1 or Gate 2 inspection
create or replace function submit_gate_check(
  p_order uuid, p_gate text, p_item text, p_size text, p_decision text,
  p_checks jsonb, p_measurements jsonb, p_aql jsonb, p_comments text, p_photos text[]
) returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','quality_manager','qc') then return json_build_object('ok', false, 'error', 'Only the quality team can record this inspection'); end if;
  if p_gate not in ('G1','G2') or p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid request'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_comments), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if p_gate = 'G1' then
    if f.first_piece_status <> 'Pending' then return json_build_object('ok', false, 'error', 'No first-piece check is pending for this order'); end if;
  else
    if f.gate2_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Gate 2 is not open: the Production Manager must approve the team lead''s completed quantity first'); end if;
  end if;
  insert into quality_gate_checks (order_id, gate, item_description, size, decision, checks, measurements, aql, comments, photos, inspected_by, inspected_by_name)
  values (p_order, p_gate, p_item, p_size, p_decision, coalesce(p_checks,'[]'), coalesce(p_measurements,'[]'), coalesce(p_aql,'{}'), p_comments, coalesce(p_photos,'{}'), auth.uid(), v_name);
  if p_gate = 'G1' then
    update order_flow set first_piece_status = p_decision, first_piece_by = v_name, first_piece_at = now(), updated_at = now() where order_id = p_order;
  else
    update order_flow set gate2_status = p_decision, gate2_by = v_name, gate2_at = now(), updated_at = now(),
      pm_review_status = case when p_decision = 'Rejected' then 'Not submitted' else pm_review_status end
     where order_id = p_order;
  end if;
  return json_build_object('ok', true);
end $$;

-- Team lead hands in the finished quantity (only after Gate 1 is approved)
create or replace function tl_submit_completion(p_order uuid, p_completed jsonb, p_note text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','hr','gm','pm','tl') then return json_build_object('ok', false, 'error', 'Only the team lead can submit the completed quantity'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if f.first_piece_status <> 'Approved' then return json_build_object('ok', false, 'error', 'Quality Gate 1 (first piece) is not approved yet'); end if;
  if f.pm_review_status = 'Pending' then return json_build_object('ok', false, 'error', 'Already waiting for the Production Manager'); end if;
  update order_flow set tl_completed = coalesce(p_completed,'{}'), tl_note = p_note, tl_submitted_by = v_name, tl_submitted_at = now(),
    pm_review_status = 'Pending', pm_review_note = null, updated_at = now(),
    gate2_status = case when gate2_status = 'Rejected' then 'Not started' else gate2_status end
   where order_id = p_order;
  return json_build_object('ok', true);
end $$;

-- Production Manager reviews the team lead's quantity; approval opens Gate 2
create or replace function pm_review_completion(p_order uuid, p_decision text, p_note text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','gm','pm') then return json_build_object('ok', false, 'error', 'Only the Production Manager, GM or admin can review'); end if;
  if p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid decision'); end if;
  select * into f from order_flow where order_id = p_order for update;
  if not found or f.pm_review_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Nothing is waiting for review'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_note), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason so the team lead can fix it'); end if;
  update order_flow set pm_review_status = p_decision, pm_review_by = v_name, pm_review_at = now(), pm_review_note = p_note,
    gate2_status = case when p_decision = 'Approved' then 'Pending' else gate2_status end, updated_at = now()
   where order_id = p_order;
  return json_build_object('ok', true);
end $$;

-- Gate 3 (the existing order inspection) cannot approve an order whose flow has started until Gate 2 is approved.
create or replace function block_gate3_before_gate2() returns trigger language plpgsql security definer set search_path = public as $$
declare f order_flow%rowtype;
begin
  if new.decision = 'Approved' then
    select * into f from order_flow where order_id = new.order_id;
    if found and f.first_piece_status <> 'Not requested' and f.gate2_status <> 'Approved' then
      raise exception 'Quality Gate 2 must be approved before the final inspection (Gate 3)';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists quality_inspections_gate2_guard on quality_inspections;
create trigger quality_inspections_gate2_guard before insert on quality_inspections
  for each row execute function block_gate3_before_gate2();

-- Edit a purchase request that is still Pending (the person who raised it, or an admin)
create or replace function update_purchase_request(p_id uuid, p_data jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare r purchase_requests%rowtype; v_role text;
begin
  select role into v_role from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Only a pending request can be edited'); end if;
  if r.requested_by is distinct from auth.uid() and v_role not in ('admin','hr') then return json_build_object('ok', false, 'error', 'Only the requester or an admin can edit this'); end if;
  if r.gm_approved_at is not null or r.finance_approved_at is not null or r.admin_approved_at is not null then
    return json_build_object('ok', false, 'error', 'Approval has already started; reject it and raise a new request instead');
  end if;
  update purchase_requests set
    item = coalesce(nullif(p_data->>'item',''), item),
    quantity = case when p_data ? 'quantity' then nullif(p_data->>'quantity','')::numeric else quantity end,
    unit = case when p_data ? 'unit' then nullif(p_data->>'unit','') else unit end,
    amount = coalesce(nullif(p_data->>'amount','')::numeric, amount),
    vendor = case when p_data ? 'vendor' then nullif(p_data->>'vendor','') else vendor end,
    notes = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function request_first_piece(uuid) to authenticated;
grant execute on function submit_gate_check(uuid,text,text,text,text,jsonb,jsonb,jsonb,text,text[]) to authenticated;
grant execute on function tl_submit_completion(uuid,jsonb,text) to authenticated;
grant execute on function pm_review_completion(uuid,text,text) to authenticated;
grant execute on function update_purchase_request(uuid,jsonb) to authenticated;
