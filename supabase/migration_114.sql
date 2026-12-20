-- v165: approval process for deletes. Anyone except the Admin who deletes an entry does not delete it: a delete request goes to the
-- approvers and the entry stays until the Admin approves. When the Admin deletes, it is written to the operational log
-- ("Admin <name> deleted <entry> made by <x>"). Run after migration_113.sql. Safe to re-run.

create table if not exists operational_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid, actor_name text, actor_role text,
  action text not null,                 -- delete, delete_requested, delete_approved, delete_rejected, delete_cancelled
  table_name text, entry_id text, entry_label text, entry_made_by text,
  message text not null,
  details jsonb
);
create index if not exists operational_log_at on operational_log (at desc);
alter table operational_log enable row level security;
drop policy if exists operational_log_select on operational_log;
create policy operational_log_select on operational_log for select using (my_role() in ('admin', 'gm', 'pm', 'hr'));
do $$ begin alter publication supabase_realtime add table operational_log; exception when others then null; end $$;

create table if not exists delete_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'row' check (kind in ('row', 'rpc')),
  table_name text not null,
  entry_id text not null,
  entry_label text, entry_made_by text,
  entry_data jsonb,
  rpc_name text, rpc_param text,         -- for deletes that run a function (stock reversals etc.): the internal function to run on approval
  requested_by uuid, requested_by_name text, requested_by_role text,
  required_roles text[] not null default '{admin}',   -- who is asked; the Admin's approval is always mandatory
  approvals jsonb not null default '[]',               -- [{role, name, decision, note, at}]
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  requested_at timestamptz default now(),
  decided_by_name text, decided_at timestamptz, decision_note text
);
create index if not exists delete_requests_status on delete_requests (status, requested_at desc);
alter table delete_requests enable row level security;
drop policy if exists delete_requests_select on delete_requests;
create policy delete_requests_select on delete_requests for select
  using (requested_by = auth.uid() or my_role() = any (required_roles) or my_role() = 'admin');
do $$ begin alter publication supabase_realtime add table delete_requests; exception when others then null; end $$;

-- ---------- helpers
create or replace function tp_row_label(j jsonb, tbl text) returns text language plpgsql immutable as $$
declare k text; v text;
begin
  foreach k in array array['order_number','invoice_number','quote_number','lead_number','claim_number','number','name','company_name','customer_name','title','item_description','action','description','fabric_type','part_name','vendor','model','garment_type','reason','label','email','student_name','size','purpose'] loop
    v := nullif(trim(j->>k), '');
    if v is not null then return left(v, 120); end if;
  end loop;
  return replace(tbl, '_', ' ') || ' ' || left(coalesce(j->>'id', ''), 8);
end $$;

create or replace function tp_row_made_by(j jsonb) returns text language plpgsql stable security definer set search_path = public as $$
declare k text; v text;
begin
  foreach k in array array['created_by_name','logged_by','submitted_by','requested_by_name','added_by','entered_by','recorded_by','received_by','updated_by','created_by','requested_by','salesperson_name'] loop
    v := nullif(trim(j->>k), '');
    if v is not null then
      if v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select name into v from profiles where id = v::uuid;
        if v is not null then return v; end if;
      else return left(v, 80); end if;
    end if;
  end loop;
  return null;
end $$;

