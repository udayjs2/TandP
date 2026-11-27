-- migration_75: Production Manager can approve Quality Gate 2 and Gate 3, and can approve a cut-vs-stitched count difference with a recorded reason
drop function if exists submit_quality_inspection(uuid, text, jsonb, numeric, numeric, text, text[]);
create or replace function submit_quality_inspection(
  p_order_id uuid, p_decision text, p_checks jsonb,
  p_inspected numeric, p_defective numeric, p_notes text, p_photos text[], p_count_override text default null
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; v_counts json; v_cut numeric; v_stitched numeric;
  v_checks jsonb := '[]'; c jsonb; v_res text; v_role text; v_override boolean := false;
begin
  if not is_quality_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Quality Manager can inspect orders');
  end if;
  if p_decision not in ('Approved','Rejected') then
    return json_build_object('ok', false, 'error', 'Invalid decision');
  end if;
  select name, role into v_name, v_role from profiles where id = auth.uid();
  v_counts := order_count_summary(p_order_id);
  v_cut := (v_counts->>'cut')::numeric;
  v_stitched := (v_counts->>'stitched')::numeric;

  -- re-write the count check from the real numbers so it can't be faked
  for c in select * from jsonb_array_elements(p_checks) loop
    v_res := c->>'result';
    if c->>'key' = 'count_match' and v_cut > 0 then
      v_res := case when v_cut = v_stitched then 'Pass' else 'Fail' end;
      -- the Production Manager (or admin) may approve a count difference by recording the reason
      if v_res = 'Fail' and v_role in ('pm','admin') and coalesce(trim(p_count_override),'') <> '' then
        v_res := 'Pass'; v_override := true;
        c := jsonb_set(c, '{note}', to_jsonb('Count difference approved by ' || v_name || ': ' || trim(p_count_override) || ' (Cut ' || v_cut || ', Stitched ' || v_stitched || ')'));
      end if;
    end if;
    if v_res not in ('Pass','Fail','NA') then
      return json_build_object('ok', false, 'error', 'Answer every check (Pass / Fail / N/A)');
    end if;
    v_checks := v_checks || jsonb_build_array(jsonb_set(c, '{result}', to_jsonb(v_res)));
  end loop;

  if p_decision = 'Approved' then
    if exists (select 1 from jsonb_array_elements(v_checks) x where x->>'result' = 'Fail') then
      return json_build_object('ok', false, 'error',
        case when v_cut > 0 and v_cut <> v_stitched
             then 'Stitched count (' || v_stitched || ') does not match cut count (' || v_cut || ')'
             else 'A failed check cannot be approved — reject the order or fix the issue and re-inspect' end);
    end if;
  elsif coalesce(trim(p_notes),'') = '' then
    return json_build_object('ok', false, 'error', 'Write the reason for rejecting');
  end if;

  insert into quality_inspections (order_id, decision, checks, cut_total, stitched_total, inspected_qty, defective_qty,
                                   photos, notes, inspected_by, inspected_by_name)
  values (p_order_id, p_decision, v_checks, v_cut, v_stitched, p_inspected, p_defective,
          coalesce(p_photos,'{}'), nullif(p_notes,''), auth.uid(), v_name);

  update orders set quality_status = p_decision,
                    quality_approved_at = case when p_decision = 'Approved' then now() else null end,
                    quality_approved_by = case when p_decision = 'Approved' then v_name else null end
  where id = p_order_id;

  return json_build_object('ok', true);
end;
$$;
grant execute on function submit_quality_inspection(uuid, text, jsonb, numeric, numeric, text, text[], text) to authenticated;

create or replace function submit_gate_check(
  p_order uuid, p_gate text, p_item text, p_size text, p_decision text,
  p_checks jsonb, p_measurements jsonb, p_aql jsonb, p_comments text, p_photos text[]
) returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','quality_manager','qc','pm') then return json_build_object('ok', false, 'error', 'Only the quality team or Production Manager can record this inspection'); end if;
  if p_gate not in ('G1','G2') or p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid request'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_comments), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if p_gate = 'G1' then
    if f.first_piece_status <> 'Pending' then return json_build_object('ok', false, 'error', 'No first-piece check is pending for this order'); end if;
  else
    if f.gate2_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Gate 2 is not open: the Production Manager must approve the team lead''s completed quantity first'); end if;
  end if;
  insert into quality_gate_checks (order_id, gate, item_description, size, decision, checks, measurements, aql, comments, photos, inspected_by, inspected_by_name)
  values (p_order, p_gate, p_item, p_size, p_decision, coalesce(p_checks,'[]'), coalesce(p_measurements,'[]'), coalesce(p_aql,'{}'), p_comments, coalesce(p_photos,'{}'), auth.uid(), v_name);
  if p_gate = 'G1' then
    update order_flow set first_piece_status = p_decision, first_piece_by = v_name, first_piece_at = now(), updated_at = now() where order_id = p_order;
  else
    update order_flow set gate2_status = p_decision, gate2_by = v_name, gate2_at = now(), updated_at = now(),
      pm_review_status = case when p_decision = 'Rejected' then 'Not submitted' else pm_review_status end
     where order_id = p_order;
  end if;
  return json_build_object('ok', true);
end $$;
