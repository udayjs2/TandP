-- migration_124.sql — v189: favourite modules / screens per person (shown on their Dashboard).
-- Safe to run twice. Run after migration_123.sql.
create table if not exists user_favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module text not null,
  sub text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, module, sub)
);
create index if not exists user_favorites_user_idx on user_favorites (user_id, created_at);
alter table user_favorites enable row level security;
drop policy if exists user_favorites_select on user_favorites;
drop policy if exists user_favorites_insert on user_favorites;
drop policy if exists user_favorites_delete on user_favorites;
create policy user_favorites_select on user_favorites for select to authenticated using (user_id = auth.uid());
create policy user_favorites_insert on user_favorites for insert to authenticated with check (user_id = auth.uid());
create policy user_favorites_delete on user_favorites for delete to authenticated using (user_id = auth.uid());
revoke all on user_favorites from anon;
grant select, insert, delete on user_favorites to authenticated;
notify pgrst, 'reload schema';
