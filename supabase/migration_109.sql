-- v160: price estimate — accessories cost, new default cost items, fabric per piece taken from past cutting.
-- Run after migration_108.sql. Safe to re-run.

alter table estimate_settings add column if not exists accessories numeric not null default 0;

-- starting values asked for: stitching 80, electricity 10, transport 10, accessories 10 (only fills items that are still 0)
update estimate_settings set
  transport = case when coalesce(transport, 0) = 0 then 10 else transport end,
  electricity = case when coalesce(electricity, 0) = 0 then 10 else electricity end,
  accessories = case when coalesce(accessories, 0) = 0 then 10 else accessories end,
  labour_tshirt = case when coalesce(labour_tshirt, 0) = 0 then 80 else labour_tshirt end,
  labour_pant = case when coalesce(labour_pant, 0) = 0 then 80 else labour_pant end,
  labour_skirt = case when coalesce(labour_skirt, 0) = 0 then 80 else labour_skirt end
 where id = 1;

-- what past cutting really used: per fabric and item, the kg / metres used and the pieces cut with it
-- (a cutting entry that used several fabrics shares its pieces between them in proportion to what each used; rejected entries are left out)
create or replace function estimate_history() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('fabric_id', fabric_id, 'item', item, 'kg', kg, 'meters', m, 'pieces', pcs))
    from (
      select u.fabric_id, c.item_description as item,
             sum(coalesce(u.kg_used, 0)) as kg, sum(coalesce(u.meters_used, 0)) as m,
             sum(p.pieces * case when t.tot > 0 then (coalesce(u.kg_used, 0) + coalesce(u.meters_used, 0)) / t.tot else 1.0 / t.n end) as pcs
        from fabric_usage u
        join cutting_entries c on c.id = u.cutting_entry_id and c.status <> 'Rejected'
        join lateral (select coalesce(sum((e.value)::numeric), 0) as pieces
                        from jsonb_each_text(coalesce(c.sizes, '{}'::jsonb)) e where e.value ~ '^[0-9]+(\.[0-9]+)?$') p on true
        join lateral (select sum(coalesce(x.kg_used, 0) + coalesce(x.meters_used, 0)) as tot, count(*) as n
                        from fabric_usage x where x.cutting_entry_id = c.id and not coalesce(x.restored, false)) t on true
       where not coalesce(u.restored, false) and u.fabric_id is not null
       group by u.fabric_id, c.item_description
      having sum(p.pieces * case when t.tot > 0 then (coalesce(u.kg_used, 0) + coalesce(u.meters_used, 0)) / t.tot else 1.0 / t.n end) > 0
    ) z), '[]'::jsonb);
end $$;
grant execute on function estimate_history() to authenticated;
