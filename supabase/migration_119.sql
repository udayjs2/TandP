-- migration_119.sql — v177: Retail referral & reward module
-- Every customer who visits gets a personal referral code. A friend who uses it gets 10% off their first purchase;
-- the customer who referred them earns Rs 100 once the friend's bill is paid. Safe to run twice. Run after migration_118.sql.
create table if not exists referral_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  friend_discount_pct numeric not null default 10 check (friend_discount_pct between 0 and 100),
  reward_amount numeric not null default 100 check (reward_amount >= 0)
);
insert into referral_settings (id) values (1) on conflict (id) do nothing;

create table if not exists referral_members (
  id bigserial primary key,
  phone text not null unique,
  name text,
  code text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists referrals (
  id bigserial primary key,
  referrer_id bigint not null references referral_members(id) on delete cascade,
  code text not null,
  friend_name text, friend_phone text not null,
  invoice_id uuid references retail_invoices(id) on delete set null,
  invoice_number text,
  discount_pct numeric not null default 0,
  reward_amount numeric not null default 0,
  status text not null default 'Pending' check (status in ('Pending', 'Earned', 'Redeemed', 'Cancelled')),
  earned_at timestamptz, redeemed_at timestamptz, redeemed_by text, redeemed_note text, redeemed_invoice text,
  created_at timestamptz not null default now()
);
create unique index if not exists referrals_one_per_friend on referrals (friend_phone) where status <> 'Cancelled';
create unique index if not exists referrals_one_per_invoice on referrals (invoice_id) where invoice_id is not null;

alter table referral_settings enable row level security;
alter table referral_members enable row level security;
alter table referrals enable row level security;
drop policy if exists referral_settings_read on referral_settings;
create policy referral_settings_read on referral_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists referral_settings_write on referral_settings;
create policy referral_settings_write on referral_settings for update to authenticated using (is_finance_admin()) with check (is_finance_admin());
drop policy if exists referral_members_read on referral_members;
create policy referral_members_read on referral_members for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists referrals_read on referrals;
create policy referrals_read on referrals for select to authenticated using (retail_user() or is_finance_admin());

create or replace function referral_new_code() returns text
language plpgsql volatile set search_path = public as $$
declare alpha text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := 'TP';
    for i in 1..5 loop c := c || substr(alpha, 1 + floor(random() * length(alpha))::int, 1); end loop;
    exit when not exists (select 1 from referral_members where code = c);
  end loop;
  return c;
end $$;

-- one member (and one code) per mobile number
create or replace function referral_ensure_member(p_phone text, p_name text) returns bigint
language plpgsql security definer set search_path = public as $$
declare ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); mid bigint;
begin
  if length(ph) <> 10 then return null; end if;
  select id into mid from referral_members where phone = ph;
  if mid is null then
    insert into referral_members (phone, name, code) values (ph, nullif(btrim(coalesce(p_name, '')), ''), referral_new_code())
    on conflict (phone) do nothing returning id into mid;
    if mid is null then select id into mid from referral_members where phone = ph; end if;
  elsif nullif(btrim(coalesce(p_name, '')), '') is not null then
    update referral_members set name = btrim(p_name) where id = mid and name is null;
  end if;
  return mid;
end $$;

create or replace function trg_referral_member_from_card() returns trigger language plpgsql security definer set search_path = public as $$
begin perform referral_ensure_member(new.phone, new.name); return new; end $$;
drop trigger if exists stamp_cards_referral on stamp_cards;
create trigger stamp_cards_referral after insert on stamp_cards for each row execute function trg_referral_member_from_card();

create or replace function trg_referral_member_from_invoice() returns trigger language plpgsql security definer set search_path = public as $$
begin perform referral_ensure_member(new.customer_phone, new.customer_name); return new; end $$;
drop trigger if exists retail_invoices_referral on retail_invoices;
create trigger retail_invoices_referral after insert on retail_invoices for each row execute function trg_referral_member_from_invoice();

-- codes for everyone who has already visited
do $$ declare r record; begin
  for r in select phone, name from stamp_cards loop perform referral_ensure_member(r.phone, r.name); end loop;
  for r in select distinct on (right(regexp_replace(customer_phone, '\D', '', 'g'), 10)) customer_phone, customer_name from retail_invoices where coalesce(customer_phone, '') <> '' loop perform referral_ensure_member(r.customer_phone, r.customer_name); end loop;
end $$;

-- the till asks: is this a valid code for this friend?
create or replace function referral_check(p_code text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s referral_settings%rowtype; m referral_members%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into s from referral_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The referral offer is switched off.'); end if;
  select * into m from referral_members where code = upper(btrim(coalesce(p_code, '')));
  if not found then return jsonb_build_object('ok', false, 'error', 'This referral code does not exist.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter the friend''s 10-digit mobile number first.'); end if;
  if ph = m.phone then return jsonb_build_object('ok', false, 'error', 'A customer cannot use their own referral code.'); end if;
  if exists (select 1 from referrals where friend_phone = ph and status <> 'Cancelled') then return jsonb_build_object('ok', false, 'error', 'This mobile number has already used a referral code.'); end if;
  if exists (select 1 from retail_invoices where right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10) = ph and status <> 'Cancelled') then
    return jsonb_build_object('ok', false, 'error', 'A referral code is only for a new customer''s first purchase. This mobile number has bought before.');
  end if;
  return jsonb_build_object('ok', true, 'referrer', coalesce(m.name, m.phone), 'pct', s.friend_discount_pct, 'reward', s.reward_amount);
end $$;

