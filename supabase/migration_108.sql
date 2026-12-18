-- v158: merge small leftover fabric entries (same fabric type + colour, each under 10 kg and under 10 m) into one entry,
-- after Admin / HR / GM / PM approval. Safe to re-run. Run after migration_107.sql.

create table if not exists fabric_merge_requests (
  id uuid primary key default gen_random_uuid(),
  fabric_ids uuid[] not null,
  entries jsonb not null default '[]',        -- snapshot when requested: [{id, fabric_type, color, supplier, stock_kg, stock_meters}]
  fabric_type text, color text,
  total_kg numeric default 0, total_meters numeric default 0,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  requested_by uuid, requested_by_name text, requested_at timestamptz default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text,
  merged_into uuid,
  merged_kg numeric, merged_meters numeric
);
alter table fabric_merge_requests enable row level security;
drop policy if exists fabric_merge_select on fabric_merge_requests;
create policy fabric_merge_select on fabric_merge_requests for select
  using (my_role() in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl'));
do $$ begin alter publication supabase_realtime add table fabric_merge_requests; exception when others then null; end $$;

-- groups of active entries that qualify: same type + colour, each below 10 kg and below 10 m, at least two of them
create or replace function fabric_merge_suggestions() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl') then raise exception 'Not allowed'; end if;
  return coalesce((
    select json_agg(g order by g.fabric_type, g.color) from (
      select min(f.fabric_type) as fabric_type, coalesce(min(f.color), '') as color,
             sum(coalesce(f.stock_kg, 0)) as total_kg, sum(coalesce(f.stock_meters, 0)) as total_meters,
             count(distinct f.weight_gsm) filter (where f.weight_gsm is not null) > 1 as gsm_differs,
             exists (select 1 from fabric_merge_requests r where r.status = 'Pending' and r.fabric_ids && array_agg(f.id)) as pending,
             json_agg(json_build_object('id', f.id, 'supplier', f.supplier, 'weight_gsm', f.weight_gsm,
                      'stock_kg', coalesce(f.stock_kg, 0), 'stock_meters', coalesce(f.stock_meters, 0)) order by f.created_at) as entries,
             json_agg(f.id order by f.created_at) as ids
        from inventory_fabric f
       where f.exhausted_at is null
         and coalesce(f.stock_kg, 0) < 10 and coalesce(f.stock_meters, 0) < 10
         and (coalesce(f.stock_kg, 0) > 0 or coalesce(f.stock_meters, 0) > 0)
       group by lower(trim(f.fabric_type)), lower(trim(coalesce(f.color, '')))
      having count(*) >= 2
    ) g), '[]'::json);
end $$;
grant execute on function fabric_merge_suggestions() to authenticated;

create or replace function fabric_merge_request(p_ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_n int; v_groups int; v_low int; v_id uuid; v_ent jsonb; v_type text; v_color text;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl') then raise exception 'Not allowed'; end if;
  select count(*), count(distinct (lower(trim(fabric_type)) || '|' || lower(trim(coalesce(color, ''))))),
         count(*) filter (where exhausted_at is null and coalesce(stock_kg, 0) < 10 and coalesce(stock_meters, 0) < 10)
    into v_n, v_groups, v_low from inventory_fabric where id = any(p_ids);
  if coalesce(array_length(p_ids, 1), 0) < 2 or v_n <> array_length(p_ids, 1) then raise exception 'Pick at least two fabric entries'; end if;
  if v_groups <> 1 then raise exception 'Only entries of the same fabric type and colour can be merged'; end if;
  if v_low <> v_n then raise exception 'Every entry must have less than 10 kg and less than 10 m left'; end if;
  if exists (select 1 from fabric_merge_requests r where r.status = 'Pending' and r.fabric_ids && p_ids) then
    raise exception 'A merge request for these entries is already waiting for approval';
  end if;
  select jsonb_agg(jsonb_build_object('id', id, 'fabric_type', fabric_type, 'color', color, 'supplier', supplier,
                   'stock_kg', coalesce(stock_kg, 0), 'stock_meters', coalesce(stock_meters, 0)) order by created_at),
         min(fabric_type), min(color) into v_ent, v_type, v_color from inventory_fabric where id = any(p_ids);
  insert into fabric_merge_requests (fabric_ids, entries, fabric_type, color, total_kg, total_meters, requested_by, requested_by_name)
  select p_ids, v_ent, v_type, v_color, sum(coalesce(stock_kg, 0)), sum(coalesce(stock_meters, 0)), auth.uid(),
         (select name from profiles where id = auth.uid())
    from inventory_fabric where id = any(p_ids)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function fabric_merge_request(uuid[]) to authenticated;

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
