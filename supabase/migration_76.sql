-- migration_76.sql — v102: customers upload their student roster (name, class, section, roll no) from the tracking link.
-- Run after migration_75.sql. Needs order number + tracking code. Adds students only (never edits/deletes); duplicates are skipped.
create or replace function public_import_students(p_order_number text, p_tracking_code text, p_students jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r jsonb; added int := 0; skipped int := 0;
  n text; c text; s text; rl text;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  if jsonb_typeof(p_students) <> 'array' then raise exception 'Invalid list'; end if;
  if jsonb_array_length(p_students) > 3000 then raise exception 'Too many students in one upload (max 3000)'; end if;
  for r in select * from jsonb_array_elements(p_students) loop
    n := left(btrim(coalesce(r->>'name','')), 120);
    c := nullif(left(btrim(coalesce(r->>'class_name','')), 20), '');
    s := nullif(upper(left(btrim(coalesce(r->>'section','')), 20)), '');
    rl := nullif(left(btrim(coalesce(r->>'roll_no','')), 30), '');
    if n = '' then skipped := skipped + 1; continue; end if;
    if exists (select 1 from measurement_students x where x.order_id = o.id
        and lower(x.student_name) = lower(n) and coalesce(lower(x.class_name),'') = coalesce(lower(c),'')
        and coalesce(lower(x.section),'') = coalesce(lower(s),'') and coalesce(x.roll_no,'') = coalesce(rl,'')) then
      skipped := skipped + 1; continue;
    end if;
    insert into measurement_students(order_id, student_name, class_name, section, roll_no, created_by)
      values (o.id, n, c, s, rl, 'Customer upload');
    added := added + 1;
  end loop;
  return json_build_object('added', added, 'skipped', skipped);
end $$;
grant execute on function public_import_students(text, text, jsonb) to anon, authenticated;
