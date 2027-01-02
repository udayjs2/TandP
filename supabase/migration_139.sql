-- migration_139.sql — v219: 4 casual + 4 sick leave days a year; leave year 1 January – 31 December.
-- Run after migration_138.sql. Safe to run twice.
-- Casual leave is offered again (migration_138 had blocked it), now 4 days credited in full on 1 January.
drop trigger if exists no_new_casual_leave on leave_requests;
drop function if exists trg_no_new_casual_leave();
insert into leave_entitlements (leave_type, days_per_year, period) values ('Casual', 4, 'year'), ('Sick', 4, 'year')
  on conflict (leave_type) do update set days_per_year = excluded.days_per_year, period = excluded.period;
-- (Earned leave is unchanged. Balances are counted per calendar year, so they reset on 1 January; casual and sick do not carry forward.)
notify pgrst, 'reload schema';
