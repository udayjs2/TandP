-- migration_101.sql — v146: load the updated T&P Kids stock sheet (57-slide deck of 2026-12-13) + dress categories.
-- Run after migration_100.sql. The stock-sheet part runs ONCE (a marker row stops a second run from resetting counts after sales).

alter table kids_dresses add column if not exists category text;     -- e.g. Party wear, Traditional

create table if not exists kids_data_loads (key text primary key, loaded_at timestamptz not null default now());
alter table kids_data_loads enable row level security;

do $$ begin
  if not exists (select 1 from pg_type where typname = 'kids_seed_size') then create type kids_seed_size as (size text, qty int); end if;
end $$;

-- p_match = true: the sheet slide is one of the original 20 dresses (found by its cover photo); otherwise match by name, else add it
create or replace function kids_sheet_apply(p_match boolean, p_name text, p_cover text, p_cat text, p_notes text, p_sizes kids_seed_size[]) returns void
language plpgsql security definer set search_path = public as $$
declare did uuid; s kids_seed_size; i int;
begin
  if p_match then
    select d.id into did from kids_dresses d join kids_dress_images im on im.dress_id = d.id where im.url = p_cover order by d.dress_no limit 1;
  else
    select id into did from kids_dresses where regexp_replace(lower(name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(p_name), '[^a-z0-9]', '', 'g') order by dress_no limit 1;
  end if;
  if did is null then
    if p_match then return; end if;                     -- an original dress that was deleted stays deleted
    insert into kids_dresses (name, category, description, sort_order) values (p_name, p_cat, nullif(p_notes, ''), (select coalesce(max(sort_order), 0) + 1 from kids_dresses)) returning id into did;
    if p_cover is not null then insert into kids_dress_images (dress_id, url) values (did, p_cover); end if;
  else
    update kids_dresses set category = coalesce(category, p_cat), description = case when coalesce(description, '') = '' then nullif(p_notes, '') else description end where id = did;
  end if;
  i := 0;
  foreach s in array p_sizes loop
    i := i + 1;
    if exists (select 1 from kids_dress_sizes where dress_id = did and size = s.size) then
      update kids_dress_sizes set qty = s.qty where dress_id = did and size = s.size;
    else
      insert into kids_dress_sizes (dress_id, size, qty, sort_order) values (did, s.size, s.qty, i);
    end if;
  end loop;
end $$;

do $$ begin
  if not exists (select 1 from kids_data_loads where key = 'stock_sheet_2026_12_13') then
    perform kids_sheet_apply(true, null, '/kids/dress-01.jpg', null, '', array[('1-2Y',1),('2-3Y',3),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',1),('7-8Y',1),('8-9Y',2)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-02.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',6),('5-6Y',5),('6-7Y',4),('7-8Y',3),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-03.jpg', null, 'Stock sheet notes: 3-4Y: 5 + 1 pant; 4-5Y: 4 + 1 top; 6-7Y: 9 + 1 top; 8-9Y: 2 + 1 pant', array[('1-2Y',0),('2-3Y',5),('3-4Y',5),('4-5Y',4),('5-6Y',5),('6-7Y',9),('7-8Y',6),('8-9Y',2)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-04.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-05.jpg', null, '', array[('1-2Y',7),('2-3Y',6),('3-4Y',7),('4-5Y',7),('5-6Y',4),('6-7Y',6),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-06.jpg', null, '', array[('1-2Y',0),('2-3Y',2),('3-4Y',2),('4-5Y',3),('5-6Y',4),('6-7Y',2),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-07.jpg', null, '', array[('1-2Y',0),('2-3Y',1),('3-4Y',4),('4-5Y',3),('5-6Y',3),('6-7Y',3),('7-8Y',1),('8-9Y',3)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-08.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-09.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',2),('5-6Y',0),('6-7Y',1),('7-8Y',3),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-10.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',2),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-11.jpg', null, '', array[('1-2Y',0),('2-3Y',3),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-12.jpg', null, '', array[('1-2Y',3),('2-3Y',4),('3-4Y',0),('4-5Y',5),('5-6Y',5),('6-7Y',5),('7-8Y',5),('8-9Y',5)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-13.jpg', null, '', array[('1-2Y',7),('2-3Y',10),('3-4Y',8),('4-5Y',10),('5-6Y',9),('6-7Y',10),('7-8Y',5),('8-9Y',9)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-14.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',2),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-15.jpg', null, 'Stock sheet notes: 3-4Y: 7 + top 1; 5-6Y: 7 + Top -1; 6-7Y: 7 + Top -1', array[('1-2Y',0),('2-3Y',10),('3-4Y',7),('4-5Y',4),('5-6Y',7),('6-7Y',7),('7-8Y',7),('8-9Y',4)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-16.jpg', null, '', array[('1-2Y',0),('2-3Y',2),('3-4Y',0),('4-5Y',0),('5-6Y',1),('6-7Y',4),('7-8Y',2),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-17.jpg', null, 'Stock sheet notes: 2-3Y: 1 + 2 tops; 3-4Y: 1 + Nicker; 4-5Y: 1 + 3 tops; 7-8Y: 2 + 1 Top', array[('1-2Y',3),('2-3Y',1),('3-4Y',1),('4-5Y',1),('5-6Y',3),('6-7Y',1),('7-8Y',2),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-18.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-19.jpg', null, '', array[('1-2Y',0),('2-3Y',3),('3-4Y',6),('4-5Y',4),('5-6Y',4),('6-7Y',5),('7-8Y',6),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(true, null, '/kids/dress-20.jpg', null, '', array[('1-2Y',2),('2-3Y',2),('3-4Y',1),('4-5Y',0),('5-6Y',2),('6-7Y',2),('7-8Y',1),('8-9Y',2)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Navy Print Sleeveless Dress', '/kids/dress-21.jpg', null, '', array[('1-2Y',4),('2-3Y',2),('3-4Y',3),('4-5Y',4),('5-6Y',2),('6-7Y',2),('7-8Y',3),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Pink Tulle Ruffle Frock', '/kids/dress-22.jpg', null, '', array[('1-2Y',0),('2-3Y',2),('3-4Y',2),('4-5Y',1),('5-6Y',3),('6-7Y',2),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Elastic Blue Top', '/kids/dress-23.jpg', null, '', array[('1-2Y',1),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',4),('6-7Y',6),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Cheetah Print Pant', null, null, '', array[('1-2Y',5),('2-3Y',4),('3-4Y',5),('4-5Y',6),('5-6Y',0),('6-7Y',2),('7-8Y',7),('8-9Y',2)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Cheetah Print Pant with Black Top', null, null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',1),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Black Top', null, null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',1),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Floral Flared Dress with Cream Top', '/kids/dress-24.jpg', null, '', array[('1-2Y',5),('2-3Y',4),('3-4Y',7),('4-5Y',7),('5-6Y',4),('6-7Y',2),('7-8Y',5),('8-9Y',8)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Green Shirt', null, null, 'Stock sheet notes: 3-4Y: 4 + frock 1', array[('1-2Y',0),('2-3Y',0),('3-4Y',4),('4-5Y',4),('5-6Y',5),('6-7Y',4),('7-8Y',2),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'White Skirt', '/kids/dress-23.jpg', null, 'Stock sheet notes: 7-8Y: 4 + 2 Skirts', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',4),('8-9Y',4)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Blue Short/Skirt', null, null, '', array[('1-2Y',4),('2-3Y',0),('3-4Y',0),('4-5Y',2),('5-6Y',1),('6-7Y',1),('7-8Y',0),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Blue Skirt', null, null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',0),('5-6Y',1),('6-7Y',1),('7-8Y',2),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Black Print Top & Pant Set', '/kids/dress-25.jpg', null, '', array[('1-2Y',3),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',1),('6-7Y',1),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Multi Colour Co-ord Set', null, null, 'Stock sheet notes: 5-6Y: 1 + top', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',2),('5-6Y',1),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Pink Skirt', null, null, 'Stock sheet notes: 7-8Y: 1 + Short 1', array[('1-2Y',0),('2-3Y',1),('3-4Y',1),('4-5Y',1),('5-6Y',1),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'White & Black Check Shorts', null, null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',2),('5-6Y',2),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Denim', null, null, 'Stock sheet notes: 6-7Y: 1 + Short', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',1),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Muslin Double Layer', null, null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Yellow Pinafore Dress', '/kids/dress-26.jpg', null, '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',1),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Orange Print Top & Cream Skirt Set', '/kids/dress-27.jpg', null, '', array[('1-2Y',0),('2-3Y',2),('3-4Y',0),('4-5Y',2),('5-6Y',3),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Three Tier Dress', null, null, '', array[('1-2Y',0),('2-3Y',1),('3-4Y',1),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Navy Blue Party Dress with Red Bow', '/kids/dress-28.jpg', 'Party wear', '', array[('1-2Y',1),('2-3Y',1),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Pink Tulle Party Gown with Purple Top', '/kids/dress-29.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Black & White Tulle Party Dress', '/kids/dress-30.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',1),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Wine Butterfly Sleeve Dress', null, 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'White Floral Puff-Sleeve Tulle Dress', '/kids/dress-31.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',1),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Sage Green Tulle Party Dress', '/kids/dress-32.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',1)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Blue Tulle Flutter Party Gown', '/kids/dress-33.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',1),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Blue Dress', null, 'Party wear', '', array[('1-2Y',2),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Cream Tulle Gown', '/kids/dress-34.jpg', 'Party wear', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',1),('5-6Y',1),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Magenta Lehenga Set', '/kids/dress-35.jpg', 'Traditional', 'Stock sheet notes: 3-4Y: 1 + Skirt', array[('1-2Y',0),('2-3Y',1),('3-4Y',1),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Sky Blue Skirt', null, 'Traditional', 'Stock sheet notes: 4-5Y: 1 + Skirt; 5-6Y: 1 + Skirt; 7-8Y: 1 + Skirt', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',1),('5-6Y',1),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Pink Embroidered Lehenga', '/kids/dress-36.jpg', 'Traditional', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',2),('5-6Y',0),('6-7Y',1),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Orange Lehenga Set', '/kids/dress-37.jpg', 'Traditional', '', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',2),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_sheet_apply(false, 'Blue Lehenga with Cream Top', '/kids/dress-38.jpg', 'Traditional', '', array[('1-2Y',0),('2-3Y',1),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    insert into kids_data_loads (key) values ('stock_sheet_2026_12_13');
  end if;
end $$;
drop function if exists kids_sheet_apply(boolean, text, text, text, text, kids_seed_size[]);
