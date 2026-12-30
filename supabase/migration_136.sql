-- migration_136.sql — v215: Transport module (live auto/vehicle tracking). Run after migration_135.sql. Safe to run twice.

create table if not exists transport_vehicles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),   -- e.g. "Auto 1"
  reg_no text,
  route_name text,                                                  -- e.g. "Chinthavaram → Factory"
  color text not null default '#2f3f87',
  driver_id uuid references profiles(id) on delete set null,       -- the person whose phone reports the location
  active boolean not null default true,
  created_at timestamptz default now()
);
create table if not exists transport_positions (                    -- latest position of each vehicle
  vehicle_id uuid primary key references transport_vehicles(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  speed_kmh real, heading real, accuracy_m real,
  sharing boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists transport_trail (                         -- breadcrumb history
  id bigint generated always as identity primary key,
  vehicle_id uuid not null references transport_vehicles(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  speed_kmh real, at timestamptz not null default now()
);
create index if not exists transport_trail_idx on transport_trail(vehicle_id, at desc);

create or replace function can_manage_transport() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'gm', 'pm', 'hr'));
$$;

alter table transport_vehicles enable row level security;
alter table transport_positions enable row level security;
alter table transport_trail enable row level security;
drop policy if exists tv_select on transport_vehicles; drop policy if exists tv_write on transport_vehicles;
drop policy if exists tp_select on transport_positions; drop policy if exists tt_select on transport_trail;
create policy tv_select on transport_vehicles for select to authenticated using (true);
create policy tv_write on transport_vehicles for all to authenticated using (can_manage_transport()) with check (can_manage_transport());
create policy tp_select on transport_positions for select to authenticated using (true);
create policy tt_select on transport_trail for select to authenticated using (true);

revoke all on transport_vehicles, transport_positions, transport_trail from anon;
revoke all on transport_positions, transport_trail from authenticated;
grant select on transport_vehicles, transport_positions, transport_trail to authenticated;
grant insert, update, delete on transport_vehicles to authenticated;

-- only the assigned driver (or a manager) can report a position; writes go through this function only
create or replace function transport_report(p_vehicle uuid, p_lat double precision, p_lng double precision, p_speed real, p_heading real, p_acc real) returns void
language plpgsql security definer set search_path = public as $$
declare v transport_vehicles%rowtype; lastat timestamptz;
begin
  select * into v from transport_vehicles where id = p_vehicle and active;
  if not found then raise exception 'unknown vehicle'; end if;
  if v.driver_id is distinct from auth.uid() and not can_manage_transport() then raise exception 'you are not the driver of this vehicle'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'bad position'; end if;
  insert into transport_positions (vehicle_id, lat, lng, speed_kmh, heading, accuracy_m, sharing, updated_at)
    values (p_vehicle, p_lat, p_lng, p_speed, p_heading, p_acc, true, now())
  on conflict (vehicle_id) do update set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh,
    heading = excluded.heading, accuracy_m = excluded.accuracy_m, sharing = true, updated_at = now();
  select max(at) into lastat from transport_trail where vehicle_id = p_vehicle;
  if lastat is null or lastat < now() - interval '20 seconds' then
    insert into transport_trail (vehicle_id, lat, lng, speed_kmh) values (p_vehicle, p_lat, p_lng, p_speed);
  end if;
  if random() < 0.02 then delete from transport_trail where at < now() - interval '7 days'; end if;
end $$;

create or replace function transport_stop(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from transport_vehicles where id = p_vehicle and (driver_id = auth.uid() or can_manage_transport())) then raise exception 'not allowed'; end if;
  update transport_positions set sharing = false, updated_at = now() where vehicle_id = p_vehicle;
end $$;

revoke execute on function can_manage_transport(), transport_report(uuid, double precision, double precision, real, real, real), transport_stop(uuid) from public, anon;
grant execute on function can_manage_transport(), transport_report(uuid, double precision, double precision, real, real, real), transport_stop(uuid) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['transport_positions', 'transport_vehicles'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
