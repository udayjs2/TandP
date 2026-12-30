-- migration_135.sql — v214: Communication module (chat, calling, meetings) + online status.
-- Run after migration_134.sql. Safe to run twice. Nothing here is readable by anon.

-- ---------------------------------------------------------------- tables
create table if not exists chat_rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct', 'group')),
  name text,
  direct_key text unique,                 -- 'idA:idB' (sorted) so two people never get two direct chats
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now(),
  last_message_at timestamptz default now()
);
create table if not exists chat_members (
  room_id uuid not null references chat_rooms(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  is_admin boolean not null default false,
  joined_at timestamptz default now(),
  last_read_at timestamptz default now(),
  primary key (room_id, user_id)
);
create index if not exists chat_members_user_idx on chat_members(user_id);
create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references chat_rooms(id) on delete cascade,
  sender_id uuid references profiles(id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  kind text not null default 'text' check (kind in ('text', 'system', 'call')),
  created_at timestamptz default now()
);
create index if not exists chat_messages_room_idx on chat_messages(room_id, created_at desc);
create table if not exists chat_calls (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references chat_rooms(id) on delete cascade,
  started_by uuid references profiles(id) on delete set null,
  media text not null default 'audio' check (media in ('audio', 'video')),
  started_at timestamptz default now(),
  ended_at timestamptz
);
create index if not exists chat_calls_room_idx on chat_calls(room_id, started_at desc);
create table if not exists chat_call_invites (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references chat_calls(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  invited_by uuid references profiles(id) on delete set null,
  status text not null default 'ringing' check (status in ('ringing', 'joined', 'declined', 'missed')),
  created_at timestamptz default now()
);
create index if not exists chat_call_invites_user_idx on chat_call_invites(user_id, created_at desc);
create table if not exists chat_meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  notes text,
  starts_at timestamptz not null,
  duration_min int not null default 30 check (duration_min between 5 and 480),
  media text not null default 'video' check (media in ('audio', 'video')),
  everyone boolean not null default false,
  cancelled boolean not null default false,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
create table if not exists chat_meeting_attendees (
  meeting_id uuid not null references chat_meetings(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  primary key (meeting_id, user_id)
);

-- ---------------------------------------------------------------- helper
create or replace function is_chat_member(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_members where room_id = p_room and user_id = auth.uid());
$$;
create or replace function is_chat_room_admin(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_members where room_id = p_room and user_id = auth.uid() and is_admin)
      or exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;
create or replace function can_see_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_meetings m where m.id = p_meeting and not m.cancelled
           and (m.everyone or m.created_by = auth.uid()
                or exists (select 1 from chat_meeting_attendees a where a.meeting_id = m.id and a.user_id = auth.uid())))
      or exists (select 1 from chat_meetings m where m.id = p_meeting and m.created_by = auth.uid());
$$;

-- ---------------------------------------------------------------- RLS
alter table chat_rooms enable row level security;
alter table chat_members enable row level security;
alter table chat_messages enable row level security;
alter table chat_calls enable row level security;
alter table chat_call_invites enable row level security;
alter table chat_meetings enable row level security;
alter table chat_meeting_attendees enable row level security;

drop policy if exists chat_rooms_select on chat_rooms;
create policy chat_rooms_select on chat_rooms for select using (is_chat_member(id));
-- (rooms are created/renamed only through the functions below)

drop policy if exists chat_members_select on chat_members;
create policy chat_members_select on chat_members for select using (is_chat_member(room_id));

drop policy if exists chat_messages_select on chat_messages;
drop policy if exists chat_messages_insert on chat_messages;
create policy chat_messages_select on chat_messages for select using (is_chat_member(room_id));
create policy chat_messages_insert on chat_messages for insert with check (sender_id = auth.uid() and is_chat_member(room_id));

drop policy if exists chat_calls_select on chat_calls;
drop policy if exists chat_calls_update on chat_calls;
create policy chat_calls_select on chat_calls for select using (
  started_by = auth.uid() or (room_id is not null and is_chat_member(room_id))
  or exists (select 1 from chat_call_invites i where i.call_id = chat_calls.id and i.user_id = auth.uid()));
create policy chat_calls_update on chat_calls for update using (
  started_by = auth.uid() or (room_id is not null and is_chat_member(room_id)));

drop policy if exists chat_call_invites_select on chat_call_invites;
drop policy if exists chat_call_invites_update on chat_call_invites;
create policy chat_call_invites_select on chat_call_invites for select using (user_id = auth.uid() or invited_by = auth.uid());
create policy chat_call_invites_update on chat_call_invites for update using (user_id = auth.uid());

drop policy if exists chat_meetings_select on chat_meetings;
create policy chat_meetings_select on chat_meetings for select using (can_see_meeting(id));
drop policy if exists chat_meeting_attendees_select on chat_meeting_attendees;
create policy chat_meeting_attendees_select on chat_meeting_attendees for select using (user_id = auth.uid() or can_see_meeting(meeting_id));

revoke all on chat_rooms, chat_members, chat_messages, chat_calls, chat_call_invites, chat_meetings, chat_meeting_attendees from anon;
revoke insert, update, delete on chat_rooms, chat_members, chat_meetings, chat_meeting_attendees from authenticated;
revoke insert on chat_call_invites from authenticated;
revoke insert on chat_calls from authenticated;
revoke delete on chat_messages, chat_calls, chat_call_invites from authenticated;
revoke update on chat_messages from authenticated;
revoke update on chat_calls from authenticated;
-- exactly what the app needs, nothing more
grant select on chat_rooms, chat_members, chat_messages, chat_calls, chat_call_invites, chat_meetings, chat_meeting_attendees to authenticated;
grant insert on chat_messages to authenticated;
grant update (status) on chat_call_invites to authenticated;

-- keep the room list sorted by the latest message
create or replace function chat_touch_room() returns trigger language plpgsql security definer set search_path = public as $$
begin update chat_rooms set last_message_at = new.created_at where id = new.room_id; return new; end $$;
drop trigger if exists chat_touch_room_t on chat_messages;
create trigger chat_touch_room_t after insert on chat_messages for each row execute function chat_touch_room();

-- ---------------------------------------------------------------- functions (all need a signed-in user)
create or replace function chat_create_room(p_kind text, p_name text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); ids uuid[]; rid uuid; k text;
begin
  if me is null then raise exception 'sign in first'; end if;
  select array_agg(distinct x) into ids from unnest(coalesce(p_members, '{}') || me) x
    where exists (select 1 from profiles where id = x);
  if p_kind = 'direct' then
    if coalesce(array_length(ids, 1), 0) <> 2 then raise exception 'a direct chat is between two people'; end if;
    select string_agg(x::text, ':' order by x::text) into k from unnest(ids) x;
    select id into rid from chat_rooms where direct_key = k;
    if rid is not null then return rid; end if;
    insert into chat_rooms (kind, direct_key, created_by) values ('direct', k, me) returning id into rid;
  elsif p_kind = 'group' then
    if coalesce(array_length(ids, 1), 0) < 2 then raise exception 'pick at least one other person'; end if;
    insert into chat_rooms (kind, name, created_by) values ('group', nullif(trim(p_name), ''), me) returning id into rid;
  else raise exception 'bad kind'; end if;
  insert into chat_members (room_id, user_id, is_admin) select rid, x, (x = me and p_kind = 'group') from unnest(ids) x;
  return rid;
end $$;

create or replace function chat_add_members(p_room uuid, p_members uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from chat_rooms where id = p_room and kind = 'group') then raise exception 'not a group'; end if;
  if not is_chat_room_admin(p_room) then raise exception 'only a group admin can add people'; end if;
  insert into chat_members (room_id, user_id) select p_room, x from unnest(p_members) x
    where exists (select 1 from profiles where id = x) on conflict do nothing;
end $$;

create or replace function chat_remove_member(p_room uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user <> auth.uid() and not is_chat_room_admin(p_room) then raise exception 'only a group admin can remove people'; end if;
  delete from chat_members where room_id = p_room and user_id = p_user
    and exists (select 1 from chat_rooms where id = p_room and kind = 'group');
end $$;

create or replace function chat_rename_room(p_room uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_chat_room_admin(p_room) then raise exception 'only a group admin can rename'; end if;
  update chat_rooms set name = nullif(trim(p_name), '') where id = p_room and kind = 'group';
end $$;

create or replace function chat_mark_read(p_room uuid) returns void
language sql security definer set search_path = public as $$
  update chat_members set last_read_at = now() where room_id = p_room and user_id = auth.uid();
$$;

create or replace function chat_unread() returns table(room_id uuid, n bigint)
language sql stable security definer set search_path = public as $$
  select m.room_id, count(x.id) from chat_members m
  join chat_messages x on x.room_id = m.room_id and x.created_at > m.last_read_at and x.sender_id is distinct from auth.uid() and x.kind = 'text'
  where m.user_id = auth.uid() group by m.room_id;
$$;

-- start a call in a room; everyone else in the room is rung
create or replace function chat_start_call(p_room uuid, p_media text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid;
begin
  if not is_chat_member(p_room) then raise exception 'not in this chat'; end if;
  select id into cid from chat_calls where room_id = p_room and ended_at is null and started_at > now() - interval '12 hours' order by started_at desc limit 1;
  if cid is not null then return cid; end if;   -- a call is already running here: join it instead
  insert into chat_calls (room_id, started_by, media) values (p_room, me, case when p_media = 'video' then 'video' else 'audio' end) returning id into cid;
  insert into chat_call_invites (call_id, user_id, invited_by)
    select cid, user_id, me from chat_members where room_id = p_room and user_id <> me;
  return cid;
end $$;

-- add more people (in the chat or not) to a running call
create or replace function chat_invite_to_call(p_call uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c chat_calls%rowtype;
begin
  select * into c from chat_calls where id = p_call and ended_at is null;
  if not found then raise exception 'this call has ended'; end if;
  if not (c.started_by = me or (c.room_id is not null and is_chat_member(c.room_id))
          or exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = me and i.status = 'joined')) then
    raise exception 'not allowed'; end if;
  insert into chat_call_invites (call_id, user_id, invited_by)
    select p_call, x, me from unnest(p_users) x
    where x <> me and exists (select 1 from profiles where id = x)
      and not exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = x and i.status in ('ringing', 'joined'));
end $$;

create or replace function chat_end_call(p_call uuid) returns void
language sql security definer set search_path = public as $$
  update chat_calls set ended_at = now()
  where id = p_call and ended_at is null and (started_by = auth.uid() or (room_id is not null and is_chat_member(room_id))
        or exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = auth.uid()));
$$;

create or replace function chat_schedule_meeting(p_title text, p_notes text, p_starts timestamptz, p_duration int, p_media text, p_everyone boolean, p_attendees uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mid uuid;
begin
  if me is null then raise exception 'sign in first'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'give the meeting a title'; end if;
  insert into chat_meetings (title, notes, starts_at, duration_min, media, everyone, created_by)
    values (trim(p_title), nullif(trim(p_notes), ''), p_starts, greatest(5, least(coalesce(p_duration, 30), 480)), case when p_media = 'audio' then 'audio' else 'video' end, coalesce(p_everyone, false), me)
    returning id into mid;
  insert into chat_meeting_attendees (meeting_id, user_id)
    select mid, x from unnest(coalesce(p_attendees, '{}') || me) x where exists (select 1 from profiles where id = x) on conflict do nothing;
  return mid;
end $$;

create or replace function chat_cancel_meeting(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update chat_meetings set cancelled = true
   where id = p_meeting and (created_by = auth.uid() or exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
end $$;

revoke execute on function is_chat_member(uuid), is_chat_room_admin(uuid), can_see_meeting(uuid),
  chat_create_room(text, text, uuid[]), chat_add_members(uuid, uuid[]), chat_remove_member(uuid, uuid), chat_rename_room(uuid, text),
  chat_mark_read(uuid), chat_unread(), chat_start_call(uuid, text), chat_invite_to_call(uuid, uuid[]), chat_end_call(uuid),
  chat_schedule_meeting(text, text, timestamptz, int, text, boolean, uuid[]), chat_cancel_meeting(uuid) from public, anon;
grant execute on function is_chat_member(uuid), is_chat_room_admin(uuid), can_see_meeting(uuid),
  chat_create_room(text, text, uuid[]), chat_add_members(uuid, uuid[]), chat_remove_member(uuid, uuid), chat_rename_room(uuid, text),
  chat_mark_read(uuid), chat_unread(), chat_start_call(uuid, text), chat_invite_to_call(uuid, uuid[]), chat_end_call(uuid),
  chat_schedule_meeting(text, text, timestamptz, int, text, boolean, uuid[]), chat_cancel_meeting(uuid) to authenticated;

-- ---------------------------------------------------------------- realtime
do $$
declare t text;
begin
  foreach t in array array['chat_messages', 'chat_members', 'chat_call_invites', 'chat_calls', 'chat_meetings'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- Online status and call signalling use PRIVATE realtime channels named 'tp-…'; only signed-in users may use them
-- (an anonymous visitor with the public key cannot see who is online or listen to a call).
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'alter table realtime.messages enable row level security';
    execute 'drop policy if exists tp_comm_realtime_read on realtime.messages';
    execute 'drop policy if exists tp_comm_realtime_write on realtime.messages';
    execute $p$create policy tp_comm_realtime_read on realtime.messages for select to authenticated using (realtime.topic() like 'tp-%')$p$;
    execute $p$create policy tp_comm_realtime_write on realtime.messages for insert to authenticated with check (realtime.topic() like 'tp-%')$p$;
  end if;
exception when others then
  raise notice 'realtime.messages policies were not created (%): enable Realtime Authorization in Supabase, then re-run this block', sqlerrm;
end $$;

notify pgrst, 'reload schema';
