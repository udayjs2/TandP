-- migration_99.sql — v144: (1) commission funding source (order profit / company money / investor), (2) monthly machine service (25th → 1st) with a red alert.
-- Run after migration_98.sql. Safe to run twice.

-- ============ 1. Commission: where did the money come from? ============
alter table sales_commissions add column if not exists paid_from text;
alter table sales_commissions drop constraint if exists sales_commissions_paid_from_check;
alter table sales_commissions add constraint sales_commissions_paid_from_check check (paid_from is null or paid_from in ('profit','company','investor'));
-- commissions paid before this version: investor-funded ones are 'investor', the rest were paid from company funds
update sales_commissions c set paid_from = case when exists (select 1 from expenditures e where e.commission_id = c.id and e.investor_id is not null) then 'investor' else 'company' end
 where c.status = 'Paid' and c.paid_from is null;

drop function if exists commission_set_status(uuid[], text, text, uuid);
create or replace function commission_set_status(p_ids uuid[], p_status text, p_note text default null, p_investor uuid default null, p_source text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; who text; paid_on date := (now() at time zone 'Asia/Kolkata')::date; sp_name text; inv_name text; src text;
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can approve or pay commission.'); end if;
  if p_status not in ('Pending','Approved','Paid') then return jsonb_build_object('ok', false, 'error', 'Unknown status.'); end if;
  select name into who from profiles where id = auth.uid();
  src := case when p_investor is not null then 'investor' when p_source in ('profit','company') then p_source else 'company' end;
  if p_investor is not null then
    select name into inv_name from investors where id = p_investor;
    if inv_name is null then return jsonb_build_object('ok', false, 'error', 'Investor not found.'); end if;
  end if;
  for r in select * from sales_commissions where id = any(p_ids) for update loop
    if r.status = 'Paid' then continue; end if;                       -- never pay twice / never undo a payment
    if p_status = 'Approved' and r.status <> 'Pending' then continue; end if;
    if p_status = 'Pending' and r.status <> 'Approved' then continue; end if;
    if p_status = 'Approved' then
      update sales_commissions set status = 'Approved', approved_by = who, approved_at = now(), note = coalesce(p_note, note) where id = r.id;
    elsif p_status = 'Paid' then
      update sales_commissions set status = 'Paid', paid_by = who, paid_at = now(), paid_from = src, note = coalesce(p_note, note),
             approved_by = coalesce(approved_by, who), approved_at = coalesce(approved_at, now()) where id = r.id;
      select name into sp_name from employees where id = r.salesperson_id;
      insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, commission_id, investor_id, created_by)
      values ('Commission', 'Sales commission ' || coalesce(r.order_number, '') || ' - ' || coalesce(sp_name, 'salesperson'),
              sp_name, r.amount, paid_on,
              'Auto-posted when commission was marked paid (' || r.period_key || ') — ' ||
                case src when 'investor' then 'paid by investor ' || inv_name when 'profit' then 'paid from the order profit' else 'paid from company money' end,
              r.order_id, r.id, p_investor, auth.uid())
      on conflict (commission_id) where commission_id is not null do nothing;
    else
      update sales_commissions set status = 'Pending', approved_by = null, approved_at = null where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
grant execute on function commission_set_status(uuid[], text, text, uuid, text) to authenticated;

-- Order Profitability: commission is shown on its own line, so keep it out of the "raw material / used" figure
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', greatest(coalesce((c->'totals'->>'other')::numeric, 0)
                 - coalesce((select sum(e.amount) from expenditures e where e.linked_order_id = o.id and e.category = 'Commission'), 0), 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;

-- ============ 2. Monthly machine service ============
create table if not exists machine_service_settings (id int primary key default 1 check (id = 1), since date not null default ((now() at time zone 'Asia/Kolkata')::date));
insert into machine_service_settings (id) values (1) on conflict do nothing;
alter table machine_service_settings enable row level security;
drop policy if exists mss_read on machine_service_settings;
create policy mss_read on machine_service_settings for select to authenticated using (true);

create table if not exists machine_services (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references inventory_machines(id) on delete cascade,
  service_month text not null,                 -- 'YYYY-MM' the service is for
  serviced_count int not null default 0,       -- how many machines of this entry have been serviced
  note text,
  completed_by text,
  completed_at timestamptz not null default now(),
  unique (machine_id, service_month)
);
alter table machine_services enable row level security;
drop policy if exists machine_services_read on machine_services;
create policy machine_services_read on machine_services for select to authenticated using (true);

-- where are we in the monthly cycle? window = 25th → 1st; overdue = last month not finished; upcoming = the rest of the month
create or replace function machine_service_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Kolkata')::date; d int := extract(day from (now() at time zone 'Asia/Kolkata'));
        due text; dl date; st text; v_since date; tot int; done int; pend int; prev text; prev_pend int; prev_end date;
