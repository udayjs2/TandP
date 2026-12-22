-- migration_121.sql — v181: security hardening
--  1. Sign-up is by invitation only (a customer / stranger can no longer create an ERP account with the public key).
--  2. Anonymous (not signed in) users can call ONLY the public customer functions; every other function and table is closed to them.
--  3. Throttle for the customer stamp-card login / join (guessing mobile numbers).
-- Safe to run twice. Run after migration_120.sql.

-- ---------- 1. invitation-only sign-up ----------
create table if not exists app_security (
  id int primary key default 1 check (id = 1),
  invite_only boolean not null default true
);
insert into app_security (id) values (1) on conflict (id) do nothing;
alter table app_security enable row level security;
drop policy if exists app_security_read on app_security;
create policy app_security_read on app_security for select to authenticated using (is_admin());

create or replace function handle_new_user()
returns trigger as $$
declare
  matched_role text;
  must_invite boolean := false;
begin
  begin
    select intended_role into matched_role from role_invitations where lower(email) = lower(new.email) limit 1;
  exception when others then
    matched_role := null;
  end;

  -- after the very first account (the Admin), only people the Admin invited can sign up
  begin
    select invite_only and exists (select 1 from public.profiles) into must_invite from app_security where id = 1;
  exception when others then
    must_invite := false;
  end;
  if matched_role is null and coalesce(must_invite, false) then
    raise exception 'Sign-up is by invitation only. Ask the Admin to invite your email address first.';
  end if;

  insert into public.profiles (id, name, role, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', new.email), coalesce(matched_role, 'user'), new.email);

  begin
    delete from role_invitations where lower(email) = lower(new.email);
  exception when others then
    null;
  end;

  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 2. close everything to anonymous callers except the customer-facing functions ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated, service_role;
do $$ declare f record; begin
  -- customer-facing pages (public_*), the attendance punch, and the stamp card
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'
              and (p.proname like 'public\_%' or p.proname in ('sync_attendance_punch', 'stamp_join', 'stamp_scan', 'stamp_card', 'stamp_save_push', 'stamp_public_info', 'stamp_referral', 'stamp_login'))
  loop execute format('grant execute on function %s to anon', f.sig); end loop;
end $$;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- anonymous users have no direct table access at all (everything they need goes through the functions above)
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- ---------- 3. throttle the stamp-card login / join ----------
create table if not exists stamp_attempts (
  id bigserial primary key,
  ip text not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists stamp_attempts_ip on stamp_attempts (ip, kind, at desc);
alter table stamp_attempts enable row level security;   -- no policies: only the functions below can touch it

create or replace function stamp_client_ip() returns text
language plpgsql stable security definer set search_path = public as $$
declare h text;
begin
  begin
    h := coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', '');
  exception when others then h := '';
  end;
  return coalesce(nullif(btrim(split_part(h, ',', 1)), ''), 'unknown');
end $$;

-- true when this client has made too many attempts of that kind lately
create or replace function stamp_blocked(p_kind text, p_max int, p_minutes int) returns boolean
language sql stable security definer set search_path = public as $$
  select count(*) >= p_max from stamp_attempts where ip = stamp_client_ip() and kind = p_kind and at > now() - make_interval(mins => p_minutes)
$$;
create or replace function stamp_note(p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into stamp_attempts (ip, kind) values (stamp_client_ip(), p_kind);
  delete from stamp_attempts where at < now() - interval '2 days';
end $$;

create or replace function stamp_login(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if stamp_blocked('login_fail', 8, 15) then return jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait 15 minutes and try again.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter your 10-digit mobile number.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    perform stamp_note('login_fail');
    return jsonb_build_object('ok', false, 'notfound', true, 'error', 'No card found for this mobile number. Scan the QR code at our shop to get your card.');
  end if;
  return jsonb_build_object('ok', true, 'code', c.card_code);
end $$;

create or replace function stamp_join(p_token text, p_name text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; ph text := stamp_norm_phone(p_phone);
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if stamp_blocked('join_fail', 8, 15) then return jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait 15 minutes and try again.'); end if;
  if p_token is distinct from s.shop_token then
    perform stamp_note('join_fail');
    return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.');
  end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter a 10-digit mobile number.'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'Please enter your name.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    if stamp_blocked('join_new', 6, 60) then return jsonb_build_object('ok', false, 'error', 'Too many new cards from this phone. Please ask at the counter.'); end if;
    insert into stamp_cards (name, phone) values (trim(p_name), ph) returning * into c;
    perform stamp_note('join_new');
  end if;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c));
end $$;

-- the throttle helpers are internal
revoke execute on function stamp_client_ip(), stamp_blocked(text, int, int), stamp_note(text) from anon, authenticated;
grant execute on function stamp_login(text), stamp_join(text, text, text) to anon, authenticated;

-- ---------- audit helper (Admin only): run  select * from security_audit();  in the SQL editor or from User Management ----------
create or replace function security_audit() returns table (check_name text, detail text)
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(is_admin(), false) then raise exception 'Admin only.'; end if;
  return query select 'Table without row-level security'::text, c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  return query select 'Function callable without signing in'::text, p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute');
  return query select 'Sign-up by invitation only'::text, case when (select invite_only from app_security where id = 1) then 'ON' else 'OFF — anyone can create an account' end;
  return query select 'Staff accounts with the plain "user" role'::text, coalesce(p.email, p.name) from profiles p where p.role = 'user';
end $$;
revoke execute on function security_audit() from anon;
notify pgrst, 'reload schema';
