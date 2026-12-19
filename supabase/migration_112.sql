-- v163: Action tracker for leads. Every lead's follow-ups become actions with a due date, an owner and Open / Done status;
-- CRM & Sales -> Action Tracker lists them across all leads. Run after migration_111.sql. Safe to re-run.

create table if not exists lead_actions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references sales_leads(id) on delete cascade,
  action text not null,
  due_date date,
  assigned_to uuid references employees(id) on delete set null,
  status text not null default 'Open' check (status in ('Open', 'Done', 'Cancelled')),
  source_activity_id uuid references lead_activities(id) on delete set null,   -- set when it was created from a logged visit / follow-up
  outcome text,
  done_at timestamptz, done_by_name text,
  created_by_name text,
  created_at timestamptz default now()
);
create index if not exists lead_actions_lead_idx on lead_actions (lead_id, status);
create index if not exists lead_actions_due_idx on lead_actions (status, due_date);
alter table lead_actions enable row level security;

drop policy if exists lead_actions_select on lead_actions;
drop policy if exists lead_actions_insert on lead_actions;
drop policy if exists lead_actions_update on lead_actions;
drop policy if exists lead_actions_delete on lead_actions;
create policy lead_actions_select on lead_actions for select using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_insert on lead_actions for insert with check (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_update on lead_actions for update using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())))
  with check (exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_delete on lead_actions for delete using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
do $$ begin alter publication supabase_realtime add table lead_actions; exception when others then null; end $$;

-- a logged visit / call with a next follow-up date puts that follow-up on the tracker;
-- the earlier follow-ups that were created automatically for the lead are closed (this activity is the follow-up)
create or replace function lead_activity_to_action() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sp uuid; v_text text;
begin
  update lead_actions set status = 'Done', done_at = now(), done_by_name = new.logged_by,
         outcome = coalesce(outcome, 'Followed up on ' || to_char(new.activity_date, 'DD-MM-YYYY') || ' (' || new.kind || ')')
   where lead_id = new.lead_id and status = 'Open' and source_activity_id is not null and source_activity_id <> new.id and new.kind <> 'Note';
  if new.next_followup_date is not null and new.kind <> 'Note' then
    select salesperson_id into v_sp from sales_leads where id = new.lead_id;
    v_text := left(coalesce(nullif(trim(new.notes), ''), nullif(trim(new.requirements), ''), nullif(trim(new.customer_response), ''), 'Follow up'), 160);
    insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name)
    values (new.lead_id, 'Follow up: ' || v_text, new.next_followup_date, v_sp, new.id, new.logged_by);
  end if;
  return null;
end $$;
drop trigger if exists lead_activity_to_action_trg on lead_activities;
create trigger lead_activity_to_action_trg after insert on lead_activities for each row execute function lead_activity_to_action();

-- leads that already have a follow-up date get it on the tracker now (once)
insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name)
select l.id,
       'Follow up: ' || left(coalesce(nullif(trim(a.notes), ''), nullif(trim(a.requirements), ''), nullif(trim(l.notes), ''), 'Follow up'), 160),
       l.next_followup_date, l.salesperson_id, a.id, a.logged_by
  from sales_leads l
  left join lateral (select * from lead_activities x where x.lead_id = l.id order by x.activity_date desc, x.created_at desc limit 1) a on true
 where l.next_followup_date is not null and l.status not in ('Won', 'Lost')
   and not exists (select 1 from lead_actions z where z.lead_id = l.id);
