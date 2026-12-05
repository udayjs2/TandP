-- migration_79.sql — v111: new leave policy + 2027 holiday calendar. Run after migration_78.sql. Safe to run twice.
-- Casual 7/yr earned 7/12 a month from January (joining month for new joiners), Sick 8/yr, no carry-forward for either.
-- Earned leave: 1 day per 20 days worked, only once 180 days are worked in the calendar year, max 15 earned a year.
-- At year end an Earned balance up to 30 days carries into January; anything above 30 is paid out (monthly salary / 30 a day).
alter table leave_entitlements drop constraint if exists leave_entitlements_period_check;
alter table leave_entitlements add constraint leave_entitlements_period_check check (period in ('year','quarter','accrual','earned'));
update leave_entitlements set days_per_year = 7, period = 'accrual' where leave_type = 'Casual';
update leave_entitlements set days_per_year = 8, period = 'year'    where leave_type = 'Sick';
insert into leave_entitlements (leave_type, days_per_year, period) values ('Earned', 15, 'earned')
  on conflict (leave_type) do update set days_per_year = 15, period = 'earned';

-- days worked in a calendar year (Present = 1, Half Day = 0.5)
create or replace function leave_days_worked(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case status when 'Present' then 1 when 'Half Day' then 0.5 else 0 end), 0)
  from attendance where employee_id = p_employee and date >= make_date(p_year,1,1) and date <= make_date(p_year,12,31);
$$;
grant execute on function leave_days_worked(uuid, int) to authenticated;

-- earned leave of the year: 0 until 180 days are worked, then floor(days worked / 20), max 15
create or replace function leave_el_earned(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when w >= 180 then least(15, floor(w / 20)) else 0 end from (select leave_days_worked(p_employee, p_year) w) x;
$$;
grant execute on function leave_el_earned(uuid, int) to authenticated;

-- year-end closing of earned leave
create table if not exists leave_carry (
  employee_id uuid references employees(id) on delete cascade,
  year int not null,               -- the year that was closed
  closing numeric not null default 0,
  carried numeric not null default 0,   -- goes into year+1
  paid_days numeric not null default 0, -- above the 30-day cap, paid out
  amount numeric not null default 0,
  created_at timestamptz default now(),
  primary key (employee_id, year)
);
alter table leave_carry enable row level security;
drop policy if exists leave_carry_read on leave_carry;
create policy leave_carry_read on leave_carry for select to authenticated using (true);

create or replace function leave_el_open(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select carried from leave_carry where employee_id = p_employee and year = p_year - 1), 0);
$$;
grant execute on function leave_el_open(uuid, int) to authenticated;

create or replace function leave_year_close(p_year int) returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; r record; v_bal numeric; v_carry numeric; v_paid numeric; n int := 0; tot numeric := 0;
begin
  if not (coalesce(is_admin(), false) or exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('hr','gm'))) then raise exception 'Not allowed'; end if;
  if v_today < make_date(p_year, 12, 1) then raise exception 'Year % can only be closed from 1 December', p_year; end if;
  for r in select id, coalesce(base_salary, 0) base from employees loop
    v_bal := leave_el_open(r.id, p_year) + leave_el_earned(r.id, p_year)
      - coalesce((select sum(days) from leave_requests where employee_id = r.id and leave_type = 'Earned' and status = 'Approved' and extract(year from start_date) = p_year), 0);
    v_bal := greatest(0, v_bal); v_carry := least(30, v_bal); v_paid := v_bal - v_carry;
    insert into leave_carry (employee_id, year, closing, carried, paid_days, amount)
      values (r.id, p_year, v_bal, v_carry, v_paid, round(v_paid * r.base / 30.0, 2))
      on conflict (employee_id, year) do update set closing = excluded.closing, carried = excluded.carried, paid_days = excluded.paid_days, amount = excluded.amount;
    n := n + 1; tot := tot + round(v_paid * r.base / 30.0, 2);
  end loop;
  return json_build_object('employees', n, 'payout_total', tot);
end $$;
grant execute on function leave_year_close(int) to authenticated;