-- after the bill is created with the discount: link it to the referrer
create or replace function referral_record(p_invoice uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s referral_settings%rowtype; m referral_members%rowtype; inv retail_invoices%rowtype; ph text; chk jsonb;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_invoice;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  select * into s from referral_settings where id = 1;
  select * into m from referral_members where code = upper(btrim(coalesce(p_code, '')));
  if not found or not s.enabled then return jsonb_build_object('ok', false, 'error', 'This referral code is not valid.'); end if;
  ph := right(regexp_replace(coalesce(inv.customer_phone, ''), '\D', '', 'g'), 10);
  if length(ph) <> 10 or ph = m.phone then return jsonb_build_object('ok', false, 'error', 'The bill needs the friend''s own mobile number.'); end if;
  if exists (select 1 from referrals where friend_phone = ph and status <> 'Cancelled') then return jsonb_build_object('ok', false, 'error', 'This mobile number has already used a referral code.'); end if;
  if exists (select 1 from retail_invoices where id <> inv.id and created_at < inv.created_at and right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10) = ph and status <> 'Cancelled') then
    return jsonb_build_object('ok', false, 'error', 'This is not the friend''s first purchase.');
  end if;
  if coalesce(inv.discount_percent, 0) + 0.01 < s.friend_discount_pct then return jsonb_build_object('ok', false, 'error', 'The referral discount was not applied on the bill.'); end if;
  insert into referrals (referrer_id, code, friend_name, friend_phone, invoice_id, invoice_number, discount_pct, reward_amount, status, earned_at)
  values (m.id, m.code, inv.customer_name, ph, inv.id, inv.number, s.friend_discount_pct, s.reward_amount, case when inv.status = 'Paid' then 'Earned' else 'Pending' end, case when inv.status = 'Paid' then now() end);
  return jsonb_build_object('ok', true, 'referrer', coalesce(m.name, m.phone));
end $$;

-- reward becomes Earned when the friend's bill is paid; a cancelled bill cancels the reward
create or replace function trg_referral_invoice_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Paid' and old.status is distinct from 'Paid' then
    update referrals set status = 'Earned', earned_at = now() where invoice_id = new.id and status = 'Pending';
  elsif new.status = 'Cancelled' and old.status is distinct from 'Cancelled' then
    update referrals set status = 'Cancelled' where invoice_id = new.id and status in ('Pending', 'Earned');
  end if;
  return new;
end $$;
drop trigger if exists retail_invoices_referral_status on retail_invoices;
create trigger retail_invoices_referral_status after update of status on retail_invoices for each row execute function trg_referral_invoice_status();

-- reward balance of a customer (by mobile)
create or replace function referral_credit(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); n int; amt numeric; s referral_settings%rowtype;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false); end if;
  select * into s from referral_settings where id = 1;
  select count(*), coalesce(sum(r.reward_amount), 0) into n, amt from referrals r join referral_members m on m.id = r.referrer_id where m.phone = ph and r.status = 'Earned';
  return jsonb_build_object('ok', true, 'count', n, 'amount', amt, 'unit', s.reward_amount);
end $$;

-- use k earned rewards as a discount on a bill (the bill already carries the matching discount)
create or replace function referral_use_credit(p_invoice uuid, p_phone text, p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); ids bigint[]; amt numeric; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_invoice;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  select array_agg(x.id), coalesce(sum(x.reward_amount), 0) into ids, amt from (
    select r.id, r.reward_amount from referrals r join referral_members m on m.id = r.referrer_id
     where m.phone = ph and r.status = 'Earned' order by r.earned_at limit greatest(coalesce(p_count, 0), 0)) x;
  if ids is null or array_length(ids, 1) is distinct from p_count then return jsonb_build_object('ok', false, 'error', 'Not enough reward credit for this customer.'); end if;
  if coalesce(inv.discount_amount, 0) + 0.5 < amt then return jsonb_build_object('ok', false, 'error', 'The reward discount was not applied on the bill.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update referrals set status = 'Redeemed', redeemed_at = now(), redeemed_by = who, redeemed_note = 'Used as discount on the bill', redeemed_invoice = inv.number where id = any(ids);
  return jsonb_build_object('ok', true, 'amount', amt);
end $$;

-- hand the reward over in cash / by other means
create or replace function referral_mark_given(p_referral bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update referrals set status = 'Redeemed', redeemed_at = now(), redeemed_by = who, redeemed_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Given to the customer') where id = p_referral and status = 'Earned';
  if not found then return jsonb_build_object('ok', false, 'error', 'This reward is not waiting to be given.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- the customer's stamp-card page: code + how many friends joined
create or replace function stamp_referral(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c stamp_cards%rowtype; m referral_members%rowtype; s referral_settings%rowtype;
begin
  select * into c from stamp_cards where card_code = p_code;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into s from referral_settings where id = 1;
  select * into m from referral_members where phone = c.phone;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', s.enabled, 'code', m.code, 'pct', s.friend_discount_pct, 'reward', s.reward_amount,
    'friends', (select count(*) from referrals where referrer_id = m.id and status <> 'Cancelled'),
    'earned', (select coalesce(sum(reward_amount), 0) from referrals where referrer_id = m.id and status in ('Earned', 'Redeemed')),
    'available', (select coalesce(sum(reward_amount), 0) from referrals where referrer_id = m.id and status = 'Earned'));
end $$;

revoke all on function stamp_referral(text) from public;
grant execute on function stamp_referral(text) to anon, authenticated;
revoke all on function referral_check(text, text), referral_record(uuid, text), referral_credit(text), referral_use_credit(uuid, text, int), referral_mark_given(bigint, text) from public;
grant execute on function referral_check(text, text), referral_record(uuid, text), referral_credit(text), referral_use_credit(uuid, text, int), referral_mark_given(bigint, text) to authenticated;
notify pgrst, 'reload schema';
