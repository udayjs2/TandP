-- Run this once in the Supabase SQL editor (fixes online status + calling).
-- Online status and call signalling use PRIVATE realtime channels named 'tp-…'; only signed-in users may use them
-- (an anonymous visitor with the public key cannot see who is online or listen to a call).
-- NOTE: there is no dashboard switch to turn on; these two policies + `private: true` in the app are what enforce it.
-- (RLS on realtime.messages is already enabled by Supabase, so we only create the policies.)
drop policy if exists tp_comm_realtime_read on realtime.messages;
drop policy if exists tp_comm_realtime_write on realtime.messages;
create policy tp_comm_realtime_read on realtime.messages for select to authenticated using (realtime.topic() like 'tp-%');
create policy tp_comm_realtime_write on realtime.messages for insert to authenticated with check (realtime.topic() like 'tp-%');

select policyname, cmd from pg_policies where schemaname = 'realtime' and tablename = 'messages';
