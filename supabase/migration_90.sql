-- migration_90.sql — v132: hand-over of an approved cutting bundle to a stitching team lead (name + count).
-- Run after migration_89.sql. Safe to run twice.

create table if not exists cutting_handovers (
  id uuid primary key default gen_random_uuid(),
  cutting_entry_id uuid not null references cutting_entries(id) on delete cascade,
  team_lead_id uuid references employees(id) on delete set null,
  team_lead_name text not null,
  qty int not null check (qty > 0),
  note text,
  handed_by text,
  handed_at timestamptz not null default now()
);
create index if not exists cutting_handovers_entry_idx on cutting_handovers(cutting_entry_id);
alter table cutting_handovers enable row level security;
drop policy if exists cutting_handovers_read on cutting_handovers;
create policy cutting_handovers_read on cutting_handovers for select to authenticated using (true);

create or replace function cutting_handover_add(p_entry uuid, p_team_lead uuid, p_name text, p_qty int, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; total int; given int; nm text := nullif(trim(coalesce(p_name, '')), ''); who text;
begin
  if my_role() not in ('admin','hr','gm','pm','cutting_master','cutting') then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into e from cutting_entries where id = p_entry for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Cutting entry not found.'); end if;
  if e.status <> 'Approved' then return jsonb_build_object('ok', false, 'error', 'The cutting must be approved before it is handed over.'); end if;
  if coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter the count handed over.'); end if;
  if p_team_lead is not null then select name into nm from employees where id = p_team_lead; end if;
  if nm is null then return jsonb_build_object('ok', false, 'error', 'Enter the team leader name.'); end if;
  select coalesce(sum((v.value)::numeric), 0)::int into total from jsonb_each_text(e.sizes) v(key, value);
  select coalesce(sum(qty), 0) into given from cutting_handovers where cutting_entry_id = p_entry;
  if given + p_qty > total then return jsonb_build_object('ok', false, 'error', 'Only ' || (total - given) || ' pieces are left in this bundle (cut ' || total || ', already handed over ' || given || ').'); end if;
  select name into who from profiles where id = auth.uid();
  insert into cutting_handovers (cutting_entry_id, team_lead_id, team_lead_name, qty, note, handed_by) values (p_entry, p_team_lead, nm, p_qty, nullif(trim(coalesce(p_note, '')), ''), who);
  return jsonb_build_object('ok', true, 'remaining', total - given - p_qty);
end $$;
grant execute on function cutting_handover_add(uuid, uuid, text, int, text) to authenticated;

create or replace function cutting_handover_remove(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin','hr','gm','pm') then return jsonb_build_object('ok', false, 'error', 'Only the Production Manager / Admin can remove a hand-over.'); end if;
  delete from cutting_handovers where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function cutting_handover_remove(uuid) to authenticated;
