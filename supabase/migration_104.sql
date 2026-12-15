-- migration_104.sql — v149: T&P Women's catalogue shares the T&P Kids tables (dresses, photos, sizes, counts, barcodes, Retail scanning, stock log).
-- Each dress now belongs to a section: 'kids' (all existing rows) or 'women'. Women's barcodes start with WD (e.g. WD003-2); kids stay KD.
-- Run after migration_103.sql. Safe to run twice.
alter table kids_dresses add column if not exists section text not null default 'kids';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'kids_dresses_section_chk') then
    alter table kids_dresses add constraint kids_dresses_section_chk check (section in ('kids', 'women'));
  end if;
end $$;
create index if not exists kids_dresses_section_idx on kids_dresses (section);

create or replace function trg_kids_size_barcode() returns trigger
language plpgsql security definer set search_path = public as $$
declare dn int; sec text;
begin
  if new.size_no is null then new.size_no := coalesce((select max(size_no) from kids_dress_sizes where dress_id = new.dress_id), 0) + 1; end if;
  if new.barcode is null or btrim(new.barcode) = '' then
    select dress_no, section into dn, sec from kids_dresses where id = new.dress_id;
    new.barcode := case when sec = 'women' then 'WD' else 'KD' end || lpad(dn::text, 3, '0') || '-' || new.size_no;
  end if;
  new.barcode := upper(btrim(new.barcode));
  return new;
end $$;
