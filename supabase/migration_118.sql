-- migration_118.sql — v176: Digital stamp card for the retail shop (customer scans the table QR; 5 stamps = 1 free dress)
-- Run after migration_117.sql. Safe to run twice.
create table if not exists stamp_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  shop_token text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  stamps_needed int not null default 5 check (stamps_needed between 2 and 20),
  reward_text text not null default 'a FREE dress',
  miss_after_days int not null default 90 check (miss_after_days between 7 and 730),
  miss_title text not null default 'We miss you!',
  miss_body text not null default 'New arrivals are in at T&P. Visit us and collect your stamp.',
  near_meters int not null default 100,
  shop_lat numeric, shop_lng numeric
);
insert into stamp_settings (id) values (1) on conflict (id) do nothing;

create table if not exists stamp_cards (
  id bigserial primary key,
  card_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
  name text not null,
  phone text not null unique,
  stamps int not null default 0,
  rewards_ready int not null default 0,
  rewards_used int not null default 0,
  total_visits int not null default 0,
  last_visit_at timestamptz,
  push_endpoint text, push_p256dh text, push_auth text,
  miss_sent_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists stamp_visits (
  id bigserial primary key,
  card_id bigint not null references stamp_cards(id) on delete cascade,
  kind text not null check (kind in ('stamp', 'reward', 'redeem')),
  note text, by_name text,
  created_at timestamptz not null default now()
);
create index if not exists stamp_visits_card_idx on stamp_visits (card_id, created_at desc);

alter table stamp_settings enable row level security;
alter table stamp_cards enable row level security;
alter table stamp_visits enable row level security;
drop policy if exists stamp_settings_read on stamp_settings;
create policy stamp_settings_read on stamp_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists stamp_settings_write on stamp_settings;
create policy stamp_settings_write on stamp_settings for update to authenticated using (is_finance_admin()) with check (is_finance_admin());
drop policy if exists stamp_cards_read on stamp_cards;
create policy stamp_cards_read on stamp_cards for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists stamp_visits_read on stamp_visits;
create policy stamp_visits_read on stamp_visits for select to authenticated using (retail_user() or is_finance_admin());
-- customers never touch these tables directly; everything below is security-definer

create or replace function stamp_card_json(c stamp_cards) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', c.card_code, 'name', c.name, 'phone', c.phone, 'stamps', c.stamps, 'rewards_ready', c.rewards_ready,
    'rewards_used', c.rewards_used, 'total_visits', c.total_visits, 'last_visit_at', c.last_visit_at, 'push', c.push_endpoint is not null)
$$;

create or replace function stamp_public_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enabled', enabled, 'stamps_needed', stamps_needed, 'reward_text', reward_text) from stamp_settings where id = 1
$$;

create or replace function stamp_norm_phone(p text) returns text language sql immutable as $$
  select right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10)
$$;

-- first visit: create the card (or find it by phone) and give the first stamp
create or replace function stamp_join(p_token text, p_name text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; ph text := stamp_norm_phone(p_phone);
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if p_token is distinct from s.shop_token then return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter a 10-digit mobile number.'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'Please enter your name.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    insert into stamp_cards (name, phone) values (trim(p_name), ph) returning * into c;
  end if;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c));
end $$;

-- the table QR was scanned: one stamp per card per day (India time)
create or replace function stamp_scan(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; today date := (now() at time zone 'Asia/Kolkata')::date; earned boolean := false; away int;
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if p_token is distinct from s.shop_token then return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.'); end if;
  select * into c from stamp_cards where card_code = p_code for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'We could not find your card. Please register again.', 'unknown', true); end if;
  if c.last_visit_at is not null and (c.last_visit_at at time zone 'Asia/Kolkata')::date = today and exists (select 1 from stamp_visits v where v.card_id = c.id and v.kind = 'stamp' and (v.created_at at time zone 'Asia/Kolkata')::date = today) then
    return jsonb_build_object('ok', true, 'added', false, 'already', true, 'card', stamp_card_json(c));
  end if;
  away := case when c.last_visit_at is null then 0 else (now()::date - c.last_visit_at::date) end;
  update stamp_cards set stamps = stamps + 1, total_visits = total_visits + 1, last_visit_at = now() where id = c.id returning * into c;
  insert into stamp_visits (card_id, kind, note) values (c.id, 'stamp', 'Scanned the table QR');
  if c.stamps >= s.stamps_needed then
    update stamp_cards set stamps = stamps - s.stamps_needed, rewards_ready = rewards_ready + 1 where id = c.id returning * into c;
    insert into stamp_visits (card_id, kind, note) values (c.id, 'reward', 'Card complete — ' || s.reward_text);
    earned := true;
  end if;
  return jsonb_build_object('ok', true, 'added', true, 'already', false, 'reward_earned', earned, 'away_days', away, 'card', stamp_card_json(c));
end $$;

create or replace function stamp_card(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c stamp_cards%rowtype; s stamp_settings%rowtype;
begin
  select * into c from stamp_cards where card_code = p_code;
  if not found then return jsonb_build_object('ok', false, 'unknown', true); end if;
  select * into s from stamp_settings where id = 1;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c), 'info', jsonb_build_object('enabled', s.enabled, 'stamps_needed', s.stamps_needed, 'reward_text', s.reward_text),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('kind', v.kind, 'at', v.created_at) order by v.created_at desc) from (select * from stamp_visits where card_id = c.id order by created_at desc limit 12) v), '[]'::jsonb));
end $$;

create or replace function stamp_save_push(p_code text, p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update stamp_cards set push_endpoint = p_endpoint, push_p256dh = p_p256dh, push_auth = p_auth where card_code = p_code;
  return found;
end $$;

-- staff (retail users): hand over the free dress / add a stamp by hand
create or replace function stamp_redeem(p_card bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update stamp_cards set rewards_ready = rewards_ready - 1, rewards_used = rewards_used + 1 where id = p_card and rewards_ready > 0 returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'This customer has no free dress waiting.'); end if;
  insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'redeem', 'Free dress handed over', who);
  return jsonb_build_object('ok', true);
end $$;

create or replace function stamp_staff_add(p_card bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; s stamp_settings%rowtype; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into s from stamp_settings where id = 1;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update stamp_cards set stamps = stamps + 1, total_visits = total_visits + 1, last_visit_at = now() where id = p_card returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'stamp', 'Stamp added by staff', who);
  if c.stamps >= s.stamps_needed then
    update stamp_cards set stamps = stamps - s.stamps_needed, rewards_ready = rewards_ready + 1 where id = c.id;
    insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'reward', 'Card complete — ' || s.reward_text, who);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- admin / finance: print a fresh QR (old printed QR codes stop working)
create or replace function stamp_reset_token() returns text
language plpgsql security definer set search_path = public as $$
declare t text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
begin
  if not coalesce(is_finance_admin(), false) then raise exception 'Only Admin or Finance can change the QR code.'; end if;
  update stamp_settings set shop_token = t where id = 1;
  return t;
end $$;

revoke all on function stamp_join(text, text, text), stamp_scan(text, text), stamp_card(text), stamp_save_push(text, text, text, text), stamp_public_info() from public;
grant execute on function stamp_join(text, text, text), stamp_scan(text, text), stamp_card(text), stamp_save_push(text, text, text, text), stamp_public_info() to anon, authenticated;
revoke all on function stamp_redeem(bigint), stamp_staff_add(bigint), stamp_reset_token() from public;
grant execute on function stamp_redeem(bigint), stamp_staff_add(bigint), stamp_reset_token() to authenticated;
notify pgrst, 'reload schema';
