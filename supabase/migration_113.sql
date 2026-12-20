-- v164: lead actions with progress updates. Actions pulled from lead notes, "In Progress" state, a log of regular updates per action,
-- completed actions move to Completed. Run after migration_112.sql. Safe to re-run.

alter table lead_actions add column if not exists progress int not null default 0;
alter table lead_actions add column if not exists kind text not null default 'manual';     -- 'followup' (from a next follow-up date), 'note' (taken from notes), 'manual'
alter table lead_actions add column if not exists source_text text;                       -- the note wording it came from (used to avoid adding it twice)
alter table lead_actions add column if not exists last_update_at timestamptz;
alter table lead_actions drop constraint if exists lead_actions_progress_check;
alter table lead_actions add constraint lead_actions_progress_check check (progress between 0 and 100);
alter table lead_actions drop constraint if exists lead_actions_status_check;
alter table lead_actions add constraint lead_actions_status_check check (status in ('Open', 'In Progress', 'Done', 'Cancelled'));
update lead_actions set kind = 'followup' where kind = 'manual' and source_activity_id is not null and action like 'Follow up:%';
update lead_actions set progress = 100 where status = 'Done' and progress < 100;

create table if not exists lead_action_updates (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references lead_actions(id) on delete cascade,
  note text not null,
  progress int check (progress between 0 and 100),
  created_by_name text,
  created_at timestamptz default now()
);
create index if not exists lead_action_updates_idx on lead_action_updates (action_id, created_at desc);
alter table lead_action_updates enable row level security;
drop policy if exists lead_action_updates_select on lead_action_updates;
drop policy if exists lead_action_updates_insert on lead_action_updates;
drop policy if exists lead_action_updates_delete on lead_action_updates;
create policy lead_action_updates_select on lead_action_updates for select using (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_action_updates_insert on lead_action_updates for insert with check (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_action_updates_delete on lead_action_updates for delete using (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
do $$ begin alter publication supabase_realtime add table lead_action_updates; exception when others then null; end $$;

-- an update moves the action forward: Open -> In Progress, and keeps the latest progress %
create or replace function lead_action_update_roll_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lead_actions set
    progress = case when status = 'Done' then 100 else coalesce(new.progress, progress) end,
    status = case when status = 'Open' then 'In Progress' else status end,
    last_update_at = now()
  where id = new.action_id;
  return null;
end $$;
drop trigger if exists lead_action_update_roll_up_trg on lead_action_updates;
create trigger lead_action_update_roll_up_trg after insert on lead_action_updates for each row execute function lead_action_update_roll_up();

-- completing an action sets it to 100%
create or replace function lead_action_complete() returns trigger
language plpgsql as $$
begin
  if new.status = 'Done' then new.progress := 100; if new.done_at is null then new.done_at := now(); end if;
  elsif old.status = 'Done' and new.status <> 'Done' then new.done_at := null; new.done_by_name := null; end if;
  return new;
end $$;
drop trigger if exists lead_action_complete_trg on lead_actions;
create trigger lead_action_complete_trg before update on lead_actions for each row execute function lead_action_complete();

-- a newly logged visit / call closes only the earlier automatic *follow-up* actions (not actions taken from notes)
create or replace function lead_activity_to_action() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sp uuid; v_text text;
begin
  if new.kind <> 'Note' then
    update lead_actions set status = 'Done', done_at = now(), done_by_name = new.logged_by,
           outcome = coalesce(outcome, 'Followed up on ' || to_char(new.activity_date, 'DD-MM-YYYY') || ' (' || new.kind || ')')
     where lead_id = new.lead_id and status in ('Open', 'In Progress') and kind = 'followup' and source_activity_id is not null and source_activity_id <> new.id;
  end if;
  if new.next_followup_date is not null and new.kind <> 'Note' then
    select salesperson_id into v_sp from sales_leads where id = new.lead_id;
    v_text := left(coalesce(nullif(trim(new.notes), ''), nullif(trim(new.requirements), ''), nullif(trim(new.customer_response), ''), 'Follow up'), 160);
    insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name, kind)
    values (new.lead_id, 'Follow up: ' || v_text, new.next_followup_date, v_sp, new.id, new.logged_by, 'followup');
  end if;
  return null;
end $$;
