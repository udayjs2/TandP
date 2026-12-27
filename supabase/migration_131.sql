-- migration_131.sql — v206: rate card products can carry a size range (e.g. 22,23,24,25) and the garment they are for. Run after migration_130.sql. Safe to run twice.
alter table rate_card_items add column if not exists sizes text;      -- normalised list, e.g. '22,23,24,25' (blank = all sizes)
alter table rate_card_items add column if not exists garment text;    -- tshirt | shirt | pant | short | skirt | '' (used to count sizes from the measurements)
notify pgrst, 'reload schema';
