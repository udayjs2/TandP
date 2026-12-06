-- migration_81.sql — v116: "No, keep separate" on the cutting merge prompt, and the monthly expense review. Run after migration_80.sql. Safe to run twice.
alter table cutting_entries add column if not exists keep_separate boolean not null default false;
