-- migration_74: push notifications (devices that opted in) + one-push-per-receipt marker
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz default now()
);
create index if not exists push_subscriptions_user on push_subscriptions(user_id);
alter table push_subscriptions enable row level security;
drop policy if exists "push_own_select" on push_subscriptions;
drop policy if exists "push_own_insert" on push_subscriptions;
drop policy if exists "push_own_update" on push_subscriptions;
drop policy if exists "push_own_delete" on push_subscriptions;
create policy "push_own_select" on push_subscriptions for select using (user_id = auth.uid());
create policy "push_own_insert" on push_subscriptions for insert with check (user_id = auth.uid());
create policy "push_own_update" on push_subscriptions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "push_own_delete" on push_subscriptions for delete using (user_id = auth.uid());

alter table purchase_requests add column if not exists push_sent_at timestamptz;
