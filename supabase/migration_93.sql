-- migration_93.sql — v136: purchases of collars & cuffs go to the Collar & Cuffs module (not Thread/Elastic/Accessories).
-- Run after migration_92.sql. Safe to run twice.

-- 1. new purchase category
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'purchase_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%Spare Parts%' loop
    execute format('alter table purchase_requests drop constraint %I', c);
  end loop;
  alter table purchase_requests add constraint purchase_requests_category_check check (category in ('Fabric','Machine','Spare Parts','Accessories','Collar & Cuffs','Other'));
end $$;

-- 2. fully-approved collar/cuff purchases are booked as Raw Material expenditure, like Accessories
do $$ declare d text; begin
  select pg_get_functiondef('approve_purchase_request(uuid)'::regprocedure) into d;
  if position($q$when 'Accessories' then 'Raw Material'$q$ in d) > 0 and position('Collar & Cuffs' in d) = 0 then
    d := replace(d, $q$when 'Accessories' then 'Raw Material'$q$, $q$when 'Accessories' then 'Raw Material' when 'Collar & Cuffs' then 'Raw Material'$q$);
    execute d;
  end if;
end $$;

-- 3. vendors created from a collar/cuff request are filed under Accessories
do $$ declare d text; begin
  select pg_get_functiondef('sync_vendor_from_request()'::regprocedure) into d;
  if position($q$when 'Accessories' then 'Accessories'$q$ in d) > 0 and position('Collar & Cuffs' in d) = 0 then
    d := replace(d, $q$when 'Accessories' then 'Accessories'$q$, $q$when 'Accessories' then 'Accessories' when 'Collar & Cuffs' then 'Accessories'$q$);
    execute d;
  end if;
end $$;

-- 4. receiving: category "Collar & Cuffs" (or an Accessories request received as collar_cuff) adds stock to collar_cuff_items
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('collar_cuff_save' in d) = 0 then
    if position($q$v_fid uuid;$q$ in d) = 0 or position($q$elsif r.category = 'Accessories' then$q$ in d) = 0 then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    d := replace(d, $q$v_fid uuid;$q$, $q$v_fid uuid; v_cc json; v_kind text;$q$);
    d := replace(d, $q$elsif r.category = 'Accessories' then$q$, $q$elsif r.category = 'Collar & Cuffs' or (r.category = 'Accessories' and p_inv->>'mode' = 'collar_cuff') then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    v_msg := '';
    foreach v_kind in array (case when p_inv->>'kind' = 'both' then array['collar','cuff'] else array[coalesce(nullif(p_inv->>'kind',''),'collar')] end) loop
      v_cc := collar_cuff_save(v_kind, nullif(p_inv->>'size','')::int, p_inv->>'color', coalesce(nullif(p_inv->>'tipping_type',''),'none'), p_inv->>'tip1', p_inv->>'tip2', v_q::int,
              case when v_q > 0 and v_amt > 0 then round(v_amt / v_q / (case when p_inv->>'kind' = 'both' then 2 else 1 end), 2) end, r.vendor, 'Received via purchase request');
      if not coalesce((v_cc->>'ok')::boolean, false) then raise exception '%', coalesce(v_cc->>'error', 'Could not add to Collar & Cuffs'); end if;
      v_msg := v_msg || case when v_msg = '' then '' else ', ' end || 'Collar & Cuffs: ' || v_kind || ' +' || v_q;
    end loop;
  elsif r.category = 'Accessories' then$q$);
    execute d;
  end if;
end $$;