create or replace function leave_balance(p_employee uuid, p_year int default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_year int := coalesce(p_year, extract(year from v_today)::int);
  v_me uuid; out json;
begin
  select employee_id into v_me from profiles where id = auth.uid();
  if not (coalesce(is_admin(), false) or coalesce(v_me = p_employee, false) or exists (select 1 from employees e where e.id = p_employee and e.reporting_manager_id = v_me)) then
    raise exception 'Not allowed';
  end if;
  select coalesce(json_agg(json_build_object(
      'leave_type', e.leave_type, 'period', e.period, 'yearly', e.days_per_year,
      'entitled', ent.v, 'applicable', true,
      'used', coalesce(u.used, 0), 'pending', coalesce(u.pending, 0),
      'balance', greatest(0, ent.v - coalesce(u.used, 0) - coalesce(u.pending, 0)),
      'carried_in', case when e.leave_type = 'Earned' then leave_el_open(p_employee, v_year) else 0 end,
      'days_worked', case when e.leave_type = 'Earned' then leave_days_worked(p_employee, v_year) else null end
    ) order by case e.leave_type when 'Casual' then 1 when 'Earned' then 2 else 3 end), '[]'::json)
  into out
  from leave_entitlements e
  cross join lateral (select case e.period when 'accrual' then leave_accrued(p_employee, v_year, e.days_per_year)
                                           when 'earned' then leave_el_open(p_employee, v_year) + leave_el_earned(p_employee, v_year)
                                           else e.days_per_year end v) ent
  left join lateral (
    select sum(r.days) filter (where r.status = 'Approved') used, sum(r.days) filter (where r.status = 'Pending') pending
    from leave_requests r where r.employee_id = p_employee and r.leave_type = e.leave_type and extract(year from r.start_date) = v_year) u on true;
  return out;
end $$;
grant execute on function leave_balance(uuid, int) to authenticated;

-- request check: Earned leave can now be applied for, against the earned balance
create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_per text; v_used numeric; v_year int := extract(year from new.start_date)::int; v_ms date; v_me date;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays or holidays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  if new.leave_type <> 'Unpaid' and (tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date))) then
    select days_per_year, period into v_ent, v_per from leave_entitlements where leave_type = new.leave_type;
    if new.leave_type = 'Sick' then
      v_ms := date_trunc('month', new.start_date)::date; v_me := (v_ms + interval '1 month')::date;
      if new.end_date >= v_me then raise exception 'Sick leave: please raise a separate request for each month'; end if;
      select coalesce(sum(days), 0) into v_used from leave_requests
        where employee_id = new.employee_id and leave_type = 'Sick' and status in ('Approved','Pending')
          and start_date >= v_ms and start_date < v_me and (tg_op = 'INSERT' or id <> new.id);
      if v_used + new.days > 2 then raise exception 'Sick leave is limited to 2 days a month (% already taken or pending this month, % requested)', v_used, new.days; end if;
    end if;
    if v_per = 'accrual' then v_ent := leave_accrued(new.employee_id, v_year, v_ent);
    elsif v_per = 'earned' then
      v_ent := leave_el_open(new.employee_id, v_year) + leave_el_earned(new.employee_id, v_year);
      if leave_days_worked(new.employee_id, v_year) < 180 and leave_el_open(new.employee_id, v_year) = 0 then
        raise exception 'Earned leave starts after 180 days worked in the year (% worked so far)', leave_days_worked(new.employee_id, v_year);
      end if;
    end if;
    select coalesce(sum(days), 0) into v_used from leave_requests
      where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
        and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave available (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, new.days;
    end if;
  end if;
  return new;
end $$;

-- 2027 holiday calendar (replaces the earlier tentative list). 15 Aug 2027 is a Sunday; Christmas is optional.
delete from holidays where date in ('2027-01-14','2027-08-13');
insert into holidays (date, name, kind) values
  ('2027-01-15','Makara Sankranti','public'),
  ('2027-01-26','Republic Day','public'),
  ('2027-03-06','Maha Shivaratri','public'),
  ('2027-04-07','Ugadi / Jathara','public'),
  ('2027-04-15','Sri Rama Navami','public'),
  ('2027-08-15','Independence Day / Milad-un-Nabi','public'),
  ('2027-09-04','Vinayaka Chavithi','public'),
  ('2027-10-02','Mahatma Gandhi Jayanti','public'),
  ('2027-10-09','Vijaya Dasami / Dussehra','public'),
  ('2027-10-29','Deepavali','public'),
  ('2027-12-25','Christmas','optional')
on conflict (date) do update set name = excluded.name, kind = excluded.kind;
