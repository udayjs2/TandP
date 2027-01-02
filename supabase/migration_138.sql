-- migration_138.sql — v218: Retail and T&P Compass become Admin-only; Admin can grant Retail to any user;
-- Retail configuration is Admin-only for everyone; casual leave can no longer be requested; product deletes need Admin approval.
-- Run after migration_137.sql. Safe to run twice.

-- ---------------------------------------------------------------- Retail: Admin, or a user the Admin granted "retail" to
create or replace function retail_user() returns boolean
language sql security definer stable set search_path = public as $$
  select coalesce(
    exists (select 1 from profiles where id = auth.uid() and role = 'admin')
    or exists (select 1 from user_module_access a where a.user_id = auth.uid() and 'retail' = any (a.modules)), false)
$$;
create or replace function retail_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select coalesce(exists (select 1 from profiles where id = auth.uid() and role = 'admin'), false)
$$;
grant execute on function retail_user(), retail_admin() to authenticated;
revoke execute on function retail_admin() from public, anon;

-- people who may read the product catalogue to sell it also include Retail-granted users
create or replace function kids_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales','cutting_master','tl'))
      or exists (select 1 from user_module_access a where a.user_id = auth.uid() and 'retail' = any (a.modules))
$$;

-- reading retail data: Retail users only (no longer "or Finance")
do $$
declare r record;
begin
  for r in select * from (values
    ('retail_settings', 'retail_settings_read'), ('retail_invoices', 'retail_invoices_read'), ('retail_invoice_lines', 'retail_lines_read'),
    ('stamp_settings', 'stamp_settings_read'), ('stamp_cards', 'stamp_cards_read'), ('stamp_visits', 'stamp_visits_read'),
    ('referral_settings', 'referral_settings_read'), ('referral_members', 'referral_members_read'), ('referrals', 'referrals_read')
  ) as x(tbl, pol) loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop policy if exists %I on %I', r.pol, r.tbl);
      execute format('create policy %I on %I for select to authenticated using (retail_user())', r.pol, r.tbl);
    end if;
  end loop;
  -- configuration (stamp-card and referral programme settings): Admin only
  for r in select * from (values ('stamp_settings', 'stamp_settings_write'), ('referral_settings', 'referral_settings_write')) as x(tbl, pol) loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop policy if exists %I on %I', r.pol, r.tbl);
      execute format('create policy %I on %I for update to authenticated using (retail_admin()) with check (retail_admin())', r.pol, r.tbl);
    end if;
  end loop;
end $$;

-- the functions: drop the "or Finance" allowance and make settings / QR changes Admin-only (patched in place so the rest of each function is untouched)
do $$
declare r record; d text; n text;
begin
  for r in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname in ('stamp_redeem', 'stamp_staff_add', 'referral_check', 'referral_record', 'referral_credit', 'referral_use_credit', 'referral_mark_given', 'retail_save_settings', 'stamp_reset_token') loop
    d := pg_get_functiondef(r.oid); n := d;
    n := replace(n, ' or coalesce(is_finance_admin(), false)', '');
    n := replace(n, 'not (is_admin() or is_finance_admin())', 'not retail_admin()');
    n := replace(n, 'Only the Admin / Finance can change retail settings.', 'Only the Admin can change retail settings.');
    n := replace(n, 'not coalesce(is_finance_admin(), false)', 'not retail_admin()');
    n := replace(n, 'Only Admin or Finance can change the QR code.', 'Only the Admin can change the QR code.');
    if n <> d then execute n; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- Compass: Admin only
create or replace function compass_can_view() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;
create or replace function compass_can_update() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;
-- Compass cannot be handed out through module access: remove any grant that already exists
update user_module_access set modules = array_remove(modules, 'compass') where 'compass' = any (modules);

-- ---------------------------------------------------------------- casual leave is no longer offered
alter table leave_requests alter column leave_type set default 'Earned';
create or replace function trg_no_new_casual_leave() returns trigger language plpgsql as $$
begin
  if new.leave_type = 'Casual' then raise exception 'Casual leave is no longer offered. Choose earned leave, sick leave or leave without pay.'; end if;
  return new;
end $$;
drop trigger if exists no_new_casual_leave on leave_requests;
create trigger no_new_casual_leave before insert on leave_requests for each row execute function trg_no_new_casual_leave();

-- ---------------------------------------------------------------- deleting a product needs the Admin's approval
-- (products and their sizes/photos were already guarded; the retail own-product list is added so nobody else can delete it directly)
do $$
declare t text;
begin
  foreach t in array array['own_products', 'kids_dresses', 'kids_dress_sizes', 'kids_dress_images'] loop
    if to_regclass('public.' || t) is not null and exists (select 1 from pg_proc where proname = 'trg_guard_delete') then
      execute format('drop trigger if exists guard_delete on public.%I', t);
      execute format('create trigger guard_delete before delete on public.%I for each row execute function trg_guard_delete()', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
