-- migration_137.sql — v216: lets a driver's phone keep reporting its location with the screen locked,
-- by using a free tracker app (Traccar Client) that posts to /api/transport-ingest with a secret per-auto code.
-- Run after migration_136.sql. Safe to run twice.

create table if not exists transport_tokens (
  vehicle_id uuid primary key references transport_vehicles(id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz default now()
);
insert into transport_tokens (vehicle_id) select id from transport_vehicles on conflict do nothing;

create or replace function transport_token_for_new() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into transport_tokens (vehicle_id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists transport_token_new on transport_vehicles;
create trigger transport_token_new after insert on transport_vehicles for each row execute function transport_token_for_new();

-- nobody reads the codes directly: only the driver of that auto or a manager, through this function
alter table transport_tokens enable row level security;
revoke all on transport_tokens from anon, authenticated;

create or replace function transport_setup_info(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not exists (select 1 from transport_vehicles where id = p_vehicle and (driver_id = auth.uid() or can_manage_transport())) then raise exception 'not allowed'; end if;
  select token into t from transport_tokens where vehicle_id = p_vehicle;
  return t;
end $$;

create or replace function transport_reset_token(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not can_manage_transport() then raise exception 'only a manager can reset the code'; end if;
  insert into transport_tokens (vehicle_id, token) values (p_vehicle, t) on conflict (vehicle_id) do update set token = excluded.token, created_at = now();
  return t;
end $$;

-- called ONLY by the server (api/transport-ingest.js, with the service key). Returns false for an unknown code.
create or replace function transport_ingest(p_token text, p_lat double precision, p_lng double precision, p_speed real, p_heading real, p_acc real) returns boolean
language plpgsql security definer set search_path = public as $$
declare vid uuid; lastat timestamptz;
begin
  select k.vehicle_id into vid from transport_tokens k join transport_vehicles v on v.id = k.vehicle_id where k.token = p_token and v.active;
  if vid is null then return false; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return false; end if;
  insert into transport_positions (vehicle_id, lat, lng, speed_kmh, heading, accuracy_m, sharing, updated_at)
    values (vid, p_lat, p_lng, p_speed, p_heading, p_acc, true, now())
  on conflict (vehicle_id) do update set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh,
    heading = excluded.heading, accuracy_m = excluded.accuracy_m, sharing = true, updated_at = now();
  select max(at) into lastat from transport_trail where vehicle_id = vid;
  if lastat is null or lastat < now() - interval '20 seconds' then
    insert into transport_trail (vehicle_id, lat, lng, speed_kmh) values (vid, p_lat, p_lng, p_speed);
  end if;
  return true;
end $$;

revoke execute on function transport_setup_info(uuid), transport_reset_token(uuid), transport_ingest(text, double precision, double precision, real, real, real), transport_token_for_new() from public, anon, authenticated;
grant execute on function transport_setup_info(uuid), transport_reset_token(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function transport_ingest(text, double precision, double precision, real, real, real) to service_role;
  end if;
end $$;
notify pgrst, 'reload schema';
