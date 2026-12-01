-- migration_77.sql — v103: Collar & Cuffs stock module (collars and cuffs kept separately), assigned to orders. Run after migration_76.sql.
create table if not exists collar_cuff_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('collar','cuff')),
  size int not null check (size between 12 and 20),
  color text not null,
  tipping_type text not null default 'none' check (tipping_type in ('none','single','double')),
  tipping_color text,
  tipping_color2 text,
  quantity int not null default 0 check (quantity >= 0),
  rate numeric,
  supplier text,
  notes text,
  created_by text,
  created_at timestamptz default now()
);
create table if not exists collar_cuff_allocations (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references collar_cuff_items(id) on delete cascade,
  order_id uuid not null references orders(id) on delete cascade,
  quantity int not null check (quantity > 0),
  status text not null default 'Assigned' check (status in ('Assigned','Released')),
  note text,
  created_by text,
  created_at timestamptz default now(),
  released_at timestamptz
);
create index if not exists cc_alloc_order on collar_cuff_allocations(order_id);
create index if not exists cc_alloc_item on collar_cuff_allocations(item_id);
alter table collar_cuff_items enable row level security;
alter table collar_cuff_allocations enable row level security;
drop policy if exists "cci_select" on collar_cuff_items;
create policy "cci_select" on collar_cuff_items for select using (auth.role() = 'authenticated');
drop policy if exists "cca_select" on collar_cuff_allocations;
create policy "cca_select" on collar_cuff_allocations for select using (auth.role() = 'authenticated');
-- all writes go through the functions below

create or replace function cc_role_ok() returns text language plpgsql security definer set search_path = public as $$
declare v_role text; begin
  select role into v_role from profiles where id = auth.uid();
  return case when v_role in ('admin','hr','gm','pm','cutting_master') then coalesce((select name from profiles where id = auth.uid()), v_role) else null end;
end $$;

-- add a new collar/cuff line, or add stock to the identical existing line
create or replace function collar_cuff_save(p_kind text, p_size int, p_color text, p_tipping_type text, p_tip1 text, p_tip2 text, p_qty int, p_rate numeric, p_supplier text, p_notes text)
returns json language plpgsql security definer set search_path = public as $$
declare v_who text := cc_role_ok(); v_id uuid; v_t text := coalesce(nullif(p_tipping_type,''),'none');
begin
  if v_who is null then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  if p_kind not in ('collar','cuff') then return json_build_object('ok', false, 'error', 'Choose collar or cuff'); end if;
  if p_size is null or p_size < 12 or p_size > 20 then return json_build_object('ok', false, 'error', 'Size must be 12 to 20'); end if;
  if coalesce(trim(p_color),'') = '' then return json_build_object('ok', false, 'error', 'Enter the colour'); end if;
  if coalesce(p_qty,0) < 0 then return json_build_object('ok', false, 'error', 'Quantity cannot be negative'); end if;
  select id into v_id from collar_cuff_items where kind = p_kind and size = p_size and lower(color) = lower(trim(p_color)) and tipping_type = v_t
     and coalesce(lower(tipping_color),'') = coalesce(lower(trim(p_tip1)),'') and coalesce(lower(tipping_color2),'') = coalesce(lower(trim(p_tip2)),'') limit 1;
  if v_id is not null then
    update collar_cuff_items set quantity = quantity + coalesce(p_qty,0), rate = coalesce(p_rate, rate), supplier = coalesce(nullif(p_supplier,''), supplier), notes = coalesce(nullif(p_notes,''), notes) where id = v_id;
    return json_build_object('ok', true, 'id', v_id, 'merged', true);
  end if;
  insert into collar_cuff_items(kind,size,color,tipping_type,tipping_color,tipping_color2,quantity,rate,supplier,notes,created_by)
    values (p_kind,p_size,trim(p_color),v_t,nullif(trim(coalesce(p_tip1,'')),''),nullif(trim(coalesce(p_tip2,'')),''),coalesce(p_qty,0),p_rate,nullif(p_supplier,''),nullif(p_notes,''),v_who) returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end $$;
grant execute on function collar_cuff_save(text,int,text,text,text,text,int,numeric,text,text) to authenticated;

create or replace function collar_cuff_adjust(p_id uuid, p_delta int) returns json
language plpgsql security definer set search_path = public as $$
declare v_who text := cc_role_ok(); q int;
begin
  if v_who is null then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  update collar_cuff_items set quantity = quantity + p_delta where id = p_id and quantity + p_delta >= 0 returning quantity into q;
  if not found then return json_build_object('ok', false, 'error', 'Stock cannot go below zero'); end if;
  return json_build_object('ok', true, 'quantity', q);
end $$;
grant execute on function collar_cuff_adjust(uuid,int) to authenticated;

create or replace function collar_cuff_delete(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text;
begin
  select role into v_role from profiles where id = auth.uid();
  if v_role not in ('admin','hr') then return json_build_object('ok', false, 'error', 'Only admin / HR can delete'); end if;
  delete from collar_cuff_items where id = p_id; return json_build_object('ok', true);
end $$;
grant execute on function collar_cuff_delete(uuid) to authenticated;

create or replace function collar_cuff_assign(p_item uuid, p_order uuid, p_qty int, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare v_who text := cc_role_ok(); q int;
begin
  if v_who is null then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  if coalesce(p_qty,0) <= 0 then return json_build_object('ok', false, 'error', 'Enter the quantity'); end if;
  if not exists (select 1 from orders where id = p_order) then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  update collar_cuff_items set quantity = quantity - p_qty where id = p_item and quantity >= p_qty returning quantity into q;
  if not found then return json_build_object('ok', false, 'error', 'Not enough in stock'); end if;
  insert into collar_cuff_allocations(item_id, order_id, quantity, note, created_by) values (p_item, p_order, p_qty, nullif(p_note,''), v_who);
  return json_build_object('ok', true, 'left', q);
end $$;
grant execute on function collar_cuff_assign(uuid,uuid,int,text) to authenticated;

create or replace function collar_cuff_release(p_alloc uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_who text := cc_role_ok(); a collar_cuff_allocations%rowtype;
begin
  if v_who is null then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select * into a from collar_cuff_allocations where id = p_alloc and status = 'Assigned' for update;
  if not found then return json_build_object('ok', false, 'error', 'Already released'); end if;
  update collar_cuff_allocations set status = 'Released', released_at = now() where id = a.id;
  update collar_cuff_items set quantity = quantity + a.quantity where id = a.item_id;
  return json_build_object('ok', true);
end $$;
grant execute on function collar_cuff_release(uuid) to authenticated;
