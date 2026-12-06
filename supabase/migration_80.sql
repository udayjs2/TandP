-- migration_80.sql — v114: quotations generated from a lead, before an order exists. Run after migration_79.sql. Safe to run twice.
create sequence if not exists quote_seq;
create table if not exists lead_quotations (
  id uuid primary key default gen_random_uuid(),
  quote_number text unique default ('QT-' || lpad(nextval('quote_seq')::text, 4, '0')),
  lead_id uuid not null references sales_leads(id) on delete cascade,
  quote_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  valid_until date,
  customer_name text,
  customer_address text,
  customer_gstin text,                 -- optional: most customers have none
  items jsonb not null default '[]',   -- [{description, quantity, price, gst_rate}]
  gst_type text not null default '',   -- '' = no GST, 'intra' = CGST+SGST, 'inter' = IGST
  total numeric not null default 0,
  terms text,
  notes text,
  status text not null default 'Draft' check (status in ('Draft','Sent','Accepted','Rejected')),
  created_by text,
  created_at timestamptz default now()
);
create index if not exists lead_quotations_lead_idx on lead_quotations (lead_id, created_at desc);
alter table lead_quotations enable row level security;
drop policy if exists lead_quotations_select on lead_quotations;
drop policy if exists lead_quotations_write on lead_quotations;
create policy lead_quotations_select on lead_quotations for select
  using (exists (select 1 from sales_leads l where l.id = lead_id));
create policy lead_quotations_write on lead_quotations for all
  using (exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())))
  with check (exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