begin
  select ms.since into v_since from machine_service_settings ms where ms.id = 1;
  select coalesce(sum(quantity), 0) into tot from inventory_machines;
  if d >= 25 then
    due := to_char(t, 'YYYY-MM'); dl := (date_trunc('month', t) + interval '1 month')::date; st := 'window';
  elsif d = 1 then
    due := to_char(t - 1, 'YYYY-MM'); dl := t; st := 'window';
  else
    prev := to_char((date_trunc('month', t) - interval '1 day')::date, 'YYYY-MM');
    prev_end := (date_trunc('month', t) - interval '1 day')::date;
    select coalesce(sum(m.quantity - least(m.quantity, coalesce(s.serviced_count, 0))), 0) into prev_pend
      from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = prev;
    if prev_pend > 0 and prev_end >= v_since then
      due := prev; dl := date_trunc('month', t)::date; st := 'overdue';
    else
      due := to_char(t, 'YYYY-MM'); dl := (date_trunc('month', t) + interval '1 month')::date; st := 'upcoming';
    end if;
  end if;
  select coalesce(sum(least(m.quantity, coalesce(s.serviced_count, 0))), 0) into done
    from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = due;
  pend := tot - done;
  return jsonb_build_object('state', st, 'due_month', due, 'deadline', dl, 'days_left', (dl - t), 'days_to_window', greatest(25 - d, 0),
    'total', tot, 'done', done, 'pending', pend, 'month_label', to_char(to_date(due || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY'));
end $$;
grant execute on function machine_service_info() to authenticated;

create or replace function machine_service_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare info jsonb := machine_service_info(); due text := info->>'due_month';
begin
  return info || jsonb_build_object('machines', coalesce((
    select jsonb_agg(jsonb_build_object('machine_id', m.id, 'model', case when m.model = 'OTHER' then coalesce(nullif(m.model_other, ''), 'Other') else m.model end,
             'machine_type', m.machine_type, 'quantity', m.quantity, 'condition', m.working_condition,
             'serviced', least(m.quantity, coalesce(s.serviced_count, 0)), 'note', s.note, 'by', s.completed_by, 'at', s.completed_at)
           order by (m.quantity - least(m.quantity, coalesce(s.serviced_count, 0))) desc, m.machine_type)
      from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = due), '[]'::jsonb));
end $$;
grant execute on function machine_service_status() to authenticated;

-- the mechanic (or anyone with Inventory access) marks a machine entry as serviced for the month being shown
create or replace function machine_service_mark(p_machine uuid, p_count int default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ok boolean; who text; due text := machine_service_info()->>'due_month'; q int; c int;
begin
  select (p.role in ('admin','hr','gm','pm','tl','cutting_master','finance')
          or exists (select 1 from user_module_access a where a.user_id = p.id and 'inventory' = any(a.modules))
          or exists (select 1 from employees e where e.id = p.employee_id and lower(e.role) = 'mechanic')), p.name
    into ok, who from profiles p where p.id = uid;
  if not coalesce(ok, false) then return jsonb_build_object('ok', false, 'error', 'Only the mechanic or Inventory users can mark a service.'); end if;
  select quantity into q from inventory_machines where id = p_machine;
  if q is null then return jsonb_build_object('ok', false, 'error', 'Machine not found.'); end if;
  c := greatest(0, least(q, coalesce(p_count, q)));
  if c = 0 then
    delete from machine_services where machine_id = p_machine and service_month = due;
  else
    insert into machine_services (machine_id, service_month, serviced_count, note, completed_by)
    values (p_machine, due, c, nullif(trim(coalesce(p_note, '')), ''), who)
    on conflict (machine_id, service_month) do update set serviced_count = excluded.serviced_count, note = coalesce(excluded.note, machine_services.note), completed_by = excluded.completed_by, completed_at = now();
    if c >= q then update inventory_machines set last_service_date = (now() at time zone 'Asia/Kolkata')::date where id = p_machine; end if;
  end if;
  return jsonb_build_object('ok', true, 'month', due);
end $$;
grant execute on function machine_service_mark(uuid, int, text) to authenticated;

-- red alert on the Dashboard ticker (Admin / GM / PM): from the 25th until the 1st, and afterwards while last month's service is unfinished
do $$
declare d text;
begin
  select pg_get_functiondef('factory_alerts()'::regprocedure) into d;
  if position('machine-service:' in d) = 0 then
    if position('where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)' in d) = 0 then raise exception 'factory_alerts has an unexpected shape'; end if;
    d := replace(d, 'where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)',
$q$where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)

    -- 7. monthly machine service (25th -> 1st), red until every machine is serviced
    union all
    select 'machine-service:' || (x.i->>'due_month'), 'machine', 'critical', null,
           case when x.i->>'state' = 'overdue'
                then 'Machine service OVERDUE for ' || (x.i->>'month_label') || ': ' || (x.i->>'pending') || ' of ' || (x.i->>'total') || ' machine(s) still not serviced.'
                else 'Machine service for ' || (x.i->>'month_label') || ': ' || (x.i->>'pending') || ' of ' || (x.i->>'total') || ' machine(s) not serviced yet — '
                     || case when (x.i->>'days_left')::int <= 0 then 'LAST DAY (1st).' else (x.i->>'days_left') || ' day(s) left (deadline 1st).' end end
    from (select machine_service_info() as i) x
    where x.i->>'state' in ('window','overdue') and (x.i->>'pending')::int > 0$q$);
    execute d;
  end if;
end $$;