create or replace function tp_oplog(p_action text, p_table text, p_id text, p_label text, p_made_by text, p_msg text, p_details jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into operational_log (actor_id, actor_name, actor_role, action, table_name, entry_id, entry_label, entry_made_by, message, details)
  values (auth.uid(), (select name from profiles where id = auth.uid()), my_role(), p_action, p_table, p_id, p_label, p_made_by, p_msg, p_details);
end $$;

-- who is asked to approve a delete, by the role of the person deleting (the Admin is always included and always mandatory)
create or replace function tp_delete_approvers(p_role text) returns text[] language sql immutable as $$
  select case p_role when 'pm' then array['gm', 'admin', 'hr'] when 'gm' then array['admin', 'hr'] when 'hr' then array['admin', 'gm']
                     else array['admin', 'gm', 'hr'] end
$$;

create or replace function tp_delete_request_create(p_kind text, p_table text, p_id text, p_row jsonb, p_rpc text, p_param text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := my_role(); v_name text; v_label text; v_by text;
begin
  select id into v_id from delete_requests where status = 'Pending' and table_name = p_table and entry_id = p_id;
  if v_id is not null then return v_id; end if;
  select name into v_name from profiles where id = auth.uid();
  v_label := tp_row_label(coalesce(p_row, '{}'::jsonb), p_table); v_by := tp_row_made_by(coalesce(p_row, '{}'::jsonb));
  insert into delete_requests (kind, table_name, entry_id, entry_label, entry_made_by, entry_data, rpc_name, rpc_param, requested_by, requested_by_name, requested_by_role, required_roles)
  values (p_kind, p_table, p_id, v_label, v_by, p_row, p_rpc, p_param, auth.uid(), v_name, v_role, tp_delete_approvers(v_role)) returning id into v_id;
  perform tp_oplog('delete_requested', p_table, p_id, v_label, v_by,
    coalesce(v_name, 'Someone') || ' (' || coalesce(v_role, '?') || ') asked to delete ' || replace(p_table, '_', ' ') || ' "' || v_label || '"' || coalesce(' made by ' || v_by, '') || ' — waiting for approval');
  return v_id;
end $$;

-- ---------- the guard on tables (row deletes sent straight from the app)
create or replace function trg_guard_delete() returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text; v_row jsonb; v_label text; v_by text; v_name text;
begin
  -- cascades, deletes made inside other triggers, the SQL editor / service role (no signed-in user) and approved deletes pass
  if pg_trigger_depth() > 1 or auth.uid() is null or coalesce(current_setting('tp.delete_bypass', true), '') = 'on' then return old; end if;
  v_role := my_role();
  if v_role is null then return old; end if;
  v_row := to_jsonb(old);
  if v_role = 'admin' then
    v_label := tp_row_label(v_row, tg_table_name); v_by := tp_row_made_by(v_row);
    select name into v_name from profiles where id = auth.uid();
    perform tp_oplog('delete', tg_table_name, v_row->>'id', v_label, v_by,
      'Admin ' || coalesce(v_name, '') || ' deleted ' || replace(tg_table_name, '_', ' ') || ' "' || v_label || '"' || case when v_by is not null then ' — entry made by ' || v_by else '' end, v_row);
    return old;
  end if;
  perform tp_delete_request_create('row', tg_table_name, v_row->>'id', v_row, null, null);
  return null;   -- the entry stays until the Admin approves
end $$;

do $$
declare t text;
begin
  foreach t in array array['purchase_requests','order_labor','vendors','user_module_access','stage_crew','size_systems','size_chart_ref','sales_leads','sales_customers','role_invitations','price_estimates','orders','order_payments','order_deliveries','operation_output','measurement_students','measurement_records','loans','loan_payments','lead_actions','kids_dresses','kids_dress_sizes','kids_dress_images','invoices','investors','investments','inventory_spare_parts','inventory_machines','inventory_fabric','inventory_items','holidays','garment_types','garment_rates','fabric_rates','expense_claims','expenditures','estimate_fabrics','employees','employee_advances','device_sync_keys','customer_visits','customer_reminders','customer_contacts','ai_whatsapp_users'] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'id') then
      execute format('drop trigger if exists guard_delete on public.%I', t);
      execute format('create trigger guard_delete before delete on public.%I for each row execute function trg_guard_delete()', t);
    end if;
  end loop;
end $$;

-- ---------- deletes that run a function (they also reverse stock, totals…): the function itself is wrapped
-- name, parameter, return type, table the entry lives in
do $w$
declare r record; v_arg text;
begin
  for r in select * from (values
    ('delete_cutting_entry', 'p_id', 'json', 'cutting_entries'), ('delete_stitch_log', 'p_id', 'json', 'cutting_stitch_log'),
    ('delete_damage', 'p_id', 'json', 'cutting_damage'), ('delete_dispatch_lot', 'p_lot', 'json', 'dispatch_lots'),
    ('delete_user_account', 'p_user_id', 'json', 'profiles'), ('collar_cuff_delete', 'p_id', 'json', 'collar_cuff_items'),
    ('cutting_handover_remove', 'p_id', 'jsonb', 'cutting_handovers'), ('delete_assignment', 'p_id', 'json', 'order_assignments')
  ) as x(fn, prm, ret, tbl) loop
    if to_regprocedure('public.' || r.fn || '(uuid)') is not null and to_regprocedure('public.' || r.fn || '__run(uuid)') is null then
      execute format('alter function public.%I(uuid) rename to %I', r.fn, r.fn || '__run');
      execute format('revoke all on function public.%I(uuid) from public, anon, authenticated', r.fn || '__run');
      execute format($f$
        create function public.%1$I(%2$I uuid) returns %3$s language plpgsql security definer set search_path = public as $b$
        declare g text; res %3$s;
        begin
          g := tp_delete_gate('rpc', %4$L, %2$I::text, %5$L, %2$L);
          if g = 'pending' then return json_build_object('ok', true, 'pending', true, 'message', 'Delete request sent for approval')::%3$s; end if;
          res := public.%5$I(%2$I);
          if coalesce((to_jsonb(res)->>'ok'), 'true') <> 'false' and g = 'admin' then perform tp_delete_log_admin(%4$L, %2$I::text); end if;
          return res;
        end $b$$f$, r.fn, r.prm, r.ret, r.tbl, r.fn || '__run');
      execute format('grant execute on function public.%I(uuid) to authenticated', r.fn);
    end if;
  end loop;
end $w$;

-- decides for a function-based delete: 'go' (service / no user), 'admin' (go, then log), 'pending' (request created)
create or replace function tp_delete_gate(p_kind text, p_table text, p_id text, p_rpc text, p_param text) returns text
language plpgsql security definer set search_path = public as $$
declare v_role text; v_row jsonb;
begin
  if auth.uid() is null or coalesce(current_setting('tp.delete_bypass', true), '') = 'on' then return 'go'; end if;
  v_role := my_role();
  if v_role is null then return 'go'; end if;
  if v_role = 'admin' then
    begin
      execute format('select to_jsonb(t) from public.%I t where id::text = $1', p_table) into v_row using p_id;
      perform set_config('tp.delete_snapshot', jsonb_build_object('label', tp_row_label(coalesce(v_row, '{}'::jsonb), p_table), 'by', tp_row_made_by(coalesce(v_row, '{}'::jsonb)), 'data', v_row)::text, true);
    exception when others then null; end;
    return 'admin';
  end if;
  begin
    execute format('select to_jsonb(t) from public.%I t where id::text = $1', p_table) into v_row using p_id;
  exception when others then v_row := null; end;
  if v_row is null then return 'go'; end if;   -- nothing there: let the function answer
  perform tp_delete_request_create('rpc', p_table, p_id, v_row, p_rpc, p_param);
  return 'pending';
end $$;

create or replace function tp_delete_log_admin(p_table text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text; v_snap jsonb; v_label text; v_by text;
begin
  begin v_snap := nullif(current_setting('tp.delete_snapshot', true), '')::jsonb; exception when others then v_snap := null; end;
  v_label := coalesce(v_snap->>'label', left(p_id, 8)); v_by := v_snap->>'by';
  select name into v_name from profiles where id = auth.uid();
  perform tp_oplog('delete', p_table, p_id, v_label, v_by,
    'Admin ' || coalesce(v_name, '') || ' deleted ' || replace(p_table, '_', ' ') || ' "' || v_label || '"' || case when v_by is not null then ' — entry made by ' || v_by else '' end, v_snap->'data');
end $$;

-- ---------- decisions
create or replace function delete_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare r delete_requests%rowtype; v_role text := my_role(); v_name text; v_res json; v_msg text;
begin
  select * into r from delete_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already %', lower(r.status); end if;
  if v_role <> 'admin' and not (v_role = any (r.required_roles)) then raise exception 'You are not one of the approvers for this request'; end if;
  select name into v_name from profiles where id = auth.uid();

  if not p_approve then
    update delete_requests set status = 'Rejected', decided_by_name = v_name, decided_at = now(), decision_note = p_note,
           approvals = approvals || jsonb_build_array(jsonb_build_object('role', v_role, 'name', v_name, 'decision', 'Rejected', 'note', p_note, 'at', now())) where id = p_id;
    perform tp_oplog('delete_rejected', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
      coalesce(v_role, '') || ' ' || coalesce(v_name, '') || ' rejected the request by ' || coalesce(r.requested_by_name, '?') || ' to delete ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '"');
    return json_build_object('status', 'Rejected');
  end if;

  if v_role <> 'admin' then
    -- GM / HR agree, but the entry is only deleted once the Admin approves
    if exists (select 1 from jsonb_array_elements(r.approvals) a where a->>'role' = v_role and a->>'decision' = 'Approved') then raise exception 'You have already approved this; it is waiting for the Admin'; end if;
    update delete_requests set approvals = approvals || jsonb_build_array(jsonb_build_object('role', v_role, 'name', v_name, 'decision', 'Approved', 'note', p_note, 'at', now())) where id = p_id;
    perform tp_oplog('delete_endorsed', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
      coalesce(v_role, '') || ' ' || coalesce(v_name, '') || ' agreed to delete ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '" — Admin approval still needed');
    return json_build_object('status', 'Pending', 'waiting_for', 'admin');
  end if;

  -- Admin approves: do the delete
  perform set_config('tp.delete_bypass', 'on', true);
  if r.kind = 'rpc' then
    execute format('select to_json(public.%I($1::uuid))', r.rpc_name) into v_res using r.entry_id;
    if coalesce(v_res->>'ok', 'true') = 'false' then raise exception 'Could not delete: %', coalesce(v_res->>'error', 'the delete was refused'); end if;
  else
    execute format('delete from public.%I where id::text = $1', r.table_name) using r.entry_id;
  end if;
  perform set_config('tp.delete_bypass', 'off', true);
  update delete_requests set status = 'Approved', decided_by_name = v_name, decided_at = now(), decision_note = p_note,
         approvals = approvals || jsonb_build_array(jsonb_build_object('role', 'admin', 'name', v_name, 'decision', 'Approved', 'note', p_note, 'at', now())) where id = p_id;
  perform tp_oplog('delete_approved', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
    'Admin ' || coalesce(v_name, '') || ' approved and deleted ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '"' || coalesce(' — entry made by ' || r.entry_made_by, '') || ' — requested by ' || coalesce(r.requested_by_name, '?') || ' (' || coalesce(r.requested_by_role, '?') || ')', r.entry_data);
  return json_build_object('status', 'Approved');
end $$;
grant execute on function delete_request_decide(uuid, boolean, text) to authenticated;

create or replace function delete_request_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r delete_requests%rowtype;
begin
  select * into r from delete_requests where id = p_id for update;
  if not found or r.status <> 'Pending' then raise exception 'No pending request'; end if;
  if r.requested_by is distinct from auth.uid() and my_role() <> 'admin' then raise exception 'Only the person who asked (or the Admin) can withdraw it'; end if;
  update delete_requests set status = 'Cancelled', decided_at = now(), decided_by_name = (select name from profiles where id = auth.uid()) where id = p_id;
  perform tp_oplog('delete_cancelled', r.table_name, r.entry_id, r.entry_label, r.entry_made_by, 'Delete request for ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '" was withdrawn');
end $$;
grant execute on function delete_request_cancel(uuid) to authenticated;

-- lets the app tell the person their delete went for approval (the entry is still there)
create or replace function delete_request_recent(p_table text default null) returns json
language sql stable security definer set search_path = public as $$
  select to_json(r) from (select id, table_name, entry_label, required_roles from delete_requests
    where requested_by = auth.uid() and status = 'Pending' and requested_at > now() - interval '20 seconds' and (p_table is null or table_name = p_table)
    order by requested_at desc limit 1) r
$$;
grant execute on function delete_request_recent(text) to authenticated;

-- the manual received-fabric remove (v162) now returns json so it can report "sent for approval"
drop function if exists fabric_receipt_delete(uuid);
create or replace function fabric_receipt_delete__run(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  delete from fabric_receipts where id = p_id and manual;
  if not found then raise exception 'Only a quantity added by hand can be removed'; end if;
  return json_build_object('ok', true);
end $$;
revoke all on function fabric_receipt_delete__run(uuid) from public, anon, authenticated;
create or replace function fabric_receipt_delete(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare g text; res json;
begin
  g := tp_delete_gate('rpc', 'fabric_receipts', p_id::text, 'fabric_receipt_delete__run', 'p_id');
  if g = 'pending' then return json_build_object('ok', true, 'pending', true, 'message', 'Delete request sent for approval'); end if;
  res := fabric_receipt_delete__run(p_id);
  if g = 'admin' then perform tp_delete_log_admin('fabric_receipts', p_id::text); end if;
  return res;
end $$;
grant execute on function fabric_receipt_delete(uuid) to authenticated;

-- the fabric merge removes the small entries as part of an approved merge: not a delete that needs its own approval
create or replace function fabric_merge_decide(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  r fabric_merge_requests%rowtype; v_keep uuid; v_kg numeric; v_m numeric; v_pk numeric; v_pm numeric;
  v_sup text; v_notes text; v_name text; c record; v_cnt int; v_low int; v_groups int;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm') then raise exception 'Only Admin, HR, GM or PM can decide a merge'; end if;
  select * into r from fabric_merge_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already %', lower(r.status); end if;
  select name into v_name from profiles where id = auth.uid();

  if not p_approve then
    update fabric_merge_requests set status = 'Rejected', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note where id = p_id;
    return json_build_object('status', 'Rejected');
  end if;

  -- stock may have moved since the request was raised: check again on today's numbers
  select count(*), count(*) filter (where exhausted_at is null and coalesce(stock_kg, 0) < 10 and coalesce(stock_meters, 0) < 10),
         count(distinct (lower(trim(fabric_type)) || '|' || lower(trim(coalesce(color, '')))))
    into v_cnt, v_low, v_groups from inventory_fabric where id = any(r.fabric_ids);
  if v_cnt < 2 or v_groups <> 1 or v_low <> v_cnt then
    raise exception 'The stock changed since this was requested (an entry was used up, removed, or is now 10 kg / 10 m or more). Reject this request and raise a new one.';
  end if;

  select id into v_keep from inventory_fabric where id = any(r.fabric_ids) order by created_at, id limit 1;
  select sum(coalesce(stock_kg, 0)), sum(coalesce(stock_meters, 0)),
         case when sum(coalesce(stock_kg, 0)) > 0 and bool_or(price_per_kg is not null) then sum(coalesce(price_per_kg, 0) * coalesce(stock_kg, 0)) / nullif(sum(case when price_per_kg is not null then coalesce(stock_kg, 0) end), 0) end,
         case when sum(coalesce(stock_meters, 0)) > 0 and bool_or(price_per_meter is not null) then sum(coalesce(price_per_meter, 0) * coalesce(stock_meters, 0)) / nullif(sum(case when price_per_meter is not null then coalesce(stock_meters, 0) end), 0) end,
         string_agg(distinct nullif(trim(supplier), ''), ' / ')
    into v_kg, v_m, v_pk, v_pm, v_sup from inventory_fabric where id = any(r.fabric_ids);
  select notes into v_notes from inventory_fabric where id = v_keep;

  -- point everything that referenced the other entries (orders' fabric usage, cutting, receipts, rates…) at the surviving one
  for c in
    select cl.relname as tbl, a.attname as col
      from pg_constraint k
      join pg_class cl on cl.oid = k.conrelid
      join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
     where k.contype = 'f' and k.confrelid = 'public.inventory_fabric'::regclass and array_length(k.conkey, 1) = 1
  loop
    execute format('update public.%I set %I = $1 where %I = any($2)', c.tbl, c.col, c.col) using v_keep, array_remove(r.fabric_ids, v_keep);
  end loop;

  perform set_config('tp.delete_bypass', 'on', true);   -- part of an approved merge, not a delete that needs its own approval
  delete from inventory_fabric where id = any(r.fabric_ids) and id <> v_keep;
  update inventory_fabric set stock_kg = v_kg, stock_meters = v_m,
         price_per_kg = coalesce(round(v_pk, 2), price_per_kg), price_per_meter = coalesce(round(v_pm, 2), price_per_meter),
         supplier = coalesce(v_sup, supplier),
         notes = trim(both E'\n ' from coalesce(v_notes, '') || E'\nMerged on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD-MM-YYYY') || ' from ' || array_length(r.fabric_ids, 1) || ' entries (' || coalesce(v_sup, '') || ')')
   where id = v_keep;
  update fabric_merge_requests set status = 'Approved', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note,
         merged_into = v_keep, merged_kg = v_kg, merged_meters = v_m where id = p_id;
  return json_build_object('status', 'Approved', 'fabric_id', v_keep, 'stock_kg', v_kg, 'stock_meters', v_m);
end $$;
grant execute on function fabric_merge_decide(uuid, boolean, text) to authenticated;
