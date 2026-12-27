-- migration_129.sql — v204: a saved Price Estimate creates / updates the customer's own rate card. Run after migration_128.sql. Safe to run twice.

alter table rate_cards add column if not exists from_estimate boolean not null default false;
alter table rate_card_items add column if not exists source_estimate_id uuid;

-- p_items: [{category, description, unit, rate, class_from, class_to}]. Everyone who can save an estimate can call it
-- (sales cannot write rate_cards directly). Prices from this estimate replace the earlier prices of the same estimate and of the
-- same product; anything else on the card (including hand edits to other items) is left alone.
create or replace function save_estimate_rate_card(p_estimate uuid, p_customer text, p_items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; it jsonb; k int := 0; cname text := nullif(trim(coalesce(p_customer, '')), '');
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  if cname is null then return null; end if;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then return null; end if;
  select id into cid from rate_cards where kind = 'customer' and from_estimate and lower(customer_name) = lower(cname) order by created_at limit 1;
  if cid is null then
    insert into rate_cards (name, kind, customer_name, valid_from, notes, from_estimate, created_by)
    values ('Estimate — ' || cname, 'customer', cname, current_date, 'Made from the saved Price Estimate. Edit any price here.', true,
            (select name from profiles where id = auth.uid()))
    returning id into cid;
  end if;
  delete from rate_card_items where rate_card_id = cid and source_estimate_id = p_estimate;
  delete from rate_card_items i where i.rate_card_id = cid and exists (
    select 1 from jsonb_array_elements(p_items) n
    where lower(trim(n->>'category')) = lower(trim(i.category)) and lower(trim(coalesce(n->>'description',''))) = lower(trim(i.description)));
  select coalesce(max(sort_no), 0) into k from rate_card_items where rate_card_id = cid;
  for it in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    insert into rate_card_items (rate_card_id, category, description, unit, rate, class_from, class_to, sort_no, source_estimate_id)
    values (cid, left(trim(it->>'category'), 120), left(trim(coalesce(it->>'description','')), 160), coalesce(nullif(it->>'unit',''), 'piece'),
            greatest(coalesce(nullif(it->>'rate','')::numeric, 0), 0), nullif(it->>'class_from','')::int, nullif(it->>'class_to','')::int, k, p_estimate);
  end loop;
  return cid;
end $$;
revoke execute on function save_estimate_rate_card(uuid, text, jsonb) from public, anon;
grant execute on function save_estimate_rate_card(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
