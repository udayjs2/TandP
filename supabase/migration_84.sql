-- migration_84.sql — v123: Ironing / Packaging / Printing / Kaja & Button output (entered in Order progress) and the
-- daily person allocation for Printing and Kaja & Button. Run after migration_83.sql. Safe to run twice.
-- Kept in their own tables so stitching totals (order_progress) are never double counted.
create table if not exists stage_output (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  date date not null,
  hour_slot text not null,
  item_description text not null,
  stage text not null check (stage in ('Ironing','Packaging','Printing','Kaja & Button')),
  quantity numeric not null default 0,
  updated_by text,
  created_at timestamptz default now(),
  unique (order_id, date, hour_slot, item_description, stage)
);
create index if not exists stage_output_date_idx on stage_output (date, stage);
alter table stage_output enable row level security;
drop policy if exists stage_output_read on stage_output;
drop policy if exists stage_output_write on stage_output;
create policy stage_output_read on stage_output for select to authenticated using (true);
create policy stage_output_write on stage_output for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm','tl','ironing'))
  with check (coalesce(is_admin(), false) or my_role() in ('gm','pm','tl','ironing'));

create table if not exists stage_crew (
  id uuid primary key default gen_random_uuid(),
  work_date date not null,
  stage text not null check (stage in ('Printing','Kaja & Button')),
  employee_id uuid not null references employees(id) on delete cascade,
  assigned_by text,
  created_at timestamptz default now(),
  unique (work_date, stage, employee_id)
);
alter table stage_crew enable row level security;
drop policy if exists stage_crew_read on stage_crew;
drop policy if exists stage_crew_write on stage_crew;
create policy stage_crew_read on stage_crew for select to authenticated using (true);
-- HR, Admin, General Manager and Production Manager allocate the people
create policy stage_crew_write on stage_crew for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm'))
  with check (coalesce(is_admin(), false) or my_role() in ('gm','pm'));

do $$ begin
  begin alter publication supabase_realtime add table stage_output; exception when others then null; end;
  begin alter publication supabase_realtime add table stage_crew; exception when others then null; end;
end $$;
