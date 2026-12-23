-- migration_122.sql — v182: T&P Compass (yearly product plan, progress, deviation and RCA).
-- Safe to run twice. Run after migration_121.sql.

create table if not exists compass_lines (
  name text primary key,
  color text not null default 'blue',
  sort int not null default 100
);
create table if not exists compass_plans (
  id uuid primary key default gen_random_uuid(),
  year int not null default 2027,
  line text not null references compass_lines(name) on update cascade,
  title text not null,
  start_date date not null,
  end_date date not null,
  progress numeric not null default 0 check (progress between 0 and 100),
  status text not null default 'Open',            -- Open | Done | Cancelled
  owner text,
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists compass_plans_year_idx on compass_plans(year, line);
create table if not exists compass_progress_log (
  id bigint generated always as identity primary key,
  plan_id uuid not null references compass_plans(id) on delete cascade,
  progress numeric not null,
  note text,
  by_name text,
  at timestamptz not null default now()
);
create table if not exists compass_rca (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references compass_plans(id) on delete cascade,
  cause text not null,
  why text not null,
  prevention text,
  owner text,
  new_target date,
  progress_at_time numeric,
  expected_at_time numeric,
  by_name text,
  at timestamptz not null default now()
);
create table if not exists compass_settings (
  id int primary key default 1 check (id = 1),
  risk_gap numeric not null default 10,       -- behind plan by this many points = At risk
  deviate_gap numeric not null default 25     -- behind plan by this many points = Deviating
);
insert into compass_settings(id) values (1) on conflict do nothing;

alter table compass_lines enable row level security;
alter table compass_plans enable row level security;
alter table compass_progress_log enable row level security;
alter table compass_rca enable row level security;
alter table compass_settings enable row level security;

create or replace function compass_can_view() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','gm','pm','finance','hr'), false)
$$;
create or replace function compass_can_update() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','gm','pm'), false)
$$;
create or replace function compass_can_manage() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;

do $$ declare t text; begin
  foreach t in array array['compass_lines','compass_plans','compass_progress_log','compass_rca','compass_settings'] loop
    execute format('drop policy if exists %I on %I', t||'_view', t);
    execute format('create policy %I on %I for select to authenticated using (compass_can_view())', t||'_view', t);
  end loop;
end $$;
-- Admin manages lines, plans and settings; Admin, GM and PM record progress and RCA
drop policy if exists compass_lines_manage on compass_lines;
create policy compass_lines_manage on compass_lines for all to authenticated using (compass_can_manage()) with check (compass_can_manage());
drop policy if exists compass_settings_manage on compass_settings;
create policy compass_settings_manage on compass_settings for all to authenticated using (compass_can_manage()) with check (compass_can_manage());
drop policy if exists compass_plans_insert on compass_plans;
create policy compass_plans_insert on compass_plans for insert to authenticated with check (compass_can_manage());
drop policy if exists compass_plans_delete on compass_plans;
create policy compass_plans_delete on compass_plans for delete to authenticated using (compass_can_manage());
drop policy if exists compass_plans_update on compass_plans;
create policy compass_plans_update on compass_plans for update to authenticated using (compass_can_update()) with check (compass_can_update());
drop policy if exists compass_log_insert on compass_progress_log;
create policy compass_log_insert on compass_progress_log for insert to authenticated with check (compass_can_update());
drop policy if exists compass_rca_insert on compass_rca;
create policy compass_rca_insert on compass_rca for insert to authenticated with check (compass_can_update());

-- GM and PM may only change progress, status and notes; the Admin changes everything
create or replace function compass_guard_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if not compass_can_manage() then
    if new.line is distinct from old.line or new.title is distinct from old.title or new.start_date is distinct from old.start_date
       or new.end_date is distinct from old.end_date or new.year is distinct from old.year or new.owner is distinct from old.owner then
      raise exception 'Only the Admin can change the title, dates, owner or line of a plan. You can update progress, status and notes.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists compass_plans_guard on compass_plans;
create trigger compass_plans_guard before update on compass_plans for each row execute function compass_guard_update();

-- ---------- 2027 plan (only when no 2027 plan exists yet) ----------
insert into compass_lines(name, color, sort) values
  ('Women''s wear','purple',10), ('Kids wear','teal',20), ('Festive collection','green',30),
  ('Women''s sports (own brand)','purple',40), ('Kids sports (own brand)','teal',50),
  ('School uniforms','blue',60), ('VSEM uniforms','blue',70), ('Export','coral',80),
  ('Job work','amber',90), ('Own brand','pink',100), ('Night wear','gray',110)
on conflict (name) do nothing;

do $$
begin
  if exists (select 1 from compass_plans where year = 2027) then return; end if;
  insert into compass_plans(year, line, title, start_date, end_date)
  select 2027, v.line, v.title, make_date(2027, v.m, 1), (make_date(2027, v.m, 1) + interval '1 month - 1 day')::date
  from (values
    ('Women''s wear','Women''s wear introduction',1), ('Women''s wear','Continue women''s wear',2), ('Women''s wear','Summer collection',3),
    ('Kids wear','Continue kids wear',2), ('Kids wear','Summer collection',3),
    ('Festive collection','Festive collection',8), ('Festive collection','Festive collection',9), ('Festive collection','Festive collection',11),
    ('Women''s sports (own brand)','Women''s sports wear',7), ('Women''s sports (own brand)','Women''s sports wear',8), ('Women''s sports (own brand)','Women''s sports wear',9),
    ('Women''s sports (own brand)','Women''s sports wear',10), ('Women''s sports (own brand)','Women''s sports wear',11), ('Women''s sports (own brand)','Women''s sports wear',12),
    ('Kids sports (own brand)','Kids sports wear',7), ('Kids sports (own brand)','Kids sports wear',8), ('Kids sports (own brand)','Kids sports wear',9),
    ('Kids sports (own brand)','Kids sports wear',10), ('Kids sports (own brand)','Kids sports wear',11), ('Kids sports (own brand)','Kids sports wear',12),
    ('School uniforms','Uniform marketing',2), ('School uniforms','Uniform marketing and stocking',3),
    ('School uniforms','School uniforms',4), ('School uniforms','School uniforms',5), ('School uniforms','School uniforms',6),
    ('VSEM uniforms','VSEM uniform stitching, barcode generation and packing',1),
    ('Export','Export planning',7), ('Export','Export planning',8), ('Export','Try export',9), ('Export','Export planning',10), ('Export','Export orders',11), ('Export','Export orders',12),
    ('Job work','Uniform job work',7), ('Job work','Uniform job work',8), ('Job work','Uniform job work',9),
    ('Own brand','Own brand products',1), ('Own brand','Own brand products',2), ('Own brand','Own brand products',3), ('Own brand','Own brand products',4),
    ('Own brand','Own brand products',5), ('Own brand','Own brand products',6), ('Own brand','Own brand products',7), ('Own brand','Own brand products',8),
    ('Own brand','Own brand products',9), ('Own brand','Own brand products',10), ('Own brand','Own brand products',11), ('Own brand','Own brand products',12),
    ('Night wear','Women''s night wear',7), ('Night wear','Women''s night wear',8), ('Night wear','Women''s night wear',9),
    ('Night wear','Women''s night wear',10), ('Night wear','Women''s night wear',11), ('Night wear','Women''s night wear',12)
  ) as v(line, title, m);
end $$;

grant execute on function compass_can_view(), compass_can_update(), compass_can_manage() to authenticated;
notify pgrst, 'reload schema';
