-- migration_141.sql — v221: the new leave policy starts 1 January 2027; every leave balance starts fresh from January 2027.
-- Run after migration_140.sql. Safe to run twice.
-- Casual and sick are earned from January 2027 (migration_140). Earned leave is counted from days worked in 2027 (it already restarts each
-- calendar year); this makes sure NOTHING is carried in from before 2027 and that a pre-2027 year can't be "closed" into a carry-forward.
create or replace function leave_el_open(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p_year - 1 < 2027 then 0
              else coalesce((select carried from leave_carry where employee_id = p_employee and year = p_year - 1), 0) end;
$$;
grant execute on function leave_el_open(uuid, int) to authenticated;

do $$
declare d text;
begin
  select pg_get_functiondef('leave_year_close(int)'::regprocedure) into d;
  if position('2027' in d) = 0 then
    d := replace(d, 'if v_today < make_date(p_year, 12, 1)', 'if p_year < 2027 then raise exception ''The new leave policy starts in 2027; earlier years are not closed.''; end if;' || chr(10) || '  if v_today < make_date(p_year, 12, 1)');
    execute d;
  end if;
end $$;
-- any carry-forward rows for years before the policy start are void
delete from leave_carry where year < 2027;
notify pgrst, 'reload schema';
