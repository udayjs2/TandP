-- migration_73: customers can request additional quantity through the tracking link; GM / PM / Admin approve; approved quantity goes into the order items
create table if not exists order_extra_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_description text not null,
  is_new_item boolean not null default false,
  quantity numeric not null check (quantity > 0),
  size_note text,
  note text,
  requested_by_name text,
  requested_by_phone text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  decided_by text, decided_at timestamptz, decision_note text,
  created_at timestamptz default now()
);
create index if not exists order_extra_requests_order on order_extra_requests(order_id);
alter table order_extra_requests enable row level security;
drop policy if exists "oer_select" on order_extra_requests;
create policy "oer_select" on order_extra_requests for select using (auth.role() = 'authenticated');
-- no insert / update policy: customers go through the public RPC, staff through decide_extra_request

create or replace function public_request_extra(p_order_number text, p_tracking_code text, p_item text, p_qty numeric, p_new_item boolean,
  p_size_note text, p_note text, p_name text, p_phone text) returns json
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_item text; v_match boolean;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Completed','Rejected by Customer') then return json_build_object('ok', false, 'error', 'This order is closed. Please place a new order with T&P Textiles.'); end if;
  if coalesce(p_qty, 0) <= 0 or p_qty > 100000 then return json_build_object('ok', false, 'error', 'Enter the extra quantity you need'); end if;
  v_item := trim(coalesce(p_item, ''));
  if v_item = '' then return json_build_object('ok', false, 'error', 'Choose or type the item'); end if;
  if coalesce(trim(p_name), '') = '' then return json_build_object('ok', false, 'error', 'Please enter your name'); end if;
  select exists (select 1 from jsonb_array_elements(o.items) i where lower(trim(i->>'description')) = lower(v_item)) into v_match;
  if (select count(*) from order_extra_requests where order_id = o.id and status = 'Pending') >= 5 then
    return json_build_object('ok', false, 'error', 'You already have several requests waiting. Please wait for T&P to respond.');
  end if;
  insert into order_extra_requests (order_id, item_description, is_new_item, quantity, size_note, note, requested_by_name, requested_by_phone)
  values (o.id, v_item, not v_match, p_qty, left(p_size_note, 500), left(p_note, 1000), left(trim(p_name), 120), left(p_phone, 30));
  return json_build_object('ok', true);
end $$;
grant execute on function public_request_extra(text,text,text,numeric,boolean,text,text,text,text) to anon, authenticated;

create or replace function public_extra_requests(p_order_number text, p_tracking_code text) returns json
language sql security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('item', r.item_description, 'quantity', r.quantity, 'status', r.status, 'created_at', r.created_at, 'decision_note', r.decision_note) order by r.created_at desc), '[]'::json)
  from order_extra_requests r join orders o on o.id = r.order_id
  where o.order_number = p_order_number and o.tracking_code = p_tracking_code
$$;
grant execute on function public_extra_requests(text,text) to anon, authenticated;

create or replace function decide_extra_request(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; r order_extra_requests%rowtype; o orders%rowtype; v_items jsonb := '[]'::jsonb; it jsonb; v_done boolean := false;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','gm','pm') then return json_build_object('ok', false, 'error', 'Only the GM, Production Manager or admin can decide this'); end if;
  select * into r from order_extra_requests where id = p_id for update;
  if not found or r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'This request was already decided'); end if;
  if not p_approve then
    update order_extra_requests set status = 'Rejected', decided_by = v_name, decided_at = now(), decision_note = p_note where id = p_id;
    return json_build_object('ok', true);
  end if;
  select * into o from orders where id = r.order_id for update;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    if not v_done and lower(trim(it->>'description')) = lower(trim(r.item_description)) then
      it := jsonb_set(it, '{quantity}', to_jsonb(coalesce((it->>'quantity')::numeric, 0) + r.quantity));
      it := jsonb_set(it, '{extra_qty}', to_jsonb(coalesce((it->>'extra_qty')::numeric, 0) + r.quantity));
      if coalesce(r.size_note, '') <> '' then it := jsonb_set(it, '{extra_note}', to_jsonb(trim(coalesce(it->>'extra_note', '') || ' ' || r.size_note))); end if;
      v_done := true;
    end if;
    v_items := v_items || jsonb_build_array(it);
  end loop;
  if not v_done then
    v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('description', r.item_description, 'quantity', r.quantity,
      'added_by', coalesce(r.requested_by_name, 'Customer'), 'added_by_role', 'customer', 'added_at', now(), 'size_note', r.size_note)));
  end if;
  update orders set items = v_items where id = r.order_id;
  update order_extra_requests set status = 'Approved', decided_by = v_name, decided_at = now(), decision_note = p_note where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function decide_extra_request(uuid, boolean, text) to authenticated;
