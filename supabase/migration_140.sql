-- migration_140.sql — v220: casual and sick leave are EARNED MONTHLY: 4 a year = 4/12 (0.33) for every COMPLETED month of the calendar year.
-- Run after migration_139.sql. Safe to run twice.
update leave_entitlements set days_per_year = 4, period = 'accrual' where leave_type in ('Casual', 'Sick');

-- earned so far: completed months only. Current year: months before this one; past year: 12; future year: 0.
-- A joiner starts earning from the first full month after the joining date (from that month itself if they joined on the 1st).
create or replace function leave_accrued(p_employee uuid, p_year int, p_per_year numeric default 4) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_join date; v_from date; v_last date; v_months int;
begin
  select join_date into v_join from employees where id = p_employee;
  v_from := make_date(p_year, 1, 1);
  if v_join is not null and v_join >= v_from then
    v_from := case when extract(day from v_join) = 1 then v_join else (date_trunc('month', v_join) + interval '1 month')::date end;
  end if;
  -- the last completed month of the year
  v_last := case when p_year < extract(year from v_today)::int then make_date(p_year, 12, 1)
                 when p_year > extract(year from v_today)::int then null
                 else (date_trunc('month', v_today) - interval '1 month')::date end;
  if v_last is null or v_last < v_from then return 0; end if;
  v_months := (extract(year from v_last)::int - extract(year from v_from)::int) * 12 + extract(month from v_last)::int - extract(month from v_from)::int + 1;
  return round(p_per_year * least(v_months, 12) / 12.0, 2);
end $$;
grant execute on function leave_accrued(uuid, int, numeric) to authenticated;
notify pgrst, 'reload schema';
