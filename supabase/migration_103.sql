-- migration_103.sql — v148: orders are no longer auto-logged as dispatched when marked Shipped.
-- Instead the app reminds the user to log the dispatch in Orders → Deliveries (customer tracking counts only logged deliveries).
-- The one-time fix in migration_102 for orders that were already Shipped/Completed with no entries is left as it is.
-- Run after migration_102.sql. Safe to run twice.
drop trigger if exists orders_ship_log on orders;
drop function if exists trg_orders_ship_log();
