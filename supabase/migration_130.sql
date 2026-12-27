-- migration_130.sql — v205: rate card products keep the list price and the discount % (rate = the final price). Run after migration_129.sql. Safe to run twice.
alter table rate_card_items add column if not exists list_rate numeric check (list_rate is null or list_rate >= 0);
alter table rate_card_items add column if not exists discount_pct numeric check (discount_pct is null or (discount_pct >= 0 and discount_pct <= 100));
notify pgrst, 'reload schema';
