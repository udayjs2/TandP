-- migration_123.sql — v183: reminders (attendance not marked, no work assigned, hourly output missing).
-- Safe to run twice. Run after migration_122.sql.

create table if not exists reminder_settings (
  id int primary key default 1 check (id = 1),
  attendance_on boolean not null default true,
  attendance_time time not null default '10:00',
  work_on boolean not null default true,
  work_time time not null default '10:30',
  hourly_on boolean not null default true,
  hourly_start int not null default 9 check (hourly_start between 0 and 23),
  hourly_end int not null default 18 check (hourly_end between 1 and 24),
  hourly_grace_min int not null default 10 check (hourly_grace_min between 0 and 59),
  repeat_min int not null default 60 check (repeat_min between 15 and 480),
  skip_sundays boolean not null default true,
  skip_holidays boolean not null default true,
  attendance_roles text[] not null default array['admin','hr'],
  work_roles text[] not null default array['admin','gm','pm'],
  hourly_roles text[] not null default array['admin','gm','pm','tl']
);
insert into reminder_settings(id) values (1) on conflict do nothing;
create table if not exists reminder_log (
  kind text not null,
  day date not null,
  last_sent_at timestamptz not null default now(),
  sent_count int not null default 1,
  primary key (kind, day)
);
alter table reminder_settings enable row level security;
alter table reminder_log enable row level security;
drop policy if exists reminder_settings_view on reminder_settings;
create policy reminder_settings_view on reminder_settings for select to authenticated using (coalesce(my_role() in ('admin','hr','gm','pm','tl'), false));
drop policy if exists reminder_settings_manage on reminder_settings;
create policy reminder_settings_manage on reminder_settings for all to authenticated using (coalesce(my_role() = 'admin', false)) with check (coalesce(my_role() = 'admin', false));

-- the checks themselves. Internal: the website calls reminder_status(), the scheduler calls this with the service key.
create or replace function reminder_compute(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s reminder_settings%rowtype;
  ist timestamp := p_now at time zone 'Asia/Kolkata';
  d date := (p_now at time zone 'Asia/Kolkata')::date;
  t time := (p_now at time zone 'Asia/Kolkata')::time;
  off boolean := false; off_reason text;
  total int := 0; pending int := 0; pending_names jsonb := '[]'::jsonb;
  open_orders int := 0; assigned_today int := 0; no_lead int := 0;
  hourly jsonb := '[]'::jsonb; k int; slot text; slot_label text; r record; missing text[];
begin
  select * into s from reminder_settings where id = 1;
  if not found then s.attendance_on := true; s.attendance_time := '10:00'; s.work_on := true; s.work_time := '10:30'; s.hourly_on := true; s.hourly_start := 9; s.hourly_end := 18; s.hourly_grace_min := 10; s.skip_sundays := true; s.skip_holidays := true; end if;
  if s.skip_sundays and extract(dow from d) = 0 then off := true; off_reason := 'Sunday'; end if;
  if not off and s.skip_holidays and exists (select 1 from holidays where date = d and kind = 'public') then off := true; off_reason := 'Holiday'; end if;

  -- 1. attendance: active staff with no attendance row today
  select count(*) into total from employees e where coalesce(e.status, 'Active') <> 'Inactive' and (e.join_date is null or e.join_date <= d);
  select count(*), coalesce(jsonb_agg(n order by n) filter (where rn <= 8), '[]'::jsonb) into pending, pending_names
  from (select e.name n, row_number() over (order by e.name) rn from employees e
        where coalesce(e.status, 'Active') <> 'Inactive' and (e.join_date is null or e.join_date <= d)
          and not exists (select 1 from attendance a where a.employee_id = e.id and a.date = d and a.status is not null)) x;

  -- 2. work: open orders but nothing assigned for today, or assignments with no team lead yet
  select count(*) into open_orders from orders where status in ('Cutting', 'Stitching', 'Finishing', 'Ironing');
  select count(distinct order_id) into assigned_today from order_assignments where work_date = d and tl_status <> 'Declined';
  select count(*) into no_lead from order_assignments where work_date = d and pm_status = 'Accepted' and tl_status = 'Not assigned';

  -- 3. hourly output: every finished hour slot, for every order assigned today, that has no output row
  if s.hourly_on then
    for r in select distinct o.id, o.order_number, o.customer_name from order_assignments oa join orders o on o.id = oa.order_id where oa.work_date = d and oa.tl_status <> 'Declined' loop
      missing := '{}';
      for k in s.hourly_start .. s.hourly_end - 1 loop
        if k + 1 < 24 and t >= make_time(k + 1, 0, 0) + make_interval(mins => s.hourly_grace_min) then
          slot := lpad(k::text, 2, '0') || '-' || lpad((k + 1)::text, 2, '0');
          if not exists (select 1 from order_progress p where p.order_id = r.id and p.date = d and p.hour_slot = slot) then
            slot_label := (case when k % 12 = 0 then 12 else k % 12 end)::text || '–' || (case when (k + 1) % 12 = 0 then 12 else (k + 1) % 12 end)::text || case when k + 1 <= 12 then ' AM' else ' PM' end;
            missing := missing || slot_label;
          end if;
        end if;
      end loop;
      if array_length(missing, 1) > 0 then hourly := hourly || jsonb_build_array(jsonb_build_object('order_id', r.id, 'order_number', r.order_number, 'customer', r.customer_name, 'slots', to_jsonb(missing))); end if;
    end loop;
  end if;

  return jsonb_build_object(
    'date', d, 'time', to_char(t, 'HH24:MI'), 'off', off, 'off_reason', off_reason,
    'attendance', jsonb_build_object('due', s.attendance_on and not off and t >= s.attendance_time and pending > 0, 'pending', pending, 'total', total, 'names', pending_names, 'time', to_char(s.attendance_time, 'HH24:MI')),
    'work', jsonb_build_object('due', s.work_on and not off and t >= s.work_time and open_orders > 0 and (assigned_today = 0 or no_lead > 0), 'open_orders', open_orders, 'assigned_orders', assigned_today, 'no_lead', no_lead, 'nothing_assigned', open_orders > 0 and assigned_today = 0, 'time', to_char(s.work_time, 'HH24:MI')),
    'hourly', jsonb_build_object('due', s.hourly_on and not off and jsonb_array_length(hourly) > 0, 'orders', hourly)
  );
end $$;

-- for the website: Admin, HR, GM, PM and Team Leads
create or replace function reminder_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(my_role() in ('admin', 'hr', 'gm', 'pm', 'tl'), false) is not true then return null; end if;
  return reminder_compute(now());
end $$;

revoke all on function reminder_compute(timestamptz) from public, anon, authenticated;
grant execute on function reminder_compute(timestamptz) to service_role;
grant execute on function reminder_status() to authenticated;
notify pgrst, 'reload schema';
