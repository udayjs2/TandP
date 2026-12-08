-- migration_88.sql — v128: employment type on employees (Full time / Part time / Contractor). Safe to run twice.
alter table employees add column if not exists employment_type text not null default 'Full time';
alter table employees drop constraint if exists employees_employment_type_check;
alter table employees add constraint employees_employment_type_check check (employment_type in ('Full time','Part time','Contractor'));
