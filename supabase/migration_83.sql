-- migration_83.sql — v119: editable targets for the KPI scorecard. Run after migration_82.sql. Safe to run twice.
create table if not exists kpi_targets (
  kpi_key text primary key,
  target numeric not null,
  updated_by text,
  updated_at timestamptz default now()
);
alter table kpi_targets enable row level security;
drop policy if exists kpi_targets_read on kpi_targets;
drop policy if exists kpi_targets_write on kpi_targets;
create policy kpi_targets_read on kpi_targets for select to authenticated using (true);
create policy kpi_targets_write on kpi_targets for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm')) with check (coalesce(is_admin(), false) or my_role() in ('gm','pm'));
