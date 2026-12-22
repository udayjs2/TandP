-- migration_120.sql — v178: stamp-card login with the registered mobile number only (for the card opened from the Home Screen).
-- Safe to run twice. Run after migration_119.sql.
create or replace function stamp_login(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter your 10-digit mobile number.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then return jsonb_build_object('ok', false, 'notfound', true, 'error', 'No card found for this mobile number. Scan the QR code at our shop to get your card.'); end if;
  return jsonb_build_object('ok', true, 'code', c.card_code);
end $$;
revoke all on function stamp_login(text) from public;
grant execute on function stamp_login(text) to anon, authenticated;
notify pgrst, 'reload schema';
