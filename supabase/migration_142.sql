-- migration_142.sql — v222: GST module (returns preparation, ITC, GSTR-2B reconciliation, filing tracker, notices).
-- Run after migration_141.sql. Safe to run twice. Admin and Finance only.
create or replace function gst_user() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','finance'), false)
$$;
revoke execute on function gst_user() from public, anon;
grant execute on function gst_user() to authenticated;

-- one row of business GST details
create table if not exists gst_settings (
  id int primary key default 1 check (id = 1),
  gstin text,
  legal_name text default 'T&P Textiles',
  state_code text not null default '37',
  scheme text not null default 'regular' check (scheme in ('regular','composition')),
  filing_freq text not null default 'monthly' check (filing_freq in ('monthly','quarterly')),
  composition_rate numeric not null default 1,
  ledger_from text,                              -- first month/quarter tracked in the ITC ledger (e.g. 2027-01)
  opening_igst numeric not null default 0,       -- ITC balance brought forward at the start of ledger_from
  opening_cgst numeric not null default 0,
  opening_sgst numeric not null default 0,
  updated_at timestamptz default now()
);
insert into gst_settings (id) values (1) on conflict (id) do nothing;

-- purchase bills that carry input tax credit
create table if not exists gst_purchase_bills (
  id uuid primary key default gen_random_uuid(),
  bill_date date not null,
  supplier_name text,
  supplier_gstin text,
  invoice_no text,
  taxable numeric not null default 0,
  igst numeric not null default 0,
  cgst numeric not null default 0,
  sgst numeric not null default 0,
  cess numeric not null default 0,
  itc_eligible boolean not null default true,
  purchase_request_id uuid unique references purchase_requests(id) on delete set null,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists gst_purchase_bills_date on gst_purchase_bills(bill_date);

-- rows uploaded from the GSTR-2B the portal generates
create table if not exists gst_2b_entries (
  id uuid primary key default gen_random_uuid(),
  period text not null,                          -- same key as the return period, e.g. 2026-12 or 2026-Q3
  supplier_gstin text,
  supplier_name text,
  invoice_no text,
  invoice_date date,
  taxable numeric not null default 0,
  igst numeric not null default 0,
  cgst numeric not null default 0,
  sgst numeric not null default 0,
  cess numeric not null default 0,
  itc_available text not null default 'Yes',
  ims_action text not null default 'Pending' check (ims_action in ('Pending','Accept','Reject')),
  created_at timestamptz not null default now()
);
create index if not exists gst_2b_entries_period on gst_2b_entries(period);

-- filing tracker (one row per return per period)
create table if not exists gst_filings (
  id uuid primary key default gen_random_uuid(),
  return_type text not null,                     -- GSTR-1, GSTR-3B, CMP-08, GSTR-4, GSTR-9, IFF, GSTR-1A ...
  period text not null,                          -- 2026-12, 2026-Q3 or FY2026
  due_date date,
  status text not null default 'Pending' check (status in ('Pending','Filed')),
  filed_on date,
  arn text,
  tax_paid numeric not null default 0,
  late_fee numeric not null default 0,
  interest numeric not null default 0,
  notes text,
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (return_type, period)
);

create table if not exists gst_notices (
  id uuid primary key default gen_random_uuid(),
  notice_no text,
  notice_type text not null default 'Other',     -- ASMT-10, DRC-01, DRC-01A, REG-03, GSTR-3A, Other ...
  din text,
  issue_date date,
  reply_due date,
  period text,
  amount_demanded numeric not null default 0,
  status text not null default 'Open' check (status in ('Open','Replied','Closed')),
  replied_on date,
  reply_notes text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['gst_settings','gst_purchase_bills','gst_2b_entries','gst_filings','gst_notices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_gst', t);
    execute format('create policy %I on %I for all to authenticated using (gst_user()) with check (gst_user())', t || '_gst', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- retail sales for the return period (Finance cannot read the retail tables directly)
create or replace function gst_retail_sales(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not gst_user() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'number', i.number, 'date', i.invoice_date, 'customer_name', i.customer_name, 'status', i.status,
      'total', i.total, 'gst', i.gst_amount,
      'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'qty', l.qty, 'unit_price', l.unit_price, 'gst_rate', l.gst_rate, 'line_total', l.line_total, 'hsn', p.hsn_code))
                          from retail_invoice_lines l left join own_products p on p.id = l.product_id where l.invoice_id = i.id), '[]'::jsonb)
    ) order by i.invoice_date, i.number)
    from retail_invoices i where i.invoice_date between p_from and p_to
  ), '[]'::jsonb);
end $$;
revoke execute on function gst_retail_sales(date, date) from public, anon;
grant execute on function gst_retail_sales(date, date) to authenticated;

-- approved purchase requests that carry GST (starting point for the ITC bills list)
create or replace function gst_purchase_candidates(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not gst_user() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'date', coalesce(r.admin_approved_at, r.created_at)::date, 'vendor', r.vendor, 'vendor_gstin', r.vendor_gstin,
             'item', r.item, 'amount', r.amount, 'gst_percent', r.gst_percent, 'gst_amount', r.gst_amount)
           order by coalesce(r.admin_approved_at, r.created_at))
    from purchase_requests r
    where r.status = 'Approved' and coalesce(r.gst_amount, 0) > 0
      and coalesce(r.admin_approved_at, r.created_at)::date between p_from and p_to
      and not exists (select 1 from gst_purchase_bills b where b.purchase_request_id = r.id)
  ), '[]'::jsonb);
end $$;
revoke execute on function gst_purchase_candidates(date, date) from public, anon;
grant execute on function gst_purchase_candidates(date, date) to authenticated;

-- start with the GSTIN already saved in Retail settings
update gst_settings set gstin = (select nullif(btrim(gst_number), '') from retail_settings where id = 1) where id = 1 and gstin is null;
