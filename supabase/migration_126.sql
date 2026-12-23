-- migration_126.sql — v196: the customer's order link now imports measurements too, and re-importing never duplicates students.
-- Run after migration_125.sql. Safe to run twice.
-- public_import_students used to accept only name / class / section / roll. It now also accepts, per student,
--   "records": [{"item": "Shirt", "size": "32", "m": {"Length": "24"}}]
-- A student already in the list (same name + class + section, roll no equal or blank on either side) is UPDATED
-- (sizes written / replaced) instead of being added again.
create or replace function public_import_students(p_order_number text, p_tracking_code text, p_students jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r jsonb; rec jsonb; added int := 0; updated int := 0; skipped int := 0;
  n text; c text; s text; rl text; sid uuid; k text; seen text[] := '{}'; it text; sz text; mm jsonb; nrec int;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  if jsonb_typeof(p_students) <> 'array' then raise exception 'Invalid list'; end if;
  if jsonb_array_length(p_students) > 3000 then raise exception 'Too many students in one upload (max 3000)'; end if;
  for r in select * from jsonb_array_elements(p_students) loop
    n := left(regexp_replace(btrim(coalesce(r->>'name','')), '\s+', ' ', 'g'), 120);
    c := nullif(left(regexp_replace(btrim(coalesce(r->>'class_name','')), '\s+', ' ', 'g'), 20), '');
    s := nullif(upper(left(regexp_replace(btrim(coalesce(r->>'section','')), '\s+', ' ', 'g'), 20)), '');
    rl := nullif(left(btrim(coalesce(r->>'roll_no','')), 30), '');
    if n = '' then skipped := skipped + 1; continue; end if;
    k := lower(n) || '|' || coalesce(lower(c),'') || '|' || coalesce(lower(s),'') || '|' || coalesce(rl,'');
    if k = any(seen) then skipped := skipped + 1; continue; end if;
    seen := seen || k;
    select x.id into sid from measurement_students x
      where x.order_id = o.id
        and lower(regexp_replace(btrim(x.student_name), '\s+', ' ', 'g')) = lower(n)
        and coalesce(lower(btrim(x.class_name)),'') = coalesce(lower(c),'')
        and coalesce(lower(btrim(x.section)),'') = coalesce(lower(s),'')
        and (rl is null or nullif(btrim(coalesce(x.roll_no,'')),'') is null or x.roll_no = rl)
      order by (select count(*) from measurement_records q where q.student_id = x.id) desc, x.created_at limit 1;
    nrec := 0;
    if sid is null then
      insert into measurement_students(order_id, student_name, class_name, section, roll_no, created_by)
        values (o.id, n, c, s, rl, 'Customer upload') returning id into sid;
      added := added + 1;
    else
      if rl is not null then update measurement_students set roll_no = rl where id = sid and nullif(btrim(coalesce(roll_no,'')),'') is null; end if;
      updated := updated + 1;
    end if;
    if jsonb_typeof(r->'records') = 'array' then
      for rec in select * from jsonb_array_elements(r->'records') loop
        it := btrim(coalesce(rec->>'item',''));
        sz := nullif(left(btrim(coalesce(rec->>'size','')), 20), '');
        mm := case when jsonb_typeof(rec->'m') = 'object' then rec->'m' else '{}'::jsonb end;
        exit when nrec >= 40;
        if it = '' or (sz is null and mm = '{}'::jsonb) then continue; end if;
        if not exists (select 1 from measurement_items i where i.name = it) then continue; end if;
        insert into measurement_records(student_id, item, size, m, created_by, updated_at)
          values (sid, it, sz, mm, 'Customer upload', now())
        on conflict (student_id, item) do update set size = excluded.size, m = excluded.m, updated_at = now();
        nrec := nrec + 1;
      end loop;
    end if;
  end loop;
  return json_build_object('added', added, 'updated', updated, 'skipped', skipped);
end $$;
grant execute on function public_import_students(text, text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
