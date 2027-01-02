-- T&P Textiles — Workshop Management
-- Run this entire file once in Supabase Dashboard -> SQL Editor -> New query -> Run

-- 1. Employees (created first since profiles links to it)
create table if not exists employees (
  id uuid primary key default gen_random_uuid(),
  employee_number text,
  name text not null,
  role text not null default 'Production',
  department text,
  phone text,
  join_date date,
  base_salary numeric default 0,
  reporting_manager_id uuid references employees(id) on delete set null,
  created_at timestamptz default now()
);

-- 2. Profiles (one row per login, links to Supabase Auth users)
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  role text not null default 'user' check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales')),
  employee_id uuid references employees(id) on delete set null,
  email text,
  created_at timestamptz default now()
);

-- 2b. Pending role invitations — lets an admin pre-assign a role (Admin/HR/
-- Staff) to an email address before that person even signs up.
create table if not exists role_invitations (
  email text primary key,
  intended_role text not null check (intended_role in ('admin','hr','user')),
  name_hint text,
  invited_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);

-- Automatically create a profile row whenever someone signs up. Checks for
-- a matching invitation first — if the admin pre-assigned a role to this
-- email, use that; otherwise default to 'user' (Staff) as before.
create or replace function handle_new_user()
returns trigger as $$
declare
  matched_role text;
begin
  -- Exception-safe: a failure looking up an invitation should never block
  -- the signup itself — just fall back to the default 'user' role.
  begin
    select intended_role into matched_role
    from role_invitations
    where lower(email) = lower(new.email)
    limit 1;
  exception when others then
    matched_role := null;
  end;

  insert into public.profiles (id, name, role, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', new.email), coalesce(matched_role, 'user'), new.email);

  begin
    delete from role_invitations where lower(email) = lower(new.email);
  exception when others then
    null;
  end;

  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure handle_new_user();

-- HR has the SAME access as Admin everywhere — rather than rewrite every
-- RLS policy in this schema individually (there are dozens), this is the
-- one function almost all of them call, so it's the single place that
-- needs to say so.
create or replace function is_admin()
returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role in ('admin','hr')
  );
$$ language sql security definer stable;

-- Kept as an alias for backward compatibility with earlier policies that
-- reference it by name — identical to is_admin() now that HR has full access.
create or replace function is_admin_or_hr()
returns boolean as $$
  select is_admin();
$$ language sql security definer stable;

-- Is the current user GM, PM, or admin/hr? Used for Cutting approvals and
-- the limited (password-reset-only) User Management view.
create or replace function is_gm_pm_or_admin()
returns boolean as $$
  select is_admin() or exists (
    select 1 from profiles where id = auth.uid() and role in ('gm','pm')
  );
$$ language sql security definer stable;

-- Is the current user the Cutting Master, or admin/hr?
create or replace function is_cutting_or_admin()
returns boolean as $$
  select is_admin() or exists (
    select 1 from profiles where id = auth.uid() and role = 'cutting_master'
  );
$$ language sql security definer stable;

-- Is the current user an admin, OR a staff member linked to an employee
-- whose role is "Sales"? Lets sales staff manage their own customer list
-- (Sales Team -> Customers) without needing full admin rights.
create or replace function is_sales_or_admin()
returns boolean as $$
  select is_admin() or exists (
    select 1 from profiles p
    join employees e on e.id = p.employee_id
    where p.id = auth.uid() and e.role = 'Sales'
  );
$$ language sql security definer stable;

-- Prevent a non-admin from changing their own role or employee_id, even though
-- they're otherwise allowed to update their own profile row (e.g. to change their name).
create or replace function protect_profile_privileged_fields()
returns trigger as $$
begin
  if not is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Only an admin can change account roles';
    end if;
    if new.employee_id is distinct from old.employee_id then
      raise exception 'Only an admin can link an account to an employee record';
    end if;
  end if;
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists protect_profile_fields on profiles;
create trigger protect_profile_fields
  before update on profiles
  for each row execute procedure protect_profile_privileged_fields();

-- 3. Orders (line items stored as jsonb: [{description, quantity}])
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  order_number text,
  customer_name text not null,
  items jsonb default '[]',
  daily_target numeric default 0,
  planned_resources numeric default 0,
  order_date date,
  planned_start_date date,
  planned_end_date date,
  due_date date,
  status text default 'Not Started',
  tracking_code text default substr(md5(random()::text || clock_timestamp()::text), 1, 6),
  created_at timestamptz default now()
);

-- 3b. Hourly production progress log (one row per order + date + hour slot + item)
create table if not exists order_progress (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  date date not null,
  hour_slot text not null,
  item_description text not null,
  quantity numeric not null default 0,
  updated_by text,
  created_at timestamptz default now(),
  unique (order_id, date, hour_slot, item_description)
);

-- 3c. Delivery log (partial deliveries — e.g. shipping some items now, rest later)
create table if not exists order_deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  date date not null,
  item_description text not null,
  quantity numeric not null default 0,
  delivered_to text,
  notes text,
  updated_by text,
  created_at timestamptz default now()
);

-- 4. Invoices (line items stored as jsonb: [{description, quantity, price}])
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text,
  customer_name text not null,
  linked_order_id uuid references orders(id) on delete set null,
  issue_date date,
  due_date date,
  status text default 'Unpaid',
  items jsonb default '[]',
  amount numeric default 0,
  advance_received numeric default 0,
  created_at timestamptz default now()
);

-- 5. Attendance (one row per employee per day)
create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  date date not null,
  status text not null,
  check_in time,
  check_out time,
  check_in_lat numeric,
  check_in_lng numeric,
  check_in_distance_m numeric,
  check_in_location text,
  check_out_lat numeric,
  check_out_lng numeric,
  check_out_distance_m numeric,
  check_out_location text,
  self_marked boolean default false,
  unique (employee_id, date)
);

-- 6. Payroll (one row per employee per month)
create table if not exists payroll (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  month text not null, -- format YYYY-MM
  bonus numeric default 0,
  deductions numeric default 0,
  status text default 'Pending',
  unique (employee_id, month)
);

-- 7. Sales targets (one row per sales employee per month)
create table if not exists sales_targets (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  month text not null,
  target numeric default 0,
  achieved numeric default 0,
  leads numeric default 0,
  unique (employee_id, month)
);

-- 8. Business settings (single row, id = 1)
create table if not exists settings (
  id int primary key default 1,
  business_name text default 'T AND P TEXTILES',
  address text default 'Chinthavaram Ponnavolu Road, Chillakuru Mandal, Nellore District, Andhra Pradesh - 524412',
  phone text default '9384000246',
  gstin text default '37CENPN0332K1ZA',
  bank_name text default 'Canara Bank',
  account_name text default 'T AND P TEXTILES',
  account_number text default '125009801350',
  ifsc text default 'CNRB0013494',
  branch text default 'Chinthavaram',
  upi text default '9384000246',
  terms text default '1. This is a Pro Forma Invoice only.
2. Goods are subject to availability.
3. Prices include GST as shown above.
4. Payment as per agreed terms.',
  total_workforce numeric default 0,
  avg_seconds_per_operation numeric default 30,
  line_efficiency_pct numeric default 50,
  factory_lat numeric,
  factory_lng numeric,
  geofence_radius_meters numeric default 200
);
insert into settings (id) values (1) on conflict (id) do nothing;

-- 18. Garment production rates (admin-maintained) — pieces/day/person per
-- garment type, since a plain T-shirt and a pant with a back pocket take
-- different time. Used to project how many days an order will take.
-- `operations` (number of assembly-line steps a style needs) lets the app
-- estimate a starting rate for you using standard line-balancing math;
-- pieces_per_day_per_person is the number actually used for projections
-- and can always be overridden once you have real observed output.
create table if not exists garment_rates (
  id uuid primary key default gen_random_uuid(),
  garment_type text not null unique,
  operations integer,
  pieces_per_day_per_person numeric not null default 0,
  notes text,
  created_at timestamptz default now()
);

-- 9. Expense claims (bills submitted by sales/field staff — food, petrol, transport)
create table if not exists expense_claims (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  category text not null default 'Other', -- Food, Petrol, Transport, Other
  transport_mode text, -- Bus, Auto, Own Vehicle, Train, Other
  amount numeric not null default 0,
  expense_date date not null,
  description text,
  receipt_path text, -- path inside the 'bills' storage bucket
  status text not null default 'Submitted' check (status in ('Submitted','Approved','Rejected','Reimbursed')),
  admin_notes text,
  submitted_by uuid references profiles(id) on delete set null,
  linked_order_id uuid references orders(id) on delete set null,
  created_at timestamptz default now()
);

-- 10. Investors
create table if not exists investors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  notes text,
  created_at timestamptz default now()
);

-- 11. Investments (multiple entries per investor over time)
create table if not exists investments (
  id uuid primary key default gen_random_uuid(),
  investor_id uuid references investors(id) on delete cascade,
  amount numeric not null default 0,
  invested_date date not null,
  notes text,
  created_at timestamptz default now()
);

-- 12. Expenditures — general business purchases: raw material (fabric,
-- buttons, trims), machinery, utilities, rent, maintenance, etc.
create table if not exists expenditures (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'Raw Material',
  item text,
  vendor text,
  amount numeric not null default 0,
  expense_date date not null,
  notes text,
  linked_order_id uuid references orders(id) on delete set null,
  investor_id uuid references investors(id) on delete set null,
  source_claim_id uuid references expense_claims(id) on delete set null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);

-- 13. Per-order cost/profitability. Kept separate from `orders` (which any
-- signed-in staff member can read for production tracking) so that cost and
-- profit numbers stay admin-only at the database level.
create table if not exists order_finance (
  order_id uuid primary key references orders(id) on delete cascade,
  raw_material_cost numeric default 0,
  labor_cost numeric default 0,
  overhead_cost numeric default 0,
  manpower_count numeric default 0,
  man_days numeric default 0,
  updated_at timestamptz default now()
);

-- 14. Order labor assignments — which employee worked on which order, on
-- which date. Used to auto-calculate labor cost and man-days per order
-- instead of typing a number in by hand. Same sensitivity as order_finance.
create table if not exists order_labor (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  employee_id uuid references employees(id) on delete cascade,
  work_date date not null,
  created_at timestamptz default now(),
  unique (order_id, employee_id, work_date)
);

-- 15. Bank loans + monthly payments
create table if not exists loans (
  id uuid primary key default gen_random_uuid(),
  lender text not null,
  loan_amount numeric not null default 0,
  interest_rate numeric,
  emi_amount numeric default 0,
  start_date date,
  tenure_months numeric,
  notes text,
  created_at timestamptz default now()
);

create table if not exists loan_payments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid references loans(id) on delete cascade,
  payment_month text not null,
  amount numeric not null default 0,
  payment_date date not null,
  notes text,
  created_at timestamptz default now(),
  unique (loan_id, payment_month)
);

-- 16. Advance/partial payments received from a customer against a specific
-- order — independent of formal invoicing, since orders often collect an
-- advance before any invoice is raised.
create table if not exists order_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  amount numeric not null default 0,
  payment_date date not null,
  mode text default 'Cash',
  notes text,
  updated_by text,
  created_at timestamptz default now()
);

-- 17. Biometric device sync keys — lets a small local script push
-- attendance punches in via the narrow sync_attendance_punch() function
-- below, without ever holding full database credentials.
create table if not exists device_sync_keys (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  label text,
  active boolean not null default true,
  last_used_at timestamptz,
  created_at timestamptz default now()
);

-- 19. Offer letters — fill a form and get a printable offer letter with
-- the company letterhead, matching the standard T&P Textiles template.
create table if not exists offer_letters (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  letter_number text,
  issue_date date not null,
  father_husband_name text,
  address text,
  designation text,
  department text,
  employment_type text default 'Regular' check (employment_type in ('Regular','Probation','Contract')),
  joining_date date,
  reporting_manager text,
  basic_salary numeric default 0,
  da_allowance numeric default 0,
  attendance_allowance numeric default 0,
  other_deductions numeric default 0,
  probation_months numeric default 3,
  notice_period_days numeric default 30,
  weekly_off text default 'Sunday',
  created_at timestamptz default now()
);

-- 20. Sales Team customer tracker: locations, contacts, visit log, reminders
create table if not exists sales_customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  location text,
  contact_person text,
  contact_number text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);

create table if not exists customer_visits (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references sales_customers(id) on delete cascade,
  visit_date date not null,
  notes text,
  logged_by text,
  created_at timestamptz default now()
);

create table if not exists customer_reminders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references sales_customers(id) on delete cascade,
  remind_date date not null,
  note text,
  completed boolean not null default false,
  created_at timestamptz default now()
);

-- 21. Order Confirmation & Supply Agreement per order — pulls order
-- number, customer name, items, and dates automatically from the order;
-- only asks for what isn't already tracked elsewhere.
create table if not exists order_agreements (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  agreement_date date not null,
  quotation_no text,
  supplier_gstin text,
  supplier_contact text,
  school_address text,
  contact_person text,
  mobile text,
  customer_gstin text,
  gst_percent numeric default 0,
  advance_pct numeric default 0,
  before_dispatch_pct numeric default 0,
  balance_pct numeric default 0,
  balance_days numeric default 7,
  transportation text default 'As mutually agreed' check (transportation in ('Included in price','Payable separately','As mutually agreed')),
  unclaimed_goods_days numeric default 15,
  item_rates jsonb default '[]',
  created_at timestamptz default now()
);

-- 22. Cutting module — Cutting Master logs size-wise cut counts per order
-- + item + day; PM/GM/admin/hr approve; completed (stitched) size counts
-- are logged against the same row for a red/green comparison.
create table if not exists cutting_entries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  item_description text not null,
  cut_date date not null,
  sizes jsonb not null default '{}',
  completed_sizes jsonb not null default '{}',
  status text not null default 'Submitted' check (status in ('Submitted','Approved','Rejected')),
  submitted_by text,
  reviewed_by text,
  reviewed_at timestamptz,
  notes text,
  created_at timestamptz default now()
);

-- 23. Leave requests — routed to the employee's reporting manager
create table if not exists leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  reason text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz default now()
);

-- ===================== ROW LEVEL SECURITY =====================

alter table profiles enable row level security;
alter table employees enable row level security;
alter table orders enable row level security;
alter table order_progress enable row level security;
alter table order_deliveries enable row level security;
alter table invoices enable row level security;
alter table attendance enable row level security;
alter table payroll enable row level security;
alter table sales_targets enable row level security;
alter table settings enable row level security;
alter table expense_claims enable row level security;

-- Profiles: everyone signed in can see all profiles (small trusted team); only admins edit roles
create policy "profiles_select" on profiles for select using (auth.role() = 'authenticated');
create policy "profiles_update_self_name" on profiles for update using (auth.uid() = id);
create policy "profiles_admin_manage" on profiles for all using (is_admin());

-- Employees, Orders, Attendance, Payroll, Sales targets, Settings:
-- any signed-in user can VIEW, only admins can INSERT/UPDATE/DELETE
create policy "employees_select" on employees for select using (auth.role() = 'authenticated');
create policy "employees_admin_write" on employees for insert with check (is_admin());
create policy "employees_admin_update" on employees for update using (is_admin());
create policy "employees_admin_delete" on employees for delete using (is_admin());

create policy "orders_select" on orders for select using (auth.role() = 'authenticated');
create policy "orders_admin_write" on orders for insert with check (is_admin());
create policy "orders_admin_update" on orders for update using (is_admin());
create policy "orders_admin_delete" on orders for delete using (is_admin());

create policy "order_progress_select" on order_progress for select using (auth.role() = 'authenticated');
create policy "order_progress_admin_write" on order_progress for insert with check (is_admin());
create policy "order_progress_admin_update" on order_progress for update using (is_admin());
create policy "order_progress_admin_delete" on order_progress for delete using (is_admin());

create policy "order_deliveries_select" on order_deliveries for select using (auth.role() = 'authenticated');
create policy "order_deliveries_admin_write" on order_deliveries for insert with check (is_admin());
create policy "order_deliveries_admin_update" on order_deliveries for update using (is_admin());
create policy "order_deliveries_admin_delete" on order_deliveries for delete using (is_admin());

create policy "attendance_select" on attendance for select using (auth.role() = 'authenticated');
create policy "attendance_write" on attendance for insert with check (is_admin_or_hr());
create policy "attendance_update" on attendance for update using (is_admin_or_hr());
create policy "attendance_delete" on attendance for delete using (is_admin_or_hr());

create policy "payroll_select" on payroll for select using (auth.role() = 'authenticated');
create policy "payroll_admin_write" on payroll for insert with check (is_admin());
create policy "payroll_admin_update" on payroll for update using (is_admin());
create policy "payroll_admin_delete" on payroll for delete using (is_admin());

create policy "sales_select" on sales_targets for select using (auth.role() = 'authenticated');
create policy "sales_admin_write" on sales_targets for insert with check (is_admin());
create policy "sales_admin_update" on sales_targets for update using (is_admin());
create policy "sales_admin_delete" on sales_targets for delete using (is_admin());

create policy "settings_select" on settings for select using (auth.role() = 'authenticated');
create policy "settings_admin_update" on settings for update using (is_admin());

-- Invoices: ANY signed-in user (admin or staff) can view, create and edit invoices
create policy "invoices_select" on invoices for select using (auth.role() = 'authenticated');
create policy "invoices_write" on invoices for insert with check (auth.role() = 'authenticated');
create policy "invoices_update" on invoices for update using (auth.role() = 'authenticated');
create policy "invoices_delete" on invoices for delete using (is_admin());

-- Expense claims: staff see/manage only their own (matched via their linked
-- employee_id); admins see and can process all.
create policy "expense_claims_select" on expense_claims for select using (
  is_admin() or employee_id = (select employee_id from profiles where id = auth.uid())
);
create policy "expense_claims_insert" on expense_claims for insert with check (
  is_admin() or employee_id = (select employee_id from profiles where id = auth.uid())
);
create policy "expense_claims_update" on expense_claims for update using (
  is_admin() or (
    employee_id = (select employee_id from profiles where id = auth.uid())
    and status = 'Submitted'
  )
);
create policy "expense_claims_delete" on expense_claims for delete using (
  is_admin() or (
    employee_id = (select employee_id from profiles where id = auth.uid())
    and status = 'Submitted'
  )
);

-- Investors, investments, expenditures, order profitability: admin-only for
-- every operation (select/insert/update/delete). Staff get zero access even
-- via direct API calls — deliberately stricter than the rest of the app.
alter table investors enable row level security;
alter table investments enable row level security;
alter table expenditures enable row level security;
alter table order_finance enable row level security;
create policy "investors_admin_only" on investors for all using (is_admin()) with check (is_admin());
create policy "investments_admin_only" on investments for all using (is_admin()) with check (is_admin());
create policy "expenditures_admin_only" on expenditures for all using (is_admin()) with check (is_admin());
create policy "order_finance_admin_only" on order_finance for all using (is_admin()) with check (is_admin());
alter table order_labor enable row level security;
create policy "order_labor_admin_only" on order_labor for all using (is_admin()) with check (is_admin());

alter table loans enable row level security;
alter table loan_payments enable row level security;
create policy "loans_admin_only" on loans for all using (is_admin()) with check (is_admin());
create policy "loan_payments_admin_only" on loan_payments for all using (is_admin()) with check (is_admin());

alter table order_payments enable row level security;
create policy "order_payments_admin_only" on order_payments for all using (is_admin()) with check (is_admin());

alter table device_sync_keys enable row level security;
create policy "device_sync_keys_admin_only" on device_sync_keys for all using (is_admin()) with check (is_admin());

alter table offer_letters enable row level security;
create policy "offer_letters_admin_only" on offer_letters for all using (is_admin()) with check (is_admin());

alter table sales_customers enable row level security;
alter table customer_visits enable row level security;
alter table customer_reminders enable row level security;

create policy "sales_customers_select" on sales_customers for select using (auth.role() = 'authenticated');
create policy "sales_customers_write" on sales_customers for insert with check (is_sales_or_admin());
create policy "sales_customers_update" on sales_customers for update using (is_sales_or_admin());
create policy "sales_customers_delete" on sales_customers for delete using (is_sales_or_admin());

create policy "customer_visits_select" on customer_visits for select using (auth.role() = 'authenticated');
create policy "customer_visits_write" on customer_visits for insert with check (is_sales_or_admin());
create policy "customer_visits_update" on customer_visits for update using (is_sales_or_admin());
create policy "customer_visits_delete" on customer_visits for delete using (is_sales_or_admin());

create policy "customer_reminders_select" on customer_reminders for select using (auth.role() = 'authenticated');
create policy "customer_reminders_write" on customer_reminders for insert with check (is_sales_or_admin());
create policy "customer_reminders_update" on customer_reminders for update using (is_sales_or_admin());
create policy "customer_reminders_delete" on customer_reminders for delete using (is_sales_or_admin());

alter table order_agreements enable row level security;
create policy "order_agreements_admin_only" on order_agreements for all using (is_admin()) with check (is_admin());

alter table cutting_entries enable row level security;
create policy "cutting_entries_select" on cutting_entries for select using (auth.role() = 'authenticated');
create policy "cutting_entries_insert" on cutting_entries for insert with check (is_cutting_or_admin());
create policy "cutting_entries_update" on cutting_entries for update using (is_gm_pm_or_admin());
create policy "cutting_entries_delete" on cutting_entries for delete using (is_admin());

alter table leave_requests enable row level security;
create policy "leave_requests_select" on leave_requests for select using (
  is_admin()
  or employee_id = (select employee_id from profiles where id = auth.uid())
  or exists (
    select 1 from employees e
    where e.id = leave_requests.employee_id
      and e.reporting_manager_id = (select employee_id from profiles where id = auth.uid())
  )
);
create policy "leave_requests_insert" on leave_requests for insert with check (
  is_admin() or employee_id = (select employee_id from profiles where id = auth.uid())
);
create policy "leave_requests_update" on leave_requests for update using (
  is_admin()
  or exists (
    select 1 from employees e
    where e.id = leave_requests.employee_id
      and e.reporting_manager_id = (select employee_id from profiles where id = auth.uid())
  )
  or (
    employee_id = (select employee_id from profiles where id = auth.uid())
    and status = 'Pending'
  )
);
create policy "leave_requests_delete" on leave_requests for delete using (
  is_admin() or employee_id = (select employee_id from profiles where id = auth.uid())
);

alter table garment_rates enable row level security;
create policy "garment_rates_select" on garment_rates for select using (auth.role() = 'authenticated');
create policy "garment_rates_admin_write" on garment_rates for insert with check (is_admin());
create policy "garment_rates_admin_update" on garment_rates for update using (is_admin());
create policy "garment_rates_admin_delete" on garment_rates for delete using (is_admin());

alter table role_invitations enable row level security;
create policy "role_invitations_admin_only" on role_invitations for all using (is_admin()) with check (is_admin());

-- Storage bucket for receipt photos (private). Files are stored as
-- "<employee_id>/<filename>" so folder-based policies scope access correctly.
insert into storage.buckets (id, name, public)
values ('bills', 'bills', false)
on conflict (id) do nothing;

create policy "bills_insert" on storage.objects for insert
  with check (
    bucket_id = 'bills' and (
      is_admin() or
      (storage.foldername(name))[1] = (select employee_id::text from profiles where id = auth.uid())
    )
  );

create policy "bills_select" on storage.objects for select
  using (
    bucket_id = 'bills' and (
      is_admin() or
      (storage.foldername(name))[1] = (select employee_id::text from profiles where id = auth.uid())
    )
  );

create policy "bills_delete" on storage.objects for delete
  using (
    bucket_id = 'bills' and (
      is_admin() or
      (storage.foldername(name))[1] = (select employee_id::text from profiles where id = auth.uid())
    )
  );

-- Public order-status lookup (no login required). A customer needs BOTH the
-- exact order number AND its tracking code — this only ever returns one
-- order's summary, never a list, so it can't be used to browse all orders.
create or replace function public_order_status(p_order_number text, p_tracking_code text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  result json;
begin
  select json_build_object(
    'order_number', o.order_number,
    'customer_name', o.customer_name,
    'status', o.status,
    'order_date', o.order_date,
    'planned_start_date', o.planned_start_date,
    'planned_end_date', o.planned_end_date,
    'due_date', o.due_date,
    'items', (
      select coalesce(json_agg(json_build_object(
        'description', item->>'description',
        'required', (item->>'quantity')::numeric,
        'completed', coalesce((
          select sum(quantity) from order_progress
          where order_id = o.id and item_description = item->>'description'
        ), 0),
        'delivered', coalesce((
          select sum(quantity) from order_deliveries
          where order_id = o.id and item_description = item->>'description'
        ), 0)
      )), '[]'::json)
      from jsonb_array_elements(o.items) as item
    )
  ) into result
  from orders o
  where o.order_number = p_order_number and o.tracking_code = p_tracking_code;

  return result;
end;
$$;

grant execute on function public_order_status(text, text) to anon, authenticated;

-- When admin marks a sales/field expense claim "Reimbursed", automatically
-- add it to the central Expenditures ledger — via trigger, so it happens
-- regardless of which screen is used to mark it reimbursed.
create or replace function sync_reimbursed_expense_to_expenditure()
returns trigger as $$
begin
  if new.status = 'Reimbursed' and (old.status is distinct from 'Reimbursed') then
    if not exists (select 1 from expenditures where source_claim_id = new.id) then
      insert into expenditures (category, item, amount, expense_date, notes, linked_order_id, source_claim_id)
      values (
        'Other',
        'Sales expense — ' || new.category || coalesce(' (' || new.transport_mode || ')', ''),
        new.amount,
        new.expense_date,
        coalesce(new.description, 'Reimbursed sales/field expense'),
        new.linked_order_id,
        new.id
      );
    end if;
  end if;
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_expense_claim_reimbursed on expense_claims;
create trigger on_expense_claim_reimbursed
  after update on expense_claims
  for each row execute procedure sync_reimbursed_expense_to_expenditure();

-- Biometric device sync function (was missing from this master file before —
-- fresh installs need this even though device_sync_keys table was present).
-- Security definer so a local sync script with no logged-in session can
-- call it; the p_api_key check is what actually gates access.
create or replace function sync_attendance_punch(
  p_api_key text,
  p_employee_number text,
  p_date date,
  p_check_in time,
  p_check_out time
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
  v_hours numeric;
  v_status text;
begin
  if not exists (select 1 from device_sync_keys where key = p_api_key and active = true) then
    return json_build_object('ok', false, 'error', 'invalid_or_inactive_key');
  end if;

  update device_sync_keys set last_used_at = now() where key = p_api_key;

  select id into v_employee_id from employees where employee_number = p_employee_number limit 1;
  if v_employee_id is null then
    return json_build_object('ok', false, 'error', 'employee_not_found', 'employee_number', p_employee_number);
  end if;

  if p_check_in is not null and p_check_out is not null then
    v_hours := extract(epoch from (p_check_out - p_check_in)) / 3600.0;
  else
    v_hours := null;
  end if;

  -- A punch pair (in + out) is never "Absent" — the device saw them.
  v_status := case
    when v_hours is null then 'Present'
    when v_hours >= 9 then 'Present'
    else 'Half Day'
  end;

  insert into attendance (employee_id, date, status, check_in, check_out)
  values (v_employee_id, p_date, v_status, p_check_in, p_check_out)
  on conflict (employee_id, date)
  do update set check_in = excluded.check_in, check_out = excluded.check_out, status = excluded.status;

  return json_build_object('ok', true, 'employee_id', v_employee_id, 'status', v_status, 'hours', v_hours);
end;
$$;

grant execute on function sync_attendance_punch(text, text, date, time, time) to anon, authenticated;

-- Distance between two lat/lng points, in meters (haversine formula) — used
-- for geolocation-based self check-in/out below.
create or replace function haversine_meters(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric)
returns numeric
language sql
immutable
as $$
  select case
    when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null
    else 6371000 * 2 * asin(sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
    ))
  end;
$$;

-- Phone-based self check-in/out. Security definer, but hard-scoped inside
-- the function to the CALLING user's own linked employee and today's date
-- only — nothing a client payload can override. Outside-the-geofence
-- check-ins are flagged (distance returned), never blocked outright.
create or replace function self_check_in(p_lat numeric, p_lng numeric, p_location text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_now_ist time := (now() at time zone 'Asia/Kolkata')::time;
  v_existing record;
  v_factory_lat numeric;
  v_factory_lng numeric;
  v_distance numeric;
begin
  select employee_id into v_employee_id from profiles where id = auth.uid();
  if v_employee_id is null then
    return json_build_object('ok', false, 'error', 'not_linked_to_employee');
  end if;

  select * into v_existing from attendance where employee_id = v_employee_id and date = v_today;
  if v_existing.check_in is not null then
    return json_build_object('ok', false, 'error', 'already_checked_in');
  end if;

  select factory_lat, factory_lng into v_factory_lat, v_factory_lng from settings where id = 1;
  v_distance := haversine_meters(v_factory_lat, v_factory_lng, p_lat, p_lng);

  insert into attendance (employee_id, date, status, check_in, check_in_lat, check_in_lng, check_in_distance_m, check_in_location, self_marked)
  values (v_employee_id, v_today, 'Present', v_now_ist, p_lat, p_lng, v_distance, p_location, true)
  on conflict (employee_id, date)
  do update set check_in = excluded.check_in, check_in_lat = excluded.check_in_lat,
                check_in_lng = excluded.check_in_lng, check_in_distance_m = excluded.check_in_distance_m,
                check_in_location = excluded.check_in_location, self_marked = true;

  return json_build_object('ok', true, 'distance_meters', v_distance);
end;
$$;

create or replace function self_check_out(p_lat numeric, p_lng numeric, p_location text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_now_ist time := (now() at time zone 'Asia/Kolkata')::time;
  v_existing record;
  v_factory_lat numeric;
  v_factory_lng numeric;
  v_distance numeric;
  v_hours numeric;
  v_status text;
begin
  select employee_id into v_employee_id from profiles where id = auth.uid();
  if v_employee_id is null then
    return json_build_object('ok', false, 'error', 'not_linked_to_employee');
  end if;

  select * into v_existing from attendance where employee_id = v_employee_id and date = v_today;
  if v_existing.check_in is null then
    return json_build_object('ok', false, 'error', 'not_checked_in_yet');
  end if;

  select factory_lat, factory_lng into v_factory_lat, v_factory_lng from settings where id = 1;
  v_distance := haversine_meters(v_factory_lat, v_factory_lng, p_lat, p_lng);
  v_hours := extract(epoch from (v_now_ist - v_existing.check_in)) / 3600.0;
  -- A completed check-in + check-out is never "Absent" — they showed up.
  v_status := case when v_hours >= 9 then 'Present' else 'Half Day' end;

  update attendance
  set check_out = v_now_ist, check_out_lat = p_lat, check_out_lng = p_lng,
      check_out_distance_m = v_distance, check_out_location = p_location, status = v_status
  where employee_id = v_employee_id and date = v_today;

  return json_build_object('ok', true, 'distance_meters', v_distance, 'hours', v_hours, 'status', v_status);
end;
$$;

grant execute on function self_check_in(numeric, numeric, text) to authenticated;
grant execute on function self_check_out(numeric, numeric, text) to authenticated;

-- ===================== REALTIME =====================
-- Lets the app receive live updates when another manager changes data
alter publication supabase_realtime add table employees, orders, order_progress, order_deliveries, order_payments, invoices, attendance, payroll, sales_targets, settings, expense_claims, investors, investments, expenditures, order_finance, order_labor, role_invitations, loans, loan_payments, device_sync_keys, garment_rates, offer_letters, sales_customers, customer_visits, customer_reminders, order_agreements, cutting_entries, leave_requests;

-- ===== Migration 29 contents (attendance time fix + inventory) =====
-- Migration 29 — run in Supabase SQL Editor AFTER migration_28.sql
--
-- 1. Attendance fix: self check-in/out times were stored with microseconds
--    (e.g. 09:20:33.482913), which the time field in the Attendance screen
--    could not display, so the row looked empty. Times are now stored to the
--    second, existing rows are trimmed, and `attendance` is added to the
--    realtime feed so the Attendance page refreshes by itself.
-- 2. Inventory module: machines, fabric, and threads/elastic/accessories.

-- ---------- 1. Attendance ----------
update attendance
set check_in  = date_trunc('second', check_in),
    check_out = date_trunc('second', check_out)
where check_in is not null or check_out is not null;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'attendance'
  ) then
    alter publication supabase_realtime add table attendance;
  end if;
end $$;

create or replace function self_check_in(p_lat numeric, p_lng numeric, p_location text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_now_ist time := date_trunc('second', (now() at time zone 'Asia/Kolkata')::time);
  v_existing record;
  v_factory_lat numeric;
  v_factory_lng numeric;
  v_distance numeric;
begin
  select employee_id into v_employee_id from profiles where id = auth.uid();
  if v_employee_id is null then
    return json_build_object('ok', false, 'error', 'not_linked_to_employee');
  end if;

  select * into v_existing from attendance where employee_id = v_employee_id and date = v_today;
  if v_existing.check_in is not null then
    return json_build_object('ok', false, 'error', 'already_checked_in');
  end if;

  select factory_lat, factory_lng into v_factory_lat, v_factory_lng from settings where id = 1;
  v_distance := haversine_meters(v_factory_lat, v_factory_lng, p_lat, p_lng);

  insert into attendance (employee_id, date, status, check_in, check_in_lat, check_in_lng, check_in_distance_m, check_in_location, self_marked)
  values (v_employee_id, v_today, 'Present', v_now_ist, p_lat, p_lng, v_distance, p_location, true)
  on conflict (employee_id, date)
  do update set check_in = excluded.check_in, check_in_lat = excluded.check_in_lat,
                check_in_lng = excluded.check_in_lng, check_in_distance_m = excluded.check_in_distance_m,
                check_in_location = excluded.check_in_location, self_marked = true;

  return json_build_object('ok', true, 'distance_meters', v_distance);
end;
$$;

create or replace function self_check_out(p_lat numeric, p_lng numeric, p_location text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_now_ist time := date_trunc('second', (now() at time zone 'Asia/Kolkata')::time);
  v_existing record;
  v_factory_lat numeric;
  v_factory_lng numeric;
  v_distance numeric;
  v_hours numeric;
  v_status text;
begin
  select employee_id into v_employee_id from profiles where id = auth.uid();
  if v_employee_id is null then
    return json_build_object('ok', false, 'error', 'not_linked_to_employee');
  end if;

  select * into v_existing from attendance where employee_id = v_employee_id and date = v_today;
  if v_existing.check_in is null then
    return json_build_object('ok', false, 'error', 'not_checked_in_yet');
  end if;

  select factory_lat, factory_lng into v_factory_lat, v_factory_lng from settings where id = 1;
  v_distance := haversine_meters(v_factory_lat, v_factory_lng, p_lat, p_lng);
  v_hours := extract(epoch from (v_now_ist - v_existing.check_in)) / 3600.0;
  v_status := case when v_hours >= 9 then 'Present' else 'Half Day' end;

  update attendance
  set check_out = v_now_ist, check_out_lat = p_lat, check_out_lng = p_lng,
      check_out_distance_m = v_distance, check_out_location = p_location, status = v_status
  where employee_id = v_employee_id and date = v_today;

  return json_build_object('ok', true, 'distance_meters', v_distance, 'hours', v_hours, 'status', v_status);
end;
$$;

grant execute on function self_check_in(numeric, numeric, text) to authenticated;
grant execute on function self_check_out(numeric, numeric, text) to authenticated;

-- ---------- 2. Inventory ----------
create table if not exists inventory_machines (
  id uuid primary key default gen_random_uuid(),
  model text not null check (model in ('JUKI','ZOJE','JIN','JACK','KANSAI','OTHER')),
  model_other text,                 -- name when model = OTHER
  machine_type text not null,       -- free text, e.g. Single needle lockstitch
  quantity integer not null default 1,
  working_condition text not null default 'Working',
  purchase_date date,
  last_service_date date,
  notes text,
  created_at timestamptz default now()
);

create table if not exists inventory_fabric (
  id uuid primary key default gen_random_uuid(),
  fabric_type text not null,        -- e.g. Single jersey, Cotton poplin
  color text,
  weight_gsm numeric,               -- fabric weight (GSM)
  stock_kg numeric default 0,
  stock_meters numeric default 0,
  supplier text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists inventory_items (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('Thread','Elastic','Accessory','Other')),
  name text not null,
  quantity numeric not null default 0,
  unit text default 'pcs',
  notes text,
  created_at timestamptz default now()
);

alter table inventory_machines enable row level security;
alter table inventory_fabric enable row level security;
alter table inventory_items enable row level security;

-- Everyone signed in can read; admin/HR/GM/PM can add, edit and delete.
drop policy if exists "inv_machines_select" on inventory_machines;
drop policy if exists "inv_machines_write" on inventory_machines;
drop policy if exists "inv_fabric_select" on inventory_fabric;
drop policy if exists "inv_fabric_write" on inventory_fabric;
drop policy if exists "inv_items_select" on inventory_items;
drop policy if exists "inv_items_write" on inventory_items;

create policy "inv_machines_select" on inventory_machines for select using (auth.role() = 'authenticated');
create policy "inv_machines_write" on inventory_machines for all using (is_gm_pm_or_admin()) with check (is_gm_pm_or_admin());
create policy "inv_fabric_select" on inventory_fabric for select using (auth.role() = 'authenticated');
create policy "inv_fabric_write" on inventory_fabric for all using (is_gm_pm_or_admin()) with check (is_gm_pm_or_admin());
create policy "inv_items_select" on inventory_items for select using (auth.role() = 'authenticated');
create policy "inv_items_write" on inventory_items for all using (is_gm_pm_or_admin()) with check (is_gm_pm_or_admin());

do $$
declare t text;
begin
  foreach t in array array['inventory_machines','inventory_fabric','inventory_items'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
-- Migration 30 — run in Supabase SQL Editor AFTER migration_29.sql
--
--  1. Production Manager (PM) gets full write access to the Orders module
--  2. Fabric usage at cutting time, deducted from Inventory -> Fabric
--  3. Admin-only "delete user account"
--  4. Approved leave is marked as "Leave" in Attendance
--  5. Machine spare parts / purchase details
--  6. Purchase requests (GM + Admin approval -> becomes an order expenditure)

-- ---------- 1. PM full access to Orders ----------
create or replace function is_pm_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'pm');
$$ language sql security definer stable;

drop policy if exists "orders_admin_write" on orders;
drop policy if exists "orders_admin_update" on orders;
drop policy if exists "orders_admin_delete" on orders;
create policy "orders_admin_write"  on orders for insert with check (is_pm_or_admin());
create policy "orders_admin_update" on orders for update using (is_pm_or_admin());
create policy "orders_admin_delete" on orders for delete using (is_pm_or_admin());

drop policy if exists "order_progress_admin_write" on order_progress;
drop policy if exists "order_progress_admin_update" on order_progress;
drop policy if exists "order_progress_admin_delete" on order_progress;
create policy "order_progress_admin_write"  on order_progress for insert with check (is_pm_or_admin());
create policy "order_progress_admin_update" on order_progress for update using (is_pm_or_admin());
create policy "order_progress_admin_delete" on order_progress for delete using (is_pm_or_admin());

drop policy if exists "order_deliveries_admin_write" on order_deliveries;
drop policy if exists "order_deliveries_admin_update" on order_deliveries;
drop policy if exists "order_deliveries_admin_delete" on order_deliveries;
create policy "order_deliveries_admin_write"  on order_deliveries for insert with check (is_pm_or_admin());
create policy "order_deliveries_admin_update" on order_deliveries for update using (is_pm_or_admin());
create policy "order_deliveries_admin_delete" on order_deliveries for delete using (is_pm_or_admin());

drop policy if exists "order_agreements_admin_only" on order_agreements;
create policy "order_agreements_admin_only" on order_agreements for all using (is_pm_or_admin()) with check (is_pm_or_admin());

-- ---------- 2. Fabric usage ----------
alter table cutting_entries add column if not exists fabric_id uuid references inventory_fabric(id) on delete set null;
alter table cutting_entries add column if not exists fabric_kg_used numeric default 0;
alter table cutting_entries add column if not exists fabric_meters_used numeric default 0;

create table if not exists fabric_usage (
  id uuid primary key default gen_random_uuid(),
  fabric_id uuid references inventory_fabric(id) on delete set null,
  order_id uuid references orders(id) on delete set null,
  cutting_entry_id uuid references cutting_entries(id) on delete cascade,
  kg_used numeric default 0,
  meters_used numeric default 0,
  used_by text,
  restored boolean default false,
  created_at timestamptz default now()
);
alter table fabric_usage enable row level security;
drop policy if exists "fabric_usage_select" on fabric_usage;
create policy "fabric_usage_select" on fabric_usage for select using (auth.role() = 'authenticated');

-- Cutting master can't edit inventory directly, so the deduction runs inside
-- this function. It refuses the cutting entry if the stock isn't there.
create or replace function submit_cutting(
  p_order_id uuid, p_item text, p_cut_date date, p_sizes jsonb,
  p_fabric_id uuid, p_kg numeric, p_meters numeric, p_submitted_by text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_fabric inventory_fabric%rowtype;
  v_id uuid;
begin
  if not (is_cutting_or_admin() or is_gm_pm_or_admin()) then
    raise exception 'Not allowed to log cutting';
  end if;
  if p_fabric_id is null then
    raise exception 'Select the fabric used before logging cutting';
  end if;
  if coalesce(p_kg,0) <= 0 and coalesce(p_meters,0) <= 0 then
    raise exception 'Enter the fabric used (kg or meters)';
  end if;

  select * into v_fabric from inventory_fabric where id = p_fabric_id for update;
  if not found then raise exception 'Fabric not found in inventory'; end if;
  if coalesce(p_kg,0) > coalesce(v_fabric.stock_kg,0) then
    raise exception 'Only % kg available for this fabric', coalesce(v_fabric.stock_kg,0);
  end if;
  if coalesce(p_meters,0) > coalesce(v_fabric.stock_meters,0) then
    raise exception 'Only % m available for this fabric', coalesce(v_fabric.stock_meters,0);
  end if;

  insert into cutting_entries (order_id, item_description, cut_date, sizes, submitted_by, fabric_id, fabric_kg_used, fabric_meters_used)
  values (p_order_id, p_item, p_cut_date, p_sizes, p_submitted_by, p_fabric_id, coalesce(p_kg,0), coalesce(p_meters,0))
  returning id into v_id;

  update inventory_fabric
  set stock_kg = coalesce(stock_kg,0) - coalesce(p_kg,0),
      stock_meters = coalesce(stock_meters,0) - coalesce(p_meters,0)
  where id = p_fabric_id;

  insert into fabric_usage (fabric_id, order_id, cutting_entry_id, kg_used, meters_used, used_by)
  values (p_fabric_id, p_order_id, v_id, coalesce(p_kg,0), coalesce(p_meters,0), p_submitted_by);

  return v_id;
end;
$$;
grant execute on function submit_cutting(uuid, text, date, jsonb, uuid, numeric, numeric, text) to authenticated;

-- If a cutting entry is rejected, its fabric goes back into stock.
create or replace function restore_fabric_on_reject()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Rejected' and old.status is distinct from 'Rejected' then
    update inventory_fabric f
    set stock_kg = coalesce(f.stock_kg,0) + u.kg_used,
        stock_meters = coalesce(f.stock_meters,0) + u.meters_used
    from fabric_usage u
    where u.cutting_entry_id = new.id and u.restored = false and f.id = u.fabric_id;
    update fabric_usage set restored = true where cutting_entry_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists on_cutting_rejected on cutting_entries;
create trigger on_cutting_rejected after update on cutting_entries
  for each row execute procedure restore_fabric_on_reject();

-- ---------- 3. Delete user account (Admin only, not HR) ----------
create or replace function delete_user_account(p_user_id uuid)
returns json language plpgsql security definer set search_path = public, auth as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and role = 'admin') then
    return json_build_object('ok', false, 'error', 'Only an Admin can delete accounts');
  end if;
  if p_user_id = auth.uid() then
    return json_build_object('ok', false, 'error', 'You cannot delete your own account');
  end if;
  delete from auth.users where id = p_user_id;   -- profiles row cascades
  return json_build_object('ok', true);
end;
$$;
grant execute on function delete_user_account(uuid) to authenticated;

-- ---------- 4. Approved leave -> Attendance "Leave" ----------
create or replace function sync_leave_to_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Approved' and old.status is distinct from 'Approved' then
    insert into attendance (employee_id, date, status)
    select new.employee_id, d::date, 'Leave'
    from generate_series(new.start_date, new.end_date, interval '1 day') d
    on conflict (employee_id, date) do update set status = 'Leave'
      where attendance.check_in is null;      -- never overwrite a real punch
  elsif old.status = 'Approved' and new.status is distinct from 'Approved' then
    delete from attendance
    where employee_id = new.employee_id and date between new.start_date and new.end_date
      and status = 'Leave' and check_in is null;
  end if;
  return new;
end;
$$;
drop trigger if exists on_leave_status_change on leave_requests;
create trigger on_leave_status_change after update on leave_requests
  for each row execute procedure sync_leave_to_attendance();

-- Back-fill leave that was already approved
insert into attendance (employee_id, date, status)
select l.employee_id, d::date, 'Leave'
from leave_requests l, generate_series(l.start_date, l.end_date, interval '1 day') d
where l.status = 'Approved'
on conflict (employee_id, date) do nothing;

-- ---------- 5. Machine spare parts ----------
create table if not exists inventory_spare_parts (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid references inventory_machines(id) on delete cascade,
  part_name text not null,
  quantity numeric not null default 1,
  status text not null default 'Needed' check (status in ('Needed','Ordered','Purchased')),
  supplier text,
  amount numeric,
  purchase_date date,
  notes text,
  created_at timestamptz default now()
);
alter table inventory_spare_parts enable row level security;
drop policy if exists "inv_parts_select" on inventory_spare_parts;
drop policy if exists "inv_parts_write" on inventory_spare_parts;
create policy "inv_parts_select" on inventory_spare_parts for select using (auth.role() = 'authenticated');
create policy "inv_parts_write" on inventory_spare_parts for all using (is_gm_pm_or_admin()) with check (is_gm_pm_or_admin());

-- ---------- 6. Purchase requests ----------
create table if not exists purchase_requests (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('Fabric','Machine','Spare Parts','Accessories','Other')),
  item text not null,
  quantity numeric default 1,
  unit text,
  amount numeric not null default 0,
  vendor text,
  order_id uuid references orders(id) on delete set null,
  investor_id uuid references investors(id) on delete set null,
  notes text,
  requested_by uuid references profiles(id) on delete set null,
  requested_by_name text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  gm_approved_by text, gm_approved_at timestamptz,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, reject_reason text,
  expenditure_id uuid references expenditures(id) on delete set null,
  created_at timestamptz default now()
);
alter table purchase_requests enable row level security;
drop policy if exists "pr_select" on purchase_requests;
drop policy if exists "pr_insert" on purchase_requests;
drop policy if exists "pr_delete" on purchase_requests;
create policy "pr_select" on purchase_requests for select using (is_gm_pm_or_admin());
create policy "pr_insert" on purchase_requests for insert with check (is_gm_pm_or_admin() and requested_by = auth.uid());
create policy "pr_delete" on purchase_requests for delete using (
  is_admin() or (requested_by = auth.uid() and status = 'Pending'));

-- Approval: GM approves once, and any one Admin/HR approves once. When both
-- are in, the request becomes Approved and is added to Expenditures against
-- the chosen order, funded by the chosen investor.
create or replace function approve_purchase_request(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; r purchase_requests%rowtype; v_exp uuid; v_cat text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Request is already ' || r.status); end if;

  if v_role = 'gm' then
    update purchase_requests set gm_approved_by = v_name, gm_approved_at = now() where id = p_id;
  elsif v_role in ('admin','hr') then
    update purchase_requests set admin_approved_by = v_name, admin_approved_at = now() where id = p_id;
  else
    return json_build_object('ok', false, 'error', 'Only the General Manager or an Admin can approve');
  end if;

  select * into r from purchase_requests where id = p_id;
  if r.gm_approved_at is not null and r.admin_approved_at is not null then
    v_cat := case r.category when 'Machine' then 'Machinery' when 'Spare Parts' then 'Maintenance'
                             when 'Fabric' then 'Raw Material' when 'Accessories' then 'Raw Material' else 'Other' end;
    insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, investor_id)
    values (v_cat,
            r.category || ' — ' || r.item || case when r.quantity is not null then ' (' || r.quantity || coalesce(' ' || r.unit, '') || ')' else '' end,
            r.vendor, r.amount, (now() at time zone 'Asia/Kolkata')::date,
            coalesce(r.notes,'') || ' [Purchase request approved by ' || r.gm_approved_by || ' & ' || r.admin_approved_by || ']',
            r.order_id, r.investor_id)
    returning id into v_exp;
    update purchase_requests set status = 'Approved', expenditure_id = v_exp where id = p_id;
  end if;
  return json_build_object('ok', true);
end;
$$;
grant execute on function approve_purchase_request(uuid) to authenticated;

create or replace function reject_purchase_request(p_id uuid, p_reason text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('gm','admin','hr') then
    return json_build_object('ok', false, 'error', 'Only the General Manager or an Admin can reject');
  end if;
  update purchase_requests set status = 'Rejected', rejected_by = v_name, reject_reason = p_reason
  where id = p_id and status = 'Pending';
  return json_build_object('ok', true);
end;
$$;
grant execute on function reject_purchase_request(uuid, text) to authenticated;

-- Investors table is admin-only, so GM/PM get just names through this.
create or replace function investor_names()
returns table (id uuid, name text) language sql security definer set search_path = public stable as $$
  select i.id, i.name from investors i
  where is_gm_pm_or_admin() order by i.name;
$$;
grant execute on function investor_names() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['purchase_requests','inventory_spare_parts','fabric_usage'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
-- Migration 31 — run in Supabase SQL Editor AFTER migration_30.sql
--
-- Purchase request lifecycle after approval:
--   Approved -> Payment to vendor -> Vendor invoice -> Dispatch / transport
--   tracking -> Goods received at factory -> posted into Inventory.

alter table purchase_requests
  add column if not exists paid_at date,
  add column if not exists paid_amount numeric,
  add column if not exists payment_mode text,
  add column if not exists payment_ref text,
  add column if not exists paid_by text,
  add column if not exists invoice_number text,
  add column if not exists invoice_date date,
  add column if not exists invoice_amount numeric,
  add column if not exists invoice_path text,          -- file in the 'bills' bucket
  add column if not exists transporter text,
  add column if not exists tracking_number text,
  add column if not exists dispatch_date date,
  add column if not exists expected_arrival date,
  add column if not exists received_at date,
  add column if not exists received_by text,
  add column if not exists received_qty numeric,
  add column if not exists received_notes text,
  add column if not exists inventory_posted text;       -- what was added to inventory, for the record

-- Vendor invoice files live under bills/vendor-invoices/... ; GM/PM/Admin/HR may upload and read them
drop policy if exists "bills_vendor_insert" on storage.objects;
drop policy if exists "bills_vendor_select" on storage.objects;
create policy "bills_vendor_insert" on storage.objects for insert
  with check (bucket_id = 'bills' and (storage.foldername(name))[1] = 'vendor-invoices' and is_gm_pm_or_admin());
create policy "bills_vendor_select" on storage.objects for select
  using (bucket_id = 'bills' and (storage.foldername(name))[1] = 'vendor-invoices' and is_gm_pm_or_admin());

-- Payment / invoice / dispatch updates. p_stage: 'payment' | 'invoice' | 'dispatch'
create or replace function update_purchase_fulfilment(p_id uuid, p_stage text, p_data jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; r purchase_requests%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Only approved requests can be processed'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Goods already received'); end if;

  if p_stage = 'payment' then
    if v_role not in ('admin','hr') then return json_build_object('ok', false, 'error', 'Only Admin/HR can record payments'); end if;
    update purchase_requests set
      paid_at = (p_data->>'paid_at')::date,
      paid_amount = (p_data->>'paid_amount')::numeric,
      payment_mode = p_data->>'payment_mode',
      payment_ref = nullif(p_data->>'payment_ref',''),
      paid_by = v_name
    where id = p_id;
  elsif p_stage = 'invoice' then
    if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
    update purchase_requests set
      invoice_number = p_data->>'invoice_number',
      invoice_date = nullif(p_data->>'invoice_date','')::date,
      invoice_amount = nullif(p_data->>'invoice_amount','')::numeric,
      invoice_path = coalesce(nullif(p_data->>'invoice_path',''), invoice_path),
      vendor = coalesce(nullif(p_data->>'vendor',''), vendor)
    where id = p_id;
    -- the real invoice amount replaces the estimate in the order's expenditure
    if nullif(p_data->>'invoice_amount','') is not null and r.expenditure_id is not null then
      update expenditures set
        amount = (p_data->>'invoice_amount')::numeric,
        vendor = coalesce(nullif(p_data->>'vendor',''), vendor),
        notes = coalesce(notes,'') || ' [Invoice ' || (p_data->>'invoice_number') || ']'
      where id = r.expenditure_id;
    end if;
  elsif p_stage = 'dispatch' then
    if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
    update purchase_requests set
      transporter = p_data->>'transporter',
      tracking_number = nullif(p_data->>'tracking_number',''),
      dispatch_date = nullif(p_data->>'dispatch_date','')::date,
      expected_arrival = nullif(p_data->>'expected_arrival','')::date
    where id = p_id;
  else
    return json_build_object('ok', false, 'error', 'Unknown stage');
  end if;
  return json_build_object('ok', true);
end;
$$;
grant execute on function update_purchase_fulfilment(uuid, text, jsonb) to authenticated;

-- Goods receipt: marks the request received AND adds the stock to Inventory in one step.
-- p_inv examples:
--  Fabric:      {"mode":"existing","id":"<fabric id>","kg":50,"meters":200}
--               {"mode":"new","fabric_type":"Single jersey","color":"Navy","weight_gsm":180,"kg":50,"meters":200}
--  Accessories: {"mode":"existing","id":"<item id>","quantity":500}
--               {"mode":"new","category":"Elastic","name":"Elastic 20mm","unit":"m","quantity":500}
--  Machine:     {"model":"JUKI","model_other":null,"machine_type":"Single needle","quantity":2}
--  Spare Parts: {"machine_id":"<id or empty>","part_name":"Motor","quantity":1}
create or replace function receive_purchase_request(p_id uuid, p_received_qty numeric, p_notes text, p_inv jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; r purchase_requests%rowtype; v_msg text := 'No inventory posting (category: Other)';
  v_id uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select name into v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Request is not approved'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Already received'); end if;

  if r.category = 'Fabric' then
    if p_inv->>'mode' = 'existing' then
      update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + coalesce((p_inv->>'kg')::numeric,0),
        stock_meters = coalesce(stock_meters,0) + coalesce((p_inv->>'meters')::numeric,0)
      where id = (p_inv->>'id')::uuid;
      if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
    else
      insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier)
      values (p_inv->>'fabric_type', nullif(p_inv->>'color',''), nullif(p_inv->>'weight_gsm','')::numeric,
              coalesce((p_inv->>'kg')::numeric,0), coalesce((p_inv->>'meters')::numeric,0), r.vendor);
    end if;
    v_msg := 'Fabric +' || coalesce(p_inv->>'kg','0') || ' kg / ' || coalesce(p_inv->>'meters','0') || ' m';

  elsif r.category = 'Accessories' then
    if p_inv->>'mode' = 'existing' then
      update inventory_items set quantity = coalesce(quantity,0) + coalesce((p_inv->>'quantity')::numeric,0)
      where id = (p_inv->>'id')::uuid;
      if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
    else
      insert into inventory_items (category, name, quantity, unit, notes)
      values (coalesce(nullif(p_inv->>'category',''),'Accessory'), p_inv->>'name',
              coalesce((p_inv->>'quantity')::numeric,0), coalesce(nullif(p_inv->>'unit',''),'pcs'),
              'Received via purchase request');
    end if;
    v_msg := 'Item +' || coalesce(p_inv->>'quantity','0');

  elsif r.category = 'Machine' then
    insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)
    values (coalesce(nullif(p_inv->>'model',''),'OTHER'), nullif(p_inv->>'model_other',''), p_inv->>'machine_type',
            coalesce((p_inv->>'quantity')::integer,1), 'Working', coalesce(r.invoice_date, v_today),
            'Received via purchase request');
    v_msg := 'Machine +' || coalesce(p_inv->>'quantity','1');

  elsif r.category = 'Spare Parts' then
    insert into inventory_spare_parts (machine_id, part_name, quantity, status, supplier, amount, purchase_date, notes)
    values (nullif(p_inv->>'machine_id','')::uuid, p_inv->>'part_name', coalesce((p_inv->>'quantity')::numeric,1),
            'Purchased', r.vendor, coalesce(r.invoice_amount, r.amount), coalesce(r.invoice_date, v_today),
            'Received via purchase request');
    v_msg := 'Spare part +' || coalesce(p_inv->>'quantity','1');
  end if;

  update purchase_requests set
    received_at = v_today, received_by = v_name, received_qty = p_received_qty,
    received_notes = nullif(p_notes,''), inventory_posted = v_msg
  where id = p_id;
  return json_build_object('ok', true, 'posted', v_msg);
end;
$$;
grant execute on function receive_purchase_request(uuid, numeric, text, jsonb) to authenticated;
-- Migration 32 — run in Supabase SQL Editor AFTER migration_31.sql
--
-- Quality module: a Quality Manager inspects an order (stitched count vs cut
-- count, design, colour, print vs sample, and more). Only an approved order
-- can be marked Shipped or have deliveries logged.

-- 1. New role: quality_manager (also fixes invitations so every role can be invited)
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager'));

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'role_invitations'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%intended_role%' loop
    execute format('alter table role_invitations drop constraint %I', c.conname);
  end loop;
end $$;
alter table role_invitations add constraint role_invitations_intended_role_check
  check (intended_role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager'));

create or replace function is_quality_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'quality_manager');
$$ language sql security definer stable;

-- 2. Order-level quality status
alter table orders
  add column if not exists quality_status text not null default 'Not inspected'
    check (quality_status in ('Not inspected','Approved','Rejected')),
  add column if not exists quality_approved_at timestamptz,
  add column if not exists quality_approved_by text;

-- orders already shipped before this feature existed are treated as approved
update orders set quality_status = 'Approved' where status = 'Shipped' and quality_status = 'Not inspected';

-- 3. Inspections (one row per inspection; an order can be re-inspected after a rejection)
create table if not exists quality_inspections (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  decision text not null check (decision in ('Approved','Rejected')),
  checks jsonb not null default '[]',          -- [{key,label,result: Pass|Fail|NA, note}]
  cut_total numeric default 0,
  stitched_total numeric default 0,
  inspected_qty numeric,
  defective_qty numeric,
  photos text[] default '{}',                  -- paths in the 'bills' bucket under quality/
  notes text,
  inspected_by uuid references profiles(id) on delete set null,
  inspected_by_name text,
  created_at timestamptz default now()
);
alter table quality_inspections enable row level security;
drop policy if exists "qi_select" on quality_inspections;
create policy "qi_select" on quality_inspections for select using (auth.role() = 'authenticated');
-- no insert/update policies: inspections are written only through submit_quality_inspection()

-- 4. Cut vs stitched totals for an order (approved cutting vs order progress)
create or replace function order_count_summary(p_order_id uuid)
returns json language sql security definer set search_path = public stable as $$
  select json_build_object(
    'cut', coalesce((select sum(v::numeric) from cutting_entries c, jsonb_each_text(c.sizes) e(k, v)
                     where c.order_id = p_order_id and c.status = 'Approved'), 0),
    'stitched', coalesce((select sum(quantity) from order_progress where order_id = p_order_id), 0)
  );
$$;
grant execute on function order_count_summary(uuid) to authenticated;

-- 5. Submit an inspection
create or replace function submit_quality_inspection(
  p_order_id uuid, p_decision text, p_checks jsonb,
  p_inspected numeric, p_defective numeric, p_notes text, p_photos text[]
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; v_counts json; v_cut numeric; v_stitched numeric;
  v_checks jsonb := '[]'; c jsonb; v_res text;
begin
  if not is_quality_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Quality Manager can inspect orders');
  end if;
  if p_decision not in ('Approved','Rejected') then
    return json_build_object('ok', false, 'error', 'Invalid decision');
  end if;
  select name into v_name from profiles where id = auth.uid();
  v_counts := order_count_summary(p_order_id);
  v_cut := (v_counts->>'cut')::numeric;
  v_stitched := (v_counts->>'stitched')::numeric;

  -- re-write the count check from the real numbers so it can't be faked
  for c in select * from jsonb_array_elements(p_checks) loop
    v_res := c->>'result';
    if c->>'key' = 'count_match' and v_cut > 0 then
      v_res := case when v_cut = v_stitched then 'Pass' else 'Fail' end;
    end if;
    if v_res not in ('Pass','Fail','NA') then
      return json_build_object('ok', false, 'error', 'Answer every check (Pass / Fail / N/A)');
    end if;
    v_checks := v_checks || jsonb_build_array(jsonb_set(c, '{result}', to_jsonb(v_res)));
  end loop;

  if p_decision = 'Approved' then
    if exists (select 1 from jsonb_array_elements(v_checks) x where x->>'result' = 'Fail') then
      return json_build_object('ok', false, 'error',
        case when v_cut > 0 and v_cut <> v_stitched
             then 'Stitched count (' || v_stitched || ') does not match cut count (' || v_cut || ')'
             else 'A failed check cannot be approved — reject the order or fix the issue and re-inspect' end);
    end if;
  elsif coalesce(trim(p_notes),'') = '' then
    return json_build_object('ok', false, 'error', 'Write the reason for rejecting');
  end if;

  insert into quality_inspections (order_id, decision, checks, cut_total, stitched_total, inspected_qty, defective_qty,
                                   photos, notes, inspected_by, inspected_by_name)
  values (p_order_id, p_decision, v_checks, v_cut, v_stitched, p_inspected, p_defective,
          coalesce(p_photos,'{}'), nullif(p_notes,''), auth.uid(), v_name);

  update orders set quality_status = p_decision,
                    quality_approved_at = case when p_decision = 'Approved' then now() else null end,
                    quality_approved_by = case when p_decision = 'Approved' then v_name else null end
  where id = p_order_id;

  return json_build_object('ok', true);
end;
$$;
grant execute on function submit_quality_inspection(uuid, text, jsonb, numeric, numeric, text, text[]) to authenticated;

-- 6. Gate: no Shipped status and no delivery entries without quality approval
create or replace function block_ship_without_quality()
returns trigger language plpgsql as $$
begin
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' and new.quality_status <> 'Approved' then
    raise exception 'Quality approval is required before this order can be shipped';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_require_quality on orders;
create trigger orders_require_quality before update on orders
  for each row execute procedure block_ship_without_quality();

create or replace function block_delivery_without_quality()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from orders where id = new.order_id and quality_status = 'Approved') then
    raise exception 'Quality approval is required before goods are dispatched for this order';
  end if;
  return new;
end;
$$;
drop trigger if exists deliveries_require_quality on order_deliveries;
create trigger deliveries_require_quality before insert on order_deliveries
  for each row execute procedure block_delivery_without_quality();

-- 7. Inspection photos: bills/quality/<order id>/...
drop policy if exists "bills_quality_insert" on storage.objects;
drop policy if exists "bills_quality_select" on storage.objects;
create policy "bills_quality_insert" on storage.objects for insert
  with check (bucket_id = 'bills' and (storage.foldername(name))[1] = 'quality' and is_quality_or_admin());
create policy "bills_quality_select" on storage.objects for select
  using (bucket_id = 'bills' and (storage.foldername(name))[1] = 'quality'
         and (is_quality_or_admin() or is_gm_pm_or_admin()));

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='quality_inspections') then
    alter publication supabase_realtime add table quality_inspections;
  end if;
end $$;
-- Migration 33 — run in Supabase SQL Editor AFTER migration_32.sql
--
-- Operation-wise output log. This is the data the "Why did output change?"
-- report needs to spot operation bottlenecks and uneven workloads: who did
-- which operation, on which order, and how many pieces.

create or replace function is_tl_or_above()
returns boolean as $$
  select is_gm_pm_or_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'tl');
$$ language sql security definer stable;

create table if not exists operation_output (
  id uuid primary key default gen_random_uuid(),
  work_date date not null,
  order_id uuid references orders(id) on delete cascade,
  item_description text,
  operation text not null,                       -- e.g. Collar attach, Side seam, Hemming
  employee_id uuid references employees(id) on delete set null,
  quantity numeric not null default 0,
  logged_by text,
  created_at timestamptz default now()
);
create index if not exists operation_output_date_idx on operation_output (work_date);

alter table operation_output enable row level security;
drop policy if exists "op_out_select" on operation_output;
drop policy if exists "op_out_insert" on operation_output;
drop policy if exists "op_out_update" on operation_output;
drop policy if exists "op_out_delete" on operation_output;
create policy "op_out_select" on operation_output for select using (is_tl_or_above());
create policy "op_out_insert" on operation_output for insert with check (is_tl_or_above());
create policy "op_out_update" on operation_output for update using (is_tl_or_above());
create policy "op_out_delete" on operation_output for delete using (is_tl_or_above());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='operation_output') then
    alter publication supabase_realtime add table operation_output;
  end if;
end $$;
-- v30: paid salaries post to Finance -> Expenditures automatically (category "Salary").
-- Run after migration_33.sql. Safe to re-run.

alter table payroll add column if not exists net_pay numeric;
alter table payroll add column if not exists paid_at timestamptz;
alter table expenditures add column if not exists payroll_id uuid references payroll(id) on delete cascade;
create unique index if not exists expenditures_payroll_id_key on expenditures(payroll_id) where payroll_id is not null;

create or replace function sync_payroll_expenditure() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  emp_name text;
  paid_on date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.status = 'Paid' and coalesce(new.net_pay, 0) > 0 then
    select name into emp_name from employees where id = new.employee_id;
    if tg_op = 'UPDATE' and old.status = 'Paid' and exists (select 1 from expenditures where payroll_id = new.id) then
      -- already posted: keep the original payment date, refresh the amount
      update expenditures set amount = new.net_pay,
             item = 'Salary ' || new.month || ' - ' || coalesce(emp_name, 'employee')
       where payroll_id = new.id;
    else
      insert into expenditures (category, item, vendor, amount, expense_date, notes, payroll_id, created_by)
      values ('Salary', 'Salary ' || new.month || ' - ' || coalesce(emp_name, 'employee'), emp_name, new.net_pay, paid_on,
              'Auto-posted from Payroll when marked paid', new.id, auth.uid())
      on conflict (payroll_id) where payroll_id is not null
      do update set amount = excluded.amount, item = excluded.item;
      update payroll set paid_at = now() where id = new.id and paid_at is null;
    end if;
  else
    -- back to Pending (or zero pay): withdraw the posted salary
    delete from expenditures where payroll_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists payroll_post_expenditure on payroll;
create trigger payroll_post_expenditure after insert or update on payroll
  for each row execute function sync_payroll_expenditure();
-- v31: leave approvals for GM / PM / TL / HR, no self-approval, and auto-link of
-- manager logins to their employee record (needed for self check-in / check-out).
-- Run after migration_34.sql. Safe to re-run.

create or replace function my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid()
$$;

-- Who can SEE and DECIDE a leave request:
--   admin / hr  : everyone
--   gm / pm     : everyone except their own request
--   tl          : people who report to them (employees.reporting_manager_id)
--   anyone      : their own request (to view / cancel while Pending)
drop policy if exists "leave_requests_select" on leave_requests;
create policy "leave_requests_select" on leave_requests for select using (
  is_admin()
  or my_role() in ('gm','pm')
  or employee_id = (select employee_id from profiles where id = auth.uid())
  or exists (
    select 1 from employees e
    where e.id = leave_requests.employee_id
      and e.reporting_manager_id = (select employee_id from profiles where id = auth.uid())
  )
);

drop policy if exists "leave_requests_update" on leave_requests;
create policy "leave_requests_update" on leave_requests for update using (
  is_admin()
  or (my_role() in ('gm','pm') and employee_id is distinct from (select employee_id from profiles where id = auth.uid()))
  or exists (
    select 1 from employees e
    where e.id = leave_requests.employee_id
      and e.reporting_manager_id = (select employee_id from profiles where id = auth.uid())
  )
  or (
    employee_id = (select employee_id from profiles where id = auth.uid())
    and status = 'Pending'
  )
);

-- Nobody approves or rejects their own leave (only the owner/admin login can, as the final authority).
create or replace function block_self_leave_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare my_emp uuid; r text;
begin
  if new.status is distinct from old.status and new.status in ('Approved','Rejected') then
    select employee_id, role into my_emp, r from profiles where id = auth.uid();
    if my_emp is not null and my_emp = new.employee_id and coalesce(r,'') <> 'admin' then
      raise exception 'You cannot approve or reject your own leave request. Ask your manager, GM or Admin.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists leave_block_self_review on leave_requests;
create trigger leave_block_self_review before update on leave_requests
  for each row execute function block_self_leave_review();

-- Link GM / PM / TL / HR logins to an employee record when the name matches exactly
-- (one employee, not already linked to another login). Lets them use My Attendance
-- check-in / check-out and raise leave. Anything not matched is listed in the notice.
do $$
declare p record; n int; emp uuid;
begin
  for p in select id, name from profiles
           where role in ('gm','pm','tl','hr') and employee_id is null loop
    select count(*) into n from employees e
      where lower(trim(e.name)) = lower(trim(p.name))
        and not exists (select 1 from profiles x where x.employee_id = e.id);
    if n = 1 then
      select e.id into emp from employees e
        where lower(trim(e.name)) = lower(trim(p.name))
          and not exists (select 1 from profiles x where x.employee_id = e.id);
      update profiles set employee_id = emp where id = p.id;
      raise notice 'Linked login "%" to its employee record', p.name;
    else
      raise notice 'NOT linked (no unique name match): "%". Link it in Payroll -> account column.', p.name;
    end if;
  end loop;
end $$;
-- v32: Vendors (Sales Team) and employee advances for expense claims.
-- Run after migration_35.sql. Safe to re-run.

-- ---------- Vendors ----------
create table if not exists vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  supplier_type text not null default 'Fabric',   -- Fabric, Machines, Accessories, Elastic, Threads, ...
  contact_person text,
  designation text,                                -- Owner, Sales Manager, ...
  phone text,
  email text,
  address text,
  gstin text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
alter table vendors enable row level security;
drop policy if exists "vendors_select" on vendors;
drop policy if exists "vendors_insert" on vendors;
drop policy if exists "vendors_update" on vendors;
drop policy if exists "vendors_delete" on vendors;
create policy "vendors_select" on vendors for select using (is_admin() or my_role() in ('gm','pm','sales'));
create policy "vendors_insert" on vendors for insert with check (is_admin() or my_role() in ('gm','pm','sales'));
create policy "vendors_update" on vendors for update using (is_admin() or my_role() in ('gm','pm','sales'));
create policy "vendors_delete" on vendors for delete using (is_admin() or my_role() in ('gm','pm'));

-- ---------- Advances given to employees ----------
create table if not exists employee_advances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  amount numeric not null check (amount > 0),
  given_date date not null default current_date,
  purpose text not null default 'Travel',          -- Travel, Marketing, Purchase, Other
  payment_mode text,
  linked_order_id uuid references orders(id) on delete set null,
  notes text,
  returned_amount numeric not null default 0,       -- unspent cash handed back
  status text not null default 'Open' check (status in ('Open','Settled')),
  given_by uuid references profiles(id) on delete set null,
  settled_at timestamptz,
  created_at timestamptz default now()
);
alter table employee_advances enable row level security;
drop policy if exists "advances_select" on employee_advances;
drop policy if exists "advances_write" on employee_advances;
create policy "advances_select" on employee_advances for select using (
  is_admin() or employee_id = (select employee_id from profiles where id = auth.uid())
);
create policy "advances_write" on employee_advances for all using (is_admin()) with check (is_admin());

-- ---------- Claims: paid from advance or own money ----------
alter table expense_claims add column if not exists paid_from text not null default 'Own money';
alter table expense_claims drop constraint if exists expense_claims_paid_from_check;
alter table expense_claims add constraint expense_claims_paid_from_check check (paid_from in ('Own money','Advance'));
alter table expense_claims add column if not exists advance_id uuid references employee_advances(id) on delete set null;

-- A claim paid from an advance must come from the claimant's own open advance and fit in what is left.
create or replace function check_claim_advance() returns trigger
language plpgsql security definer set search_path = public as $$
declare a record; spent numeric;
begin
  if new.paid_from <> 'Advance' then
    new.advance_id := null;
    return new;
  end if;
  if new.status = 'Rejected' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'Rejected' and new.advance_id is not distinct from old.advance_id
     and new.amount = old.amount and new.paid_from = old.paid_from then
    return new;   -- status moves only (Approved, Reimbursed, ...)
  end if;
  if new.advance_id is null then raise exception 'Choose which advance this expense is paid from.'; end if;
  select * into a from employee_advances where id = new.advance_id;
  if not found or a.employee_id <> new.employee_id then raise exception 'That advance does not belong to this employee.'; end if;
  if a.status <> 'Open' then raise exception 'That advance is already settled.'; end if;
  select coalesce(sum(amount), 0) into spent from expense_claims
    where advance_id = new.advance_id and status <> 'Rejected' and id <> new.id;
  if a.amount - a.returned_amount - spent < new.amount then
    raise exception 'Only Rs. % is left in that advance. Submit the rest as "Own money".', (a.amount - a.returned_amount - spent);
  end if;
  return new;
end $$;
drop trigger if exists claim_advance_check on expense_claims;
create trigger claim_advance_check before insert or update on expense_claims
  for each row execute function check_claim_advance();

-- Finance ledger: own-money claims post when Reimbursed (company pays the employee back);
-- advance claims post when Approved (the cash already left the company as the advance, so
-- the advance itself is NOT an expense - only what was actually spent is).
create or replace function sync_reimbursed_expense_to_expenditure() returns trigger as $$
begin
  if (new.status = 'Reimbursed' and new.paid_from = 'Own money')
     or (new.status in ('Approved','Reimbursed') and new.paid_from = 'Advance') then
    if not exists (select 1 from expenditures where source_claim_id = new.id) then
      insert into expenditures (category, item, amount, expense_date, notes, linked_order_id, source_claim_id)
      values (
        'Other',
        'Sales expense - ' || new.category || coalesce(' (' || new.transport_mode || ')', '') ||
          case when new.paid_from = 'Advance' then ' [from advance]' else '' end,
        new.amount, new.expense_date,
        coalesce(new.description, 'Sales/field expense'),
        new.linked_order_id, new.id);
    end if;
  end if;
  return new;
end;
$$ language plpgsql security definer;

do $$ begin alter publication supabase_realtime add table employee_advances; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table vendors; exception when others then null; end $$;
-- v33: choose which investor funds a salary. Run after migration_36.sql. Safe to re-run.
alter table payroll add column if not exists investor_id uuid references investors(id) on delete set null;

create or replace function sync_payroll_expenditure() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  emp_name text;
  paid_on date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.status = 'Paid' and coalesce(new.net_pay, 0) > 0 then
    select name into emp_name from employees where id = new.employee_id;
    if tg_op = 'UPDATE' and old.status = 'Paid' and exists (select 1 from expenditures where payroll_id = new.id) then
      update expenditures set amount = new.net_pay, investor_id = new.investor_id,
             item = 'Salary ' || new.month || ' - ' || coalesce(emp_name, 'employee')
       where payroll_id = new.id;
    else
      insert into expenditures (category, item, vendor, amount, expense_date, notes, payroll_id, investor_id, created_by)
      values ('Salary', 'Salary ' || new.month || ' - ' || coalesce(emp_name, 'employee'), emp_name, new.net_pay, paid_on,
              'Auto-posted from Payroll when marked paid', new.id, new.investor_id, auth.uid())
      on conflict (payroll_id) where payroll_id is not null
      do update set amount = excluded.amount, item = excluded.item, investor_id = excluded.investor_id;
      update payroll set paid_at = now() where id = new.id and paid_at is null;
    end if;
  else
    delete from expenditures where payroll_id = new.id;
  end if;
  return null;
end $$;

-- Back-fill: salaries already posted before this update keep "no investor" until you pick one in Payroll.
-- v34: daily workforce per order, delay RCA gate, customer agreement link, customer feedback link.
-- Run after migration_37.sql. Safe to re-run.

-- ================= 1. Who worked on which order on a day =================
-- Combines Manpower assignments (Orders -> people icon) and the Operation log.
-- Labour cost = employee's daily wage (monthly base / days in month), split across the orders the
-- person worked on that day. Wages are only returned to Admin / HR; everyone else gets NULL.
create or replace function daily_order_workforce(p_date date)
returns table(order_id uuid, employee_id uuid, employee_name text, employee_role text, wage_share numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_admin boolean := is_admin();
begin
  if not (is_tl_or_above() or v_admin) then raise exception 'Not allowed'; end if;
  return query
  with pairs as (
    select l.order_id, l.employee_id from order_labor l where l.work_date = p_date
    union
    select o.order_id, o.employee_id from operation_output o
      where o.work_date = p_date and o.order_id is not null and o.employee_id is not null
  ), cnt as (select pairs.employee_id, count(*) as n from pairs group by pairs.employee_id)
  select p.order_id, p.employee_id, e.name, e.role,
         case when v_admin then round((coalesce(e.base_salary, 0)
              / extract(day from (date_trunc('month', p_date) + interval '1 month - 1 day'))) / c.n, 2)
              else null end
  from pairs p join employees e on e.id = p.employee_id join cnt c on c.employee_id = p.employee_id;
end $$;
grant execute on function daily_order_workforce(date) to authenticated;

-- ================= 2. Delay RCA + lessons learned =================
create table if not exists order_delay_rca (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references orders(id) on delete cascade,
  causes jsonb not null default '[]',      -- [{cause, days, notes}]
  root_cause text not null,
  lessons_learned text not null,
  corrective_action text,
  days_late integer,
  submitted_by uuid references profiles(id) on delete set null,
  submitted_by_name text,
  submitted_at timestamptz default now()
);
alter table order_delay_rca enable row level security;
drop policy if exists "rca_select" on order_delay_rca;
drop policy if exists "rca_insert" on order_delay_rca;
drop policy if exists "rca_update" on order_delay_rca;
drop policy if exists "rca_delete" on order_delay_rca;
create policy "rca_select" on order_delay_rca for select using (is_admin() or is_tl_or_above() or my_role() = 'quality_manager');
create policy "rca_insert" on order_delay_rca for insert with check (is_admin() or my_role() in ('gm','pm','tl'));
create policy "rca_update" on order_delay_rca for update using (is_admin() or my_role() in ('gm','pm','tl'));
create policy "rca_delete" on order_delay_rca for delete using (is_admin());

-- An order past its due date cannot move to Completed / Shipped until the RCA is on file.
create or replace function block_late_completion_without_rca() returns trigger
language plpgsql security definer set search_path = public as $$
declare today_ist date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.status in ('Completed','Shipped') and old.status is distinct from new.status
     and old.status not in ('Completed','Shipped')
     and new.due_date is not null and new.due_date < today_ist
     and not exists (select 1 from order_delay_rca r where r.order_id = new.id) then
    raise exception 'This order is past its due date. Submit the delay RCA and lessons learned before completing it.';
  end if;
  return new;
end $$;
drop trigger if exists orders_require_rca on orders;
create trigger orders_require_rca before update on orders
  for each row execute function block_late_completion_without_rca();

-- ================= 3. Customer agreement (agree / disagree link) =================
alter table orders add column if not exists agreement_status text not null default 'Not sent';
alter table orders drop constraint if exists orders_agreement_status_check;
alter table orders add constraint orders_agreement_status_check check (agreement_status in ('Not sent','Sent','Agreed','Disagreed'));
alter table orders add column if not exists agreement_sent_at timestamptz;
alter table orders add column if not exists agreement_responded_at timestamptz;
alter table orders add column if not exists agreement_responder text;
alter table orders add column if not exists agreement_comment text;
alter table orders add column if not exists feedback_sent_at timestamptz;

create or replace function public_agreement(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o record; a record;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  select * into a from order_agreements where order_id = o.id order by created_at desc limit 1;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name, 'order_date', o.order_date,
    'due_date', o.due_date, 'agreement_status', o.agreement_status, 'responded_at', o.agreement_responded_at,
    'responder', o.agreement_responder,
    'items', (select coalesce(json_agg(json_build_object(
        'description', it->>'description', 'quantity', (it->>'quantity')::numeric,
        'rate', (select (r->>'rate')::numeric from jsonb_array_elements(coalesce(a.item_rates,'[]'::jsonb)) r where r->>'description' = it->>'description' limit 1)
      )), '[]'::json) from jsonb_array_elements(o.items) it),
    'terms', case when a.id is null then null else json_build_object(
        'gst_percent', a.gst_percent, 'advance_pct', a.advance_pct, 'before_dispatch_pct', a.before_dispatch_pct,
        'balance_pct', a.balance_pct, 'balance_days', a.balance_days, 'transportation', a.transportation,
        'unclaimed_goods_days', a.unclaimed_goods_days) end
  );
end $$;

create or replace function public_agreement_respond(p_order_number text, p_tracking_code text, p_decision text, p_name text, p_comment text)
returns json language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if p_decision not in ('Agreed','Disagreed') then return json_build_object('ok', false, 'error', 'bad_decision'); end if;
  if o.agreement_status <> 'Sent' then return json_build_object('ok', false, 'error', 'not_open', 'status', o.agreement_status); end if;
  if length(trim(coalesce(p_name,''))) < 2 then return json_build_object('ok', false, 'error', 'name_required'); end if;
  if p_decision = 'Disagreed' and length(trim(coalesce(p_comment,''))) < 3 then return json_build_object('ok', false, 'error', 'comment_required'); end if;
  update orders set agreement_status = p_decision, agreement_responded_at = now(),
         agreement_responder = left(trim(p_name), 120), agreement_comment = nullif(left(trim(coalesce(p_comment,'')), 1000), '')
   where id = o.id;
  return json_build_object('ok', true, 'status', p_decision);
end $$;
grant execute on function public_agreement(text, text) to anon, authenticated;
grant execute on function public_agreement_respond(text, text, text, text, text) to anon, authenticated;

-- ================= 4. Customer feedback =================
create table if not exists order_feedback (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references orders(id) on delete cascade,
  ratings jsonb not null default '{}',     -- {fabric_quality: 1-5, ...}
  delivery_timing text,                    -- On time / Slightly delayed / Very delayed
  would_reorder text,                      -- Yes / Maybe / No
  issues text,
  comments text,
  respondent_name text,
  submitted_at timestamptz default now()
);
alter table order_feedback enable row level security;
drop policy if exists "feedback_select" on order_feedback;
drop policy if exists "feedback_delete" on order_feedback;
create policy "feedback_select" on order_feedback for select using (is_admin() or is_tl_or_above() or my_role() = 'quality_manager');
create policy "feedback_delete" on order_feedback for delete using (is_admin());

create or replace function public_feedback_status(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'status', o.status,
    'open', o.status in ('Completed','Shipped'),
    'already_submitted', exists (select 1 from order_feedback f where f.order_id = o.id));
end $$;

create or replace function public_feedback_submit(p_order_number text, p_tracking_code text, p_payload jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o record; k text; v numeric; r jsonb := '{}'::jsonb;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if o.status not in ('Completed','Shipped') then return json_build_object('ok', false, 'error', 'not_open'); end if;
  if exists (select 1 from order_feedback where order_id = o.id) then return json_build_object('ok', false, 'error', 'already_submitted'); end if;
  for k in select jsonb_object_keys(coalesce(p_payload->'ratings','{}'::jsonb)) loop
    v := (p_payload->'ratings'->>k)::numeric;
    if v between 1 and 5 and k ~ '^[a-z_]{1,40}$' then r := r || jsonb_build_object(k, v); end if;
  end loop;
  if r = '{}'::jsonb then return json_build_object('ok', false, 'error', 'no_ratings'); end if;
  insert into order_feedback (order_id, ratings, delivery_timing, would_reorder, issues, comments, respondent_name)
  values (o.id, r, left(p_payload->>'delivery_timing', 40), left(p_payload->>'would_reorder', 20),
          nullif(left(p_payload->>'issues', 1500), ''), nullif(left(p_payload->>'comments', 1500), ''),
          nullif(left(p_payload->>'respondent_name', 120), ''));
  return json_build_object('ok', true);
end $$;
grant execute on function public_feedback_status(text, text) to anon, authenticated;
grant execute on function public_feedback_submit(text, text, jsonb) to anon, authenticated;

do $$ begin alter publication supabase_realtime add table order_delay_rca; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table order_feedback; exception when others then null; end $$;
-- v35: access changes, invoice balances, inactive employees, resource allocation access,
-- inventory prices + materials issued to orders, and the actual order cost.
-- Run after migration_38.sql. Safe to re-run.

-- ================= 1. Access control =================
-- Finance-admin = Admin only (HR is no longer a finance user).
create or replace function is_finance_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin')
$$;

do $$
declare r record;
begin
  -- invoices: Admin only (GM and HR lose access; previously any signed-in user could read them)
  for r in select policyname from pg_policies where schemaname='public' and tablename='invoices' loop
    execute format('drop policy %I on invoices', r.policyname);
  end loop;
  create policy "invoices_finance_admin" on invoices for all using (is_finance_admin()) with check (is_finance_admin());

  -- other financial tables: Admin only
  for r in select tablename, policyname from pg_policies where schemaname='public'
           and tablename in ('investors','investments','order_finance','loans','loan_payments','order_payments') loop
    execute format('drop policy %I on %I', r.policyname, r.tablename);
  end loop;
  create policy "investors_finance_admin" on investors for all using (is_finance_admin()) with check (is_finance_admin());
  create policy "investments_finance_admin" on investments for all using (is_finance_admin()) with check (is_finance_admin());
  create policy "order_finance_finance_admin" on order_finance for all using (is_finance_admin()) with check (is_finance_admin());
  create policy "loans_finance_admin" on loans for all using (is_finance_admin()) with check (is_finance_admin());
  create policy "loan_payments_finance_admin" on loan_payments for all using (is_finance_admin()) with check (is_finance_admin());
  create policy "order_payments_finance_admin" on order_payments for all using (is_finance_admin()) with check (is_finance_admin());

  -- inventory: everyone signed in can read; only Admin / HR can edit (GM and PM are view-only)
  for r in select tablename, policyname from pg_policies where schemaname='public'
           and tablename in ('inventory_machines','inventory_fabric','inventory_items','inventory_spare_parts')
           and cmd <> 'SELECT' loop
    execute format('drop policy %I on %I', r.policyname, r.tablename);
  end loop;
  create policy "inv_machines_write" on inventory_machines for all using (is_admin()) with check (is_admin());
  create policy "inv_fabric_write" on inventory_fabric for all using (is_admin()) with check (is_admin());
  create policy "inv_items_write" on inventory_items for all using (is_admin()) with check (is_admin());
  create policy "inv_parts_write" on inventory_spare_parts for all using (is_admin()) with check (is_admin());

  -- manpower allocation (no wages in this table): Team Lead and above can read / allocate
  for r in select policyname from pg_policies where schemaname='public' and tablename='order_labor' loop
    execute format('drop policy %I on order_labor', r.policyname);
  end loop;
  create policy "order_labor_tl_select" on order_labor for select using (is_tl_or_above());
  create policy "order_labor_tl_insert" on order_labor for insert with check (is_tl_or_above());
  create policy "order_labor_tl_update" on order_labor for update using (is_tl_or_above());
  create policy "order_labor_tl_delete" on order_labor for delete using (is_tl_or_above());
end $$;

-- ================= 2. Invoice balance + automatic Paid =================
alter table invoices add column if not exists paid_auto boolean not null default false;

-- Payments logged against an order are applied to its invoices oldest-first. An invoice covered in
-- full becomes Paid; if a payment is later removed, invoices that were auto-marked Paid revert.
create or replace function recompute_invoice_status(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pool numeric; inv record; share numeric;
begin
  if p_order is null then return; end if;
  select coalesce(sum(amount), 0) into pool from order_payments where order_id = p_order;
  for inv in select id, amount, status, paid_auto from invoices
             where linked_order_id = p_order order by issue_date nulls last, created_at, id loop
    share := least(pool, coalesce(inv.amount, 0));
    pool := pool - share;
    if coalesce(inv.amount, 0) > 0 and share >= inv.amount then
      if inv.status <> 'Paid' then update invoices set status = 'Paid', paid_auto = true where id = inv.id; end if;
    elsif inv.paid_auto and inv.status = 'Paid' then
      update invoices set status = 'Unpaid', paid_auto = false where id = inv.id;
    end if;
  end loop;
end $$;

create or replace function trg_payment_invoice_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') then perform recompute_invoice_status(old.order_id); end if;
  if tg_op in ('INSERT','UPDATE') then perform recompute_invoice_status(new.order_id); end if;
  return null;
end $$;
drop trigger if exists payments_sync_invoices on order_payments;
create trigger payments_sync_invoices after insert or update or delete on order_payments
  for each row execute function trg_payment_invoice_sync();

create or replace function trg_invoice_payment_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform recompute_invoice_status(new.linked_order_id);
  return null;
end $$;
drop trigger if exists invoices_sync_payments on invoices;
create trigger invoices_sync_payments after insert or update of amount, linked_order_id on invoices
  for each row execute function trg_invoice_payment_sync();

-- one-off: apply to everything that already exists
do $$ declare o uuid; begin
  for o in select distinct linked_order_id from invoices where linked_order_id is not null loop
    perform recompute_invoice_status(o);
  end loop;
end $$;

-- ================= 3. Inactive employees =================
alter table employees add column if not exists status text not null default 'Active';
alter table employees drop constraint if exists employees_status_check;
alter table employees add constraint employees_status_check check (status in ('Active','Inactive'));
alter table employees add column if not exists inactive_since date;
alter table employees add column if not exists inactive_reason text;
alter table employees add column if not exists reactivated_at date;

-- Anyone with no attendance record at all for 30 days becomes Inactive (people who joined or were
-- re-activated less than 30 days ago are left alone). Run by Admin / HR when they open Employees.
create or replace function deactivate_stale_employees() returns json
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; names text[];
begin
  if not is_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  with moved as (
    update employees e set status = 'Inactive', inactive_since = today,
           inactive_reason = 'No attendance marked for 30 days'
    where e.status = 'Active'
      and greatest(coalesce(e.join_date, date '1900-01-01'), coalesce(e.reactivated_at, date '1900-01-01'),
                   (e.created_at at time zone 'Asia/Kolkata')::date) <= today - 30
      and not exists (select 1 from attendance a where a.employee_id = e.id and a.date > today - 30)
    returning e.name)
  select coalesce(array_agg(name), '{}') into names from moved;
  return json_build_object('ok', true, 'count', coalesce(array_length(names, 1), 0), 'names', names);
end $$;
grant execute on function deactivate_stale_employees() to authenticated;

create or replace function set_employee_active(p_id uuid, p_active boolean) returns json
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not is_admin() then return json_build_object('ok', false, 'error', 'Only HR or Admin can change this'); end if;
  if p_active then
    update employees set status = 'Active', inactive_since = null, inactive_reason = null, reactivated_at = today where id = p_id;
  else
    update employees set status = 'Inactive', inactive_since = today, inactive_reason = 'Made inactive by HR / Admin' where id = p_id;
  end if;
  return json_build_object('ok', true);
end $$;
grant execute on function set_employee_active(uuid, boolean) to authenticated;

-- ================= 4. Prices in inventory + materials issued to orders =================
alter table inventory_fabric add column if not exists price_per_kg numeric;
alter table inventory_fabric add column if not exists price_per_meter numeric;
alter table inventory_items add column if not exists unit_price numeric;
alter table fabric_usage add column if not exists price_per_kg numeric;
alter table fabric_usage add column if not exists price_per_meter numeric;

-- the price in force when the fabric was cut is kept on the usage row
create or replace function snapshot_fabric_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.fabric_id is not null and new.price_per_kg is null and new.price_per_meter is null then
    select f.price_per_kg, f.price_per_meter into new.price_per_kg, new.price_per_meter from inventory_fabric f where f.id = new.fabric_id;
  end if;
  return new;
end $$;
drop trigger if exists fabric_usage_price on fabric_usage;
create trigger fabric_usage_price before insert on fabric_usage for each row execute function snapshot_fabric_price();

create table if not exists order_material_usage (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_id uuid references inventory_items(id) on delete set null,
  item_name text not null,
  category text,
  unit text,
  quantity numeric not null check (quantity > 0),
  unit_price numeric,
  used_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  used_by text,
  notes text,
  returned boolean not null default false,
  created_at timestamptz default now()
);
alter table order_material_usage enable row level security;
drop policy if exists "material_usage_select" on order_material_usage;
create policy "material_usage_select" on order_material_usage for select
  using (is_admin() or is_tl_or_above() or my_role() = 'cutting_master');

create or replace function issue_material_to_order(p_order uuid, p_item uuid, p_qty numeric, p_notes text default null)
returns json language plpgsql security definer set search_path = public as $$
declare it inventory_items%rowtype; who text;
begin
  if not (is_admin() or is_tl_or_above() or my_role() = 'cutting_master') then
    return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  if p_qty is null or p_qty <= 0 then return json_build_object('ok', false, 'error', 'Enter a quantity'); end if;
  select * into it from inventory_items where id = p_item for update;
  if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
  if coalesce(it.quantity, 0) < p_qty then
    return json_build_object('ok', false, 'error', 'Only ' || coalesce(it.quantity, 0) || ' ' || coalesce(it.unit, '') || ' in stock'); end if;
  select name into who from profiles where id = auth.uid();
  update inventory_items set quantity = quantity - p_qty where id = p_item;
  insert into order_material_usage (order_id, item_id, item_name, category, unit, quantity, unit_price, used_by, notes)
  values (p_order, p_item, it.name, it.category, it.unit, p_qty, it.unit_price, who, nullif(p_notes, ''));
  return json_build_object('ok', true);
end $$;
grant execute on function issue_material_to_order(uuid, uuid, numeric, text) to authenticated;

create or replace function return_material_usage(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare u order_material_usage%rowtype;
begin
  if not (is_admin() or is_tl_or_above() or my_role() = 'cutting_master') then
    return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select * into u from order_material_usage where id = p_id for update;
  if not found or u.returned then return json_build_object('ok', false, 'error', 'Nothing to return'); end if;
  if u.item_id is not null then update inventory_items set quantity = quantity + u.quantity where id = u.item_id; end if;
  update order_material_usage set returned = true where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function return_material_usage(uuid) to authenticated;

-- Goods received from a purchase request also set the stock price (weighted average with what is in stock).
create or replace function receive_purchase_request(p_id uuid, p_received_qty numeric, p_notes text, p_inv jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; r purchase_requests%rowtype; v_msg text := 'No inventory posting (category: Other)';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_amt numeric; v_kg numeric; v_m numeric; v_q numeric; f inventory_fabric%rowtype; it inventory_items%rowtype;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select name into v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Request is not approved'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Already received'); end if;
  v_amt := coalesce(r.invoice_amount, r.amount);

  if r.category = 'Fabric' then
    v_kg := coalesce((p_inv->>'kg')::numeric, 0); v_m := coalesce((p_inv->>'meters')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into f from inventory_fabric where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
      update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,
        stock_meters = coalesce(stock_meters,0) + v_m,
        price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
        price_per_meter = case when v_m > 0 and v_kg = 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
      where id = f.id;
    else
      insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
      values (p_inv->>'fabric_type', nullif(p_inv->>'color',''), nullif(p_inv->>'weight_gsm','')::numeric, v_kg, v_m, r.vendor,
              case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end,
              case when v_m > 0 and v_kg = 0 and v_amt > 0 then round(v_amt / v_m, 2) end);
    end if;
    v_msg := 'Fabric +' || coalesce(p_inv->>'kg','0') || ' kg / ' || coalesce(p_inv->>'meters','0') || ' m';

  elsif r.category = 'Accessories' then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into it from inventory_items where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
      update inventory_items set quantity = coalesce(quantity,0) + v_q,
        unit_price = case when v_q > 0 and v_amt > 0 then round((coalesce(it.quantity,0) * coalesce(it.unit_price,0) + v_amt) / (coalesce(it.quantity,0) + v_q), 4) else unit_price end
      where id = it.id;
    else
      insert into inventory_items (category, name, quantity, unit, notes, unit_price)
      values (coalesce(nullif(p_inv->>'category',''),'Accessory'), p_inv->>'name', v_q, coalesce(nullif(p_inv->>'unit',''),'pcs'),
              'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);
    end if;
    v_msg := 'Item +' || coalesce(p_inv->>'quantity','0');

  elsif r.category = 'Machine' then
    insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)
    values (coalesce(nullif(p_inv->>'model',''),'OTHER'), nullif(p_inv->>'model_other',''), p_inv->>'machine_type',
            coalesce((p_inv->>'quantity')::integer,1), 'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Machine +' || coalesce(p_inv->>'quantity','1');

  elsif r.category = 'Spare Parts' then
    insert into inventory_spare_parts (machine_id, part_name, quantity, status, supplier, amount, purchase_date, notes)
    values (nullif(p_inv->>'machine_id','')::uuid, p_inv->>'part_name', coalesce((p_inv->>'quantity')::numeric,1),
            'Purchased', r.vendor, v_amt, coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Spare part +' || coalesce(p_inv->>'quantity','1');
  end if;

  update purchase_requests set received_at = v_today, received_by = v_name, received_qty = p_received_qty,
    received_notes = nullif(p_notes,''), inventory_posted = v_msg where id = p_id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function receive_purchase_request(uuid, numeric, text, jsonb) to authenticated;

-- ================= 5. Actual cost of an order (Admin only) =================
-- fabric used x inventory price + trims/thread/elastic issued x inventory price
-- + expenditures tagged to the order (transport, printing, packing, ...) + manpower.
-- Fabric / accessory purchase requests are NOT added again: they are already priced through the stock used.
create or replace function order_actual_cost(p_order uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare fabric json; mats json; other json; crew json; stocked json;
        t_fabric numeric; t_mats numeric; t_other numeric; t_transport numeric; t_crew numeric; unpriced int;
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;

  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into fabric, t_fabric from (
    select u.created_at::date as cut_date, f.fabric_type, f.color, u.kg_used, u.meters_used,
           coalesce(u.price_per_kg, f.price_per_kg) as price_per_kg, coalesce(u.price_per_meter, f.price_per_meter) as price_per_meter,
           coalesce(u.kg_used,0) * coalesce(u.price_per_kg, f.price_per_kg, 0)
             + coalesce(u.meters_used,0) * coalesce(u.price_per_meter, f.price_per_meter, 0) as cost
    from fabric_usage u left join inventory_fabric f on f.id = u.fabric_id
    where u.order_id = p_order and u.restored = false) x;

  select coalesce(json_agg(x order by x.used_on), '[]'::json), coalesce(sum(x.cost), 0) into mats, t_mats from (
    select m.used_on, m.item_name, m.category, m.unit, m.quantity, m.unit_price, m.quantity * coalesce(m.unit_price, 0) as cost
    from order_material_usage m where m.order_id = p_order and not m.returned) x;

  select coalesce(json_agg(x order by x.expense_date), '[]'::json), coalesce(sum(x.amount), 0),
         coalesce(sum(x.amount) filter (where x.category = 'Transport'), 0) into other, t_other, t_transport from (
    select e.expense_date, e.category, e.item, e.vendor, e.amount from expenditures e
    where e.linked_order_id = p_order and e.category <> 'Salary'
      and not exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x), '[]'::json) into stocked from (
    select e.expense_date, e.item, e.amount from expenditures e
    where e.linked_order_id = p_order
      and exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x order by x.work_date, x.name), '[]'::json), coalesce(sum(x.cost), 0) into crew, t_crew from (
    select e.name, l.work_date,
           round((coalesce(e.base_salary,0) / extract(day from (date_trunc('month', l.work_date) + interval '1 month - 1 day')))
                 / (select count(distinct l2.order_id) from order_labor l2 where l2.employee_id = l.employee_id and l2.work_date = l.work_date), 2) as cost
    from order_labor l join employees e on e.id = l.employee_id where l.order_id = p_order) x;

  select (select count(*) from json_array_elements(fabric) r where coalesce((r->>'cost')::numeric,0) = 0)
       + (select count(*) from json_array_elements(mats) r where coalesce((r->>'unit_price')::numeric,0) = 0) into unpriced;

  return json_build_object('fabric', fabric, 'materials', mats, 'other', other, 'stock_purchases', stocked, 'crew', crew,
    'totals', json_build_object('fabric', t_fabric, 'materials', t_mats, 'other', t_other, 'transport', t_transport, 'manpower', t_crew,
                                'total', t_fabric + t_mats + t_other + t_crew),
    'unpriced_lines', unpriced);
end $$;
grant execute on function order_actual_cost(uuid) to authenticated;

do $$ begin alter publication supabase_realtime add table order_material_usage; exception when others then null; end $$;


-- ===== migration_40.sql (v36: CRM leads, commission) =====
-- v36: CRM & Sales — Lead -> Customer -> Order -> Commission.
-- Run after migration_39.sql. Safe to re-run.

-- ---------------------------------------------------------------- helpers
create or replace function my_employee_id() returns uuid
language sql stable security definer set search_path = public as $$
  select employee_id from profiles where id = auth.uid()
$$;

-- admin / hr / gm / pm : see every lead
create or replace function is_sales_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','hr','gm','pm'))
$$;

-- admin / gm / pm : see every order value and commission (HR has no financial access)
create or replace function is_sales_finance_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','gm','pm'))
$$;

-- ---------------------------------------------------------------- leads
create sequence if not exists lead_seq start 1;

create table if not exists sales_leads (
  id uuid primary key default gen_random_uuid(),
  lead_number text unique default ('LD-' || lpad(nextval('lead_seq')::text, 4, '0')),
  company_name text not null,
  lead_type text not null default 'Other',          -- School, Hospital, Company, Retailer, Other
  contact_person text,
  designation text,
  phone text,
  email text,
  address text,
  salesperson_id uuid references employees(id) on delete set null,
  lead_source text,
  first_visit_date date,
  estimated_value numeric not null default 0,
  quotation_value numeric not null default 0,
  expected_order_date date,
  status text not null default 'New',
  lost_reason text,
  customer_id uuid references sales_customers(id) on delete set null,
  next_followup_date date,
  last_activity_at timestamptz,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
alter table sales_leads drop constraint if exists sales_leads_status_check;
alter table sales_leads add constraint sales_leads_status_check
  check (status in ('New','Contacted','Interested','Quotation Sent','Won','Lost'));
create index if not exists sales_leads_salesperson_idx on sales_leads (salesperson_id);

create table if not exists lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references sales_leads(id) on delete cascade,
  kind text not null default 'Visit',                -- Visit, Call, WhatsApp, Email, Meeting, Quotation, Note
  activity_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  location text,
  contact_person text,
  requirements text,
  notes text,
  quotation_value numeric,
  customer_response text,
  expected_order_date date,
  next_followup_date date,
  logged_by text,
  created_at timestamptz default now()
);
alter table lead_activities drop constraint if exists lead_activities_kind_check;
alter table lead_activities add constraint lead_activities_kind_check
  check (kind in ('Visit','Call','WhatsApp','Email','Meeting','Quotation','Note'));
create index if not exists lead_activities_lead_idx on lead_activities (lead_id, activity_date desc);

-- a new activity keeps the lead's follow-up date / quotation / status up to date
create or replace function lead_activity_roll_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update sales_leads l set
    last_activity_at = now(),
    next_followup_date = case when new.kind = 'Note' then l.next_followup_date else new.next_followup_date end,
    quotation_value = coalesce(new.quotation_value, l.quotation_value),
    expected_order_date = coalesce(new.expected_order_date, l.expected_order_date),
    first_visit_date = coalesce(l.first_visit_date, case when new.kind = 'Visit' then new.activity_date end),
    status = case
      when l.status in ('Won','Lost') then l.status
      when new.kind = 'Quotation' or new.quotation_value is not null then 'Quotation Sent'
      when l.status = 'New' and new.kind <> 'Note' then 'Contacted'
      else l.status end
  where l.id = new.lead_id;
  return null;
end $$;
drop trigger if exists lead_activity_roll_up_trg on lead_activities;
create trigger lead_activity_roll_up_trg after insert on lead_activities
  for each row execute function lead_activity_roll_up();

alter table sales_leads enable row level security;
alter table lead_activities enable row level security;

drop policy if exists "leads_select" on sales_leads;
drop policy if exists "leads_insert" on sales_leads;
drop policy if exists "leads_update" on sales_leads;
drop policy if exists "leads_delete" on sales_leads;
create policy "leads_select" on sales_leads for select using (is_sales_manager() or salesperson_id = my_employee_id() or created_by = auth.uid());
create policy "leads_insert" on sales_leads for insert with check (is_sales_manager() or salesperson_id = my_employee_id());
create policy "leads_update" on sales_leads for update using (is_sales_manager() or salesperson_id = my_employee_id())
  with check (is_sales_manager() or salesperson_id = my_employee_id());
create policy "leads_delete" on sales_leads for delete using (is_sales_manager());

drop policy if exists "lead_act_select" on lead_activities;
drop policy if exists "lead_act_insert" on lead_activities;
drop policy if exists "lead_act_delete" on lead_activities;
create policy "lead_act_select" on lead_activities for select using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy "lead_act_insert" on lead_activities for insert with check (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy "lead_act_delete" on lead_activities for delete using (is_sales_manager());

-- ---------------------------------------------------------------- order <-> salesperson link
-- Kept apart from `orders` (readable by all staff) so order values stay private.
create table if not exists order_sales (
  order_id uuid primary key references orders(id) on delete cascade,
  lead_id uuid references sales_leads(id) on delete set null,
  customer_id uuid references sales_customers(id) on delete set null,
  salesperson_id uuid references employees(id) on delete set null,
  order_value numeric not null default 0,
  created_at timestamptz default now()
);
create index if not exists order_sales_sp_idx on order_sales (salesperson_id);
create index if not exists order_sales_lead_idx on order_sales (lead_id);
alter table order_sales enable row level security;
drop policy if exists "order_sales_select" on order_sales;
create policy "order_sales_select" on order_sales for select using (
  is_sales_finance_viewer() or salesperson_id = my_employee_id());
-- no write policies: written only through convert_lead_to_order() / set_order_sales()

-- ---------------------------------------------------------------- commission
create table if not exists commission_settings (
  id int primary key default 1 check (id = 1),
  threshold numeric not null default 500000,
  rate_pct numeric not null default 1,
  period text not null default 'month',      -- month | quarter | year | all
  basis text not null default 'completed',   -- completed (executed orders only) | confirmed (every confirmed order)
  updated_at timestamptz default now()
);
insert into commission_settings (id) values (1) on conflict do nothing;
alter table commission_settings drop constraint if exists commission_settings_period_check;
alter table commission_settings add constraint commission_settings_period_check check (period in ('month','quarter','year','all'));
alter table commission_settings drop constraint if exists commission_settings_basis_check;
alter table commission_settings add constraint commission_settings_basis_check check (basis in ('completed','confirmed'));
alter table commission_settings enable row level security;
drop policy if exists "comm_settings_select" on commission_settings;
create policy "comm_settings_select" on commission_settings for select using (auth.role() = 'authenticated');

create table if not exists sales_commissions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid unique references orders(id) on delete set null,   -- one commission per order: no duplicate payment
  salesperson_id uuid references employees(id) on delete set null,
  period_key text not null,
  order_number text,
  customer_name text,
  order_value numeric not null default 0,
  rate_pct numeric not null default 1,
  amount numeric not null default 0,
  status text not null default 'Pending',
  approved_by text, approved_at timestamptz,
  paid_by text, paid_at timestamptz,
  note text,
  created_at timestamptz default now()
);
alter table sales_commissions drop constraint if exists sales_commissions_status_check;
alter table sales_commissions add constraint sales_commissions_status_check check (status in ('Pending','Approved','Paid'));
create index if not exists sales_commissions_sp_idx on sales_commissions (salesperson_id, period_key);
alter table sales_commissions enable row level security;
drop policy if exists "sales_comm_select" on sales_commissions;
create policy "sales_comm_select" on sales_commissions for select using (
  is_sales_finance_viewer() or salesperson_id = my_employee_id());

-- paid commission posts to Finance -> Expenditures (category Commission), once
alter table expenditures add column if not exists commission_id uuid references sales_commissions(id) on delete set null;
create unique index if not exists expenditures_commission_id_key on expenditures(commission_id) where commission_id is not null;

-- period bucket (Indian financial year: Apr-Mar)
create or replace function commission_period_key(d date, per text) returns text
language sql immutable as $$
  select case per
    when 'month' then to_char(d, 'YYYY-MM')
    when 'quarter' then 'FY' || (case when extract(month from d) >= 4 then extract(year from d) else extract(year from d) - 1 end)::int
         || '-Q' || (case when extract(month from d) between 4 and 6 then 1 when extract(month from d) between 7 and 9 then 2
                          when extract(month from d) between 10 and 12 then 3 else 4 end)
    when 'year' then 'FY' || (case when extract(month from d) >= 4 then extract(year from d) else extract(year from d) - 1 end)::int
    else 'all' end
$$;

-- Order value used for commission: the agreed order value, else what has been invoiced for it.
create or replace function commission_order_value(p_order uuid, p_value numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p_value, 0), (select sum(amount) from invoices where linked_order_id = p_order), 0)
$$;

-- Recalculate one salesperson's commission rows.
--   * the salesperson's orders in a period are COMBINED (3 x 2 lakh = 6 lakh);
--   * the period total must EXCEED the threshold (5,00,000);
--   * then every order in that period earns rate% (1% of 6 lakh = 6,000).
-- Approved / Paid rows are never changed or removed.
create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp
    and (s.basis = 'confirmed' or o.status in ('Completed','Shipped'));

  -- pending rows that no longer qualify
  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (
            select 1 from _comm_elig e
             where e.order_id = c.order_id and e.val > 0
               and (select sum(val) from _comm_elig x where x.period_key = e.period_key) > s.threshold));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, s.rate_pct, round(e.val * s.rate_pct / 100, 2)
    from _comm_elig e
   where e.val > 0 and (select sum(val) from _comm_elig x where x.period_key = e.period_key) > s.threshold
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

create or replace function refresh_all_commissions() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct salesperson_id from order_sales where salesperson_id is not null loop
    perform refresh_commissions_for(r.salesperson_id);
  end loop;
end $$;
grant execute on function refresh_all_commissions() to authenticated;

create or replace function trg_order_sales_refresh() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') then perform refresh_commissions_for(old.salesperson_id); end if;
  if tg_op in ('INSERT','UPDATE') then perform refresh_commissions_for(new.salesperson_id); end if;
  return null;
end $$;
drop trigger if exists order_sales_refresh on order_sales;
create trigger order_sales_refresh after insert or update or delete on order_sales
  for each row execute function trg_order_sales_refresh();

create or replace function trg_order_status_commission() returns trigger
language plpgsql security definer set search_path = public as $$
declare sp uuid;
begin
  select salesperson_id into sp from order_sales where order_id = new.id;
  if sp is not null then perform refresh_commissions_for(sp); end if;
  return null;
end $$;
drop trigger if exists order_status_commission on orders;
create trigger order_status_commission after update of status, order_date on orders
  for each row execute function trg_order_status_commission();

-- settings (admin only); changing them re-prices pending commissions
create or replace function set_commission_settings(p_threshold numeric, p_rate numeric, p_period text, p_basis text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can change commission rules.'); end if;
  if p_threshold is null or p_threshold < 0 or p_rate is null or p_rate < 0 or p_rate > 100 then
    return jsonb_build_object('ok', false, 'error', 'Check the threshold and rate.');
  end if;
  update commission_settings set threshold = p_threshold, rate_pct = p_rate, period = p_period, basis = p_basis, updated_at = now() where id = 1;
  -- pending rows are rebuilt under the new rule; approved / paid rows stay as they were
  delete from sales_commissions where status = 'Pending';
  perform refresh_all_commissions();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_commission_settings(numeric, numeric, text, text) to authenticated;

-- approve / pay / reopen commission rows (admin only). Paid rows are final.
create or replace function commission_set_status(p_ids uuid[], p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; who text; paid_on date := (now() at time zone 'Asia/Kolkata')::date; sp_name text;
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can approve or pay commission.'); end if;
  if p_status not in ('Pending','Approved','Paid') then return jsonb_build_object('ok', false, 'error', 'Unknown status.'); end if;
  select name into who from profiles where id = auth.uid();
  for r in select * from sales_commissions where id = any(p_ids) for update loop
    if r.status = 'Paid' then continue; end if;                       -- never pay twice / never undo a payment
    if p_status = 'Paid' and r.status <> 'Approved' then continue; end if;   -- must be approved first
    if p_status = 'Approved' and r.status <> 'Pending' then continue; end if;
    if p_status = 'Pending' and r.status <> 'Approved' then continue; end if;
    if p_status = 'Approved' then
      update sales_commissions set status = 'Approved', approved_by = who, approved_at = now(), note = coalesce(p_note, note) where id = r.id;
    elsif p_status = 'Paid' then
      update sales_commissions set status = 'Paid', paid_by = who, paid_at = now(), note = coalesce(p_note, note) where id = r.id;
      select name into sp_name from employees where id = r.salesperson_id;
      insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, commission_id, created_by)
      values ('Commission', 'Sales commission ' || coalesce(r.order_number, '') || ' - ' || coalesce(sp_name, 'salesperson'),
              sp_name, r.amount, paid_on, 'Auto-posted when commission was marked paid (' || r.period_key || ')', r.order_id, r.id, auth.uid())
      on conflict (commission_id) where commission_id is not null do nothing;
    else
      update sales_commissions set status = 'Pending', approved_by = null, approved_at = null where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
grant execute on function commission_set_status(uuid[], text, text) to authenticated;

-- threshold progress: one row per salesperson per period
create or replace function commission_progress() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s commission_settings%rowtype; out jsonb;
begin
  select * into s from commission_settings where id = 1;
  if not (is_sales_finance_viewer() or my_employee_id() is not null) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.period_key desc, t.salesperson_name), '[]'::jsonb) into out from (
    select os.salesperson_id,
           (select name from employees where id = os.salesperson_id) as salesperson_name,
           commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period) as period_key,
           count(*) as orders,
           sum(commission_order_value(o.id, os.order_value)) as confirmed_value,
           sum(case when o.status in ('Completed','Shipped') then commission_order_value(o.id, os.order_value) else 0 end) as executed_value,
           sum(case when s.basis = 'confirmed' or o.status in ('Completed','Shipped') then commission_order_value(o.id, os.order_value) else 0 end) as counted_value,
           s.threshold, s.rate_pct, s.period, s.basis
      from order_sales os join orders o on o.id = os.order_id
     where os.salesperson_id is not null
       and (is_sales_finance_viewer() or os.salesperson_id = my_employee_id())
     group by os.salesperson_id, 3, s.threshold, s.rate_pct, s.period, s.basis
  ) t;
  return out;
end $$;
grant execute on function commission_progress() to authenticated;

-- ---------------------------------------------------------------- link an order to a salesperson / lead
create or replace function set_order_sales(p_order uuid, p_salesperson uuid, p_value numeric, p_lead uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_pm_or_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'gm')) then
    return jsonb_build_object('ok', false, 'error', 'Only Admin, HR, GM or PM can link an order to a salesperson.');
  end if;
  if p_salesperson is null and coalesce(p_value, 0) = 0 and p_lead is null then
    delete from order_sales where order_id = p_order;
    return jsonb_build_object('ok', true);
  end if;
  insert into order_sales (order_id, salesperson_id, order_value, lead_id, customer_id)
  values (p_order, p_salesperson, coalesce(p_value, 0), p_lead, (select customer_id from sales_leads where id = p_lead))
  on conflict (order_id) do update
     set salesperson_id = excluded.salesperson_id, order_value = excluded.order_value,
         lead_id = coalesce(excluded.lead_id, order_sales.lead_id),
         customer_id = coalesce(excluded.customer_id, order_sales.customer_id);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_order_sales(uuid, uuid, numeric, uuid) to authenticated;

-- ---------------------------------------------------------------- convert a lead into customer + order
create or replace function convert_lead_to_order(p_lead uuid, p_items jsonb, p_order_value numeric, p_due_date date, p_order_number text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l sales_leads%rowtype; cid uuid; oid uuid; onum text; n int; today date := (now() at time zone 'Asia/Kolkata')::date; who text;
begin
  select * into l from sales_leads where id = p_lead for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Lead not found.'); end if;
  if not (is_sales_manager() or l.salesperson_id = my_employee_id()) then
    return jsonb_build_object('ok', false, 'error', 'You can only convert your own leads.');
  end if;
  if l.status = 'Lost' then return jsonb_build_object('ok', false, 'error', 'This lead is marked Lost. Re-open it first.'); end if;
  if l.salesperson_id is null then return jsonb_build_object('ok', false, 'error', 'Assign a salesperson to the lead first, so the order and commission are linked to someone.'); end if;
  if coalesce(p_order_value, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter the order value.'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Add at least one item to the order.');
  end if;

  cid := l.customer_id;
  if cid is null then
    insert into sales_customers (name, location, contact_person, contact_number, notes, created_by)
    values (l.company_name, l.address, l.contact_person, l.phone, 'Converted from lead ' || l.lead_number, auth.uid())
    returning id into cid;
  end if;

  if p_order_number is not null and length(trim(p_order_number)) > 0 then
    onum := trim(p_order_number);
    if exists (select 1 from orders where order_number = onum) then return jsonb_build_object('ok', false, 'error', 'Order number ' || onum || ' already exists.'); end if;
  else
    select count(*) + 1 into n from orders;
    loop
      onum := 'ORD-' || lpad(n::text, 4, '0');
      exit when not exists (select 1 from orders where order_number = onum);
      n := n + 1;
    end loop;
  end if;

  insert into orders (order_number, customer_name, items, order_date, due_date, status)
  values (onum, l.company_name, p_items, today, p_due_date, 'Not Started')
  returning id into oid;

  insert into order_sales (order_id, lead_id, customer_id, salesperson_id, order_value)
  values (oid, l.id, cid, l.salesperson_id, p_order_value);

  update sales_leads set status = 'Won', customer_id = cid, lost_reason = null, next_followup_date = null where id = l.id;
  select name into who from profiles where id = auth.uid();
  insert into lead_activities (lead_id, kind, activity_date, notes, quotation_value, logged_by)
  values (l.id, 'Note', today, 'Order confirmed: ' || onum || ' for ' || p_order_value::text, null, who);
  return jsonb_build_object('ok', true, 'order_id', oid, 'order_number', onum, 'customer_id', cid);
end $$;
grant execute on function convert_lead_to_order(uuid, jsonb, numeric, date, text) to authenticated;

-- ---------------------------------------------------------------- order tracking for the CRM
-- Confirmation -> production -> delivery -> invoice -> payment. Amounts only for the admin.
create or replace function sales_order_tracking() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; fin boolean := is_finance_admin();
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_date desc nulls last, t.order_number desc), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.order_date, o.due_date, o.status,
           l.lead_number, os.lead_id, os.salesperson_id, e.name as salesperson_name,
           commission_order_value(o.id, os.order_value) as order_value,
           coalesce((select sum(nullif(i->>'quantity','')::numeric) from jsonb_array_elements(coalesce(o.items,'[]'::jsonb)) i), 0) as ordered_qty,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id), 0) as delivered_qty,
           case when fin then (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) end as invoiced,
           case when fin then (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) end as received,
           case
             when (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) = 0 then 'Not invoiced'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) >= (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) then 'Paid'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) > 0 then 'Part paid'
             else 'Invoiced' end as invoice_state,
           (select status from sales_commissions c where c.order_id = o.id) as commission_status,
           (select amount from sales_commissions c where c.order_id = o.id) as commission_amount
      from order_sales os
      join orders o on o.id = os.order_id
      left join sales_leads l on l.id = os.lead_id
      left join employees e on e.id = os.salesperson_id
     where is_sales_finance_viewer() or os.salesperson_id = my_employee_id()
  ) t;
  return out;
end $$;
grant execute on function sales_order_tracking() to authenticated;

-- the actual-cost report counts commission paid on an order as an order expense automatically
-- (it is an order-linked expenditure), no extra change needed.

-- first run: price any existing links (none yet) — safe no-op
select refresh_all_commissions();

revoke execute on function refresh_commissions_for(uuid) from public, anon, authenticated;
-- v37: new login type "Finance" (Finance & Accounts access). Run after migration_40.sql. Safe to re-run.

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance'));

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'role_invitations'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%intended_role%' loop
    execute format('alter table role_invitations drop constraint %I', c.conname);
  end loop;
end $$;
alter table role_invitations add constraint role_invitations_intended_role_check
  check (intended_role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance'));

-- Admin and Finance: invoices, investors, investments, loans, payments, order costing, actual cost
create or replace function is_finance_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance'))
$$;

-- tables that were guarded by is_admin() (admin + hr): let Finance in as well
drop policy if exists "expenditures_finance_role" on expenditures;
create policy "expenditures_finance_role" on expenditures for all using (my_role() = 'finance') with check (my_role() = 'finance');
drop policy if exists "advances_finance_role" on employee_advances;
create policy "advances_finance_role" on employee_advances for all using (my_role() = 'finance') with check (my_role() = 'finance');
drop policy if exists "claims_finance_select" on expense_claims;
create policy "claims_finance_select" on expense_claims for select using (my_role() = 'finance');

-- the commission RULES stay with the Admin only (paying commission is allowed for Finance)
create or replace function set_commission_settings(p_threshold numeric, p_rate numeric, p_period text, p_basis text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if my_role() <> 'admin' then return jsonb_build_object('ok', false, 'error', 'Only the admin can change commission rules.'); end if;
  if p_threshold is null or p_threshold < 0 or p_rate is null or p_rate < 0 or p_rate > 100 then
    return jsonb_build_object('ok', false, 'error', 'Check the threshold and rate.');
  end if;
  update commission_settings set threshold = p_threshold, rate_pct = p_rate, period = p_period, basis = p_basis, updated_at = now() where id = 1;
  delete from sales_commissions where status = 'Pending';
  perform refresh_all_commissions();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_commission_settings(numeric, numeric, text, text) to authenticated;

-- investor names for the "Funded by" pickers (non-admin users cannot read the investors table directly)
create or replace function investor_names()
returns table (id uuid, name text) language sql security definer set search_path = public stable as $$
  select i.id, i.name from investors i
  where is_gm_pm_or_admin() or my_role() = 'finance' order by i.name;
$$;
grant execute on function investor_names() to authenticated;

-- ===== v38 (migration_42) =====
-- v38: lead -> order -> agreement -> Won flow, purchase approval chain (GM -> Finance -> Admin),
--      best performer of the day, and the "DELETE requires a WHERE clause" fix. Run after migration_41.sql. Safe to re-run.

-- ============ 1. Fix: Supabase blocks DELETE without WHERE (hit when linking an order to a salesperson) ============
create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp
    and (s.basis = 'confirmed' or o.status in ('Completed','Shipped'));

  -- pending rows that no longer qualify
  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (
            select 1 from _comm_elig e
             where e.order_id = c.order_id and e.val > 0
               and (select sum(val) from _comm_elig x where x.period_key = e.period_key) > s.threshold));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, s.rate_pct, round(e.val * s.rate_pct / 100, 2)
    from _comm_elig e
   where e.val > 0 and (select sum(val) from _comm_elig x where x.period_key = e.period_key) > s.threshold
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- ============ 2. Lead -> Order -> Agreement -> Won ============
alter table sales_leads drop constraint if exists sales_leads_status_check;
alter table sales_leads add constraint sales_leads_status_check
  check (status in ('New','Contacted','Interested','Quotation Sent','Order Created','Won','Lost'));

-- the order created from a lead stays linked to it until the customer agrees
alter table orders add column if not exists lead_id uuid references sales_leads(id) on delete set null;
alter table orders add column if not exists sales_order_value numeric;
create index if not exists orders_lead_idx on orders (lead_id);

-- an activity must not pull an 'Order Created' lead back to an earlier stage
create or replace function lead_activity_roll_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update sales_leads l set
    last_activity_at = now(),
    next_followup_date = case when new.kind = 'Note' then l.next_followup_date else new.next_followup_date end,
    quotation_value = coalesce(new.quotation_value, l.quotation_value),
    expected_order_date = coalesce(new.expected_order_date, l.expected_order_date),
    first_visit_date = coalesce(l.first_visit_date, case when new.kind = 'Visit' then new.activity_date end),
    status = case
      when l.status in ('Won','Lost','Order Created') then l.status
      when new.kind = 'Quotation' or new.quotation_value is not null then 'Quotation Sent'
      when l.status = 'New' and new.kind <> 'Note' then 'Contacted'
      else l.status end
  where l.id = new.lead_id;
  return null;
end $$;

-- next number in the Orders module sequence (same rule the Orders screen uses)
create or replace function next_order_number() returns text
language plpgsql stable security definer set search_path = public as $$
declare n int; onum text;
begin
  select count(*) + 1 into n from orders;
  loop
    onum := 'ORD-' || lpad(n::text, 4, '0');
    exit when not exists (select 1 from orders where order_number = onum);
    n := n + 1;
  end loop;
  return onum;
end $$;
grant execute on function next_order_number() to authenticated;

-- Convert: creates the order in Orders (Production Management), linked to the lead. The lead moves to
-- 'Order Created'. It becomes Won, and the order appears in Sales Orders, only when the customer agrees.
create or replace function convert_lead_to_order(p_lead uuid, p_items jsonb, p_order_value numeric, p_due_date date, p_order_number text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l sales_leads%rowtype; oid uuid; onum text; today date := (now() at time zone 'Asia/Kolkata')::date; who text;
begin
  select * into l from sales_leads where id = p_lead for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Lead not found.'); end if;
  if not (is_sales_manager() or l.salesperson_id = my_employee_id()) then
    return jsonb_build_object('ok', false, 'error', 'You can only convert your own leads.');
  end if;
  if l.status = 'Lost' then return jsonb_build_object('ok', false, 'error', 'This lead is marked Lost. Re-open it first.'); end if;
  if l.status not in ('Interested','Quotation Sent','Order Created','Won') then
    return jsonb_build_object('ok', false, 'error', 'Move the lead to Interested before converting it to an order.');
  end if;
  if l.salesperson_id is null then return jsonb_build_object('ok', false, 'error', 'Assign a salesperson to the lead first, so the order and commission are linked to someone.'); end if;
  if coalesce(p_order_value, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter the order value.'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Add at least one item to the order.');
  end if;

  if p_order_number is not null and length(trim(p_order_number)) > 0 then
    onum := trim(p_order_number);
    if exists (select 1 from orders where order_number = onum) then return jsonb_build_object('ok', false, 'error', 'Order number ' || onum || ' already exists.'); end if;
  else
    onum := next_order_number();
  end if;

  insert into orders (order_number, customer_name, items, order_date, due_date, status, lead_id, sales_order_value)
  values (onum, l.company_name, p_items, today, p_due_date, 'Not Started', l.id, p_order_value)
  returning id into oid;

  if l.status <> 'Won' then
    update sales_leads set status = 'Order Created', lost_reason = null, next_followup_date = null where id = l.id;
  end if;
  select name into who from profiles where id = auth.uid();
  insert into lead_activities (lead_id, kind, activity_date, notes, quotation_value, logged_by)
  values (l.id, 'Note', today, 'Order ' || onum || ' created in Orders for ' || p_order_value::text || '. Waiting for the customer to agree.', null, who);
  return jsonb_build_object('ok', true, 'order_id', oid, 'order_number', onum);
end $$;
grant execute on function convert_lead_to_order(uuid, jsonb, numeric, date, text) to authenticated;

-- Open the agreement for the customer (also usable by the lead's salesperson, who cannot edit Orders directly)
create or replace function send_order_agreement(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where id = p_order for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if not (is_pm_or_admin() or my_role() = 'gm' or is_sales_manager()
          or exists (select 1 from sales_leads l where l.id = o.lead_id and l.salesperson_id = my_employee_id())) then
    return jsonb_build_object('ok', false, 'error', 'Not allowed.');
  end if;
  update orders set agreement_status = 'Sent', agreement_sent_at = now(), agreement_responded_at = null,
         agreement_responder = null, agreement_comment = null where id = p_order;
  return jsonb_build_object('ok', true, 'tracking_code', o.tracking_code);
end $$;
grant execute on function send_order_agreement(uuid) to authenticated;

-- Customer answer -> lead status. Agreed: customer is created, the order is added to Sales Orders
-- (commission starts counting) and the lead is Won. Disagreed: noted on the lead, which stays 'Order Created'.
create or replace function trg_order_agreement_lead() returns trigger
language plpgsql security definer set search_path = public as $$
declare l sales_leads%rowtype; cid uuid; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.lead_id is null or new.agreement_status is not distinct from old.agreement_status then return null; end if;
  select * into l from sales_leads where id = new.lead_id for update;
  if not found then return null; end if;

  if new.agreement_status = 'Agreed' then
    cid := l.customer_id;
    if cid is null then
      insert into sales_customers (name, location, contact_person, contact_number, notes, created_by)
      values (l.company_name, l.address, l.contact_person, l.phone, 'From lead ' || l.lead_number, l.created_by)
      returning id into cid;
    end if;
    insert into order_sales (order_id, lead_id, customer_id, salesperson_id, order_value)
    values (new.id, l.id, cid, l.salesperson_id, coalesce(new.sales_order_value, 0))
    on conflict (order_id) do nothing;
    update sales_leads set status = 'Won', customer_id = cid, lost_reason = null, next_followup_date = null where id = l.id;
    insert into lead_activities (lead_id, kind, activity_date, notes, logged_by)
    values (l.id, 'Note', today, 'Customer agreed to order ' || new.order_number || '. Lead won; order added to Sales Orders.', coalesce(new.agreement_responder, 'Customer'));
  elsif new.agreement_status = 'Disagreed' then
    insert into lead_activities (lead_id, kind, activity_date, notes, logged_by)
    values (l.id, 'Note', today, 'Customer did not agree to order ' || new.order_number || coalesce(': ' || new.agreement_comment, '.'), coalesce(new.agreement_responder, 'Customer'));
  end if;
  return null;
end $$;
drop trigger if exists orders_agreement_lead on orders;
create trigger orders_agreement_lead after update of agreement_status on orders
  for each row execute function trg_order_agreement_lead();

-- ============ 3. Purchase requests: GM -> Finance -> Admin ============
alter table purchase_requests add column if not exists finance_approved_by text;
alter table purchase_requests add column if not exists finance_approved_at timestamptz;
-- requests already fully or admin-approved before this change count as Finance-approved
update purchase_requests set finance_approved_by = coalesce(admin_approved_by, 'earlier approval'), finance_approved_at = admin_approved_at
 where admin_approved_at is not null and finance_approved_at is null;

drop policy if exists "pr_select" on purchase_requests;
create policy "pr_select" on purchase_requests for select using (is_gm_pm_or_admin() or my_role() = 'finance');

create or replace function approve_purchase_request(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; r purchase_requests%rowtype; v_exp uuid; v_cat text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Request is already ' || r.status); end if;

  if v_role = 'gm' then
    if r.gm_approved_at is not null then return json_build_object('ok', false, 'error', 'The General Manager has already approved'); end if;
    update purchase_requests set gm_approved_by = v_name, gm_approved_at = now() where id = p_id;
  elsif v_role = 'finance' then
    if r.gm_approved_at is null then return json_build_object('ok', false, 'error', 'The General Manager must approve first'); end if;
    if r.finance_approved_at is not null then return json_build_object('ok', false, 'error', 'Finance has already approved'); end if;
    update purchase_requests set finance_approved_by = v_name, finance_approved_at = now() where id = p_id;
  elsif v_role in ('admin','hr') then
    if r.finance_approved_at is null then return json_build_object('ok', false, 'error', 'Finance must approve before the Admin'); end if;
    if r.admin_approved_at is not null then return json_build_object('ok', false, 'error', 'The Admin has already approved'); end if;
    update purchase_requests set admin_approved_by = v_name, admin_approved_at = now() where id = p_id;
  else
    return json_build_object('ok', false, 'error', 'Only the General Manager, Finance or an Admin can approve');
  end if;

  select * into r from purchase_requests where id = p_id;
  if r.gm_approved_at is not null and r.finance_approved_at is not null and r.admin_approved_at is not null then
    v_cat := case r.category when 'Machine' then 'Machinery' when 'Spare Parts' then 'Maintenance'
                             when 'Fabric' then 'Raw Material' when 'Accessories' then 'Raw Material' else 'Other' end;
    insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, investor_id)
    values (v_cat,
            r.category || ' — ' || r.item || case when r.quantity is not null then ' (' || r.quantity || coalesce(' ' || r.unit, '') || ')' else '' end,
            r.vendor, r.amount, (now() at time zone 'Asia/Kolkata')::date,
            coalesce(r.notes,'') || ' [Purchase request approved by ' || r.gm_approved_by || ', ' || r.finance_approved_by || ' & ' || r.admin_approved_by || ']',
            r.order_id, r.investor_id)
    returning id into v_exp;
    update purchase_requests set status = 'Approved', expenditure_id = v_exp where id = p_id;
  end if;
  return json_build_object('ok', true);
end;
$$;
grant execute on function approve_purchase_request(uuid) to authenticated;

create or replace function reject_purchase_request(p_id uuid, p_reason text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('gm','finance','admin','hr') then
    return json_build_object('ok', false, 'error', 'Only the General Manager, Finance or an Admin can reject');
  end if;
  update purchase_requests set status = 'Rejected', rejected_by = v_name, reject_reason = p_reason
  where id = p_id and status = 'Pending';
  return json_build_object('ok', true);
end;
$$;
grant execute on function reject_purchase_request(uuid, text) to authenticated;

-- ============ 4. Best performer of the day (floor display) ============
-- Top operators by pieces logged in Production -> Output for the day. Callable by anyone signed in,
-- because the floor display is open to every role.
create or replace function best_performer_today(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.pieces desc, x.name) from (
      select e.name, sum(o.quantity) as pieces, count(distinct o.operation) as operations
        from operation_output o join employees e on e.id = o.employee_id
       where o.work_date = d and o.quantity > 0
       group by e.id, e.name
       order by sum(o.quantity) desc, e.name limit 3) x
  ), '[]'::jsonb);
end $$;
grant execute on function best_performer_today(date) to authenticated;

-- ===== v41 (migration_43) =====
-- v41: AI Factory Manager. Run after migration_42.sql. Safe to re-run.

-- Scheduled AI reports (written by the server with the service key; read in the app)
create table if not exists ai_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                       -- morning | midday | evening | weekly | monthly
  title text not null,
  body text not null,
  data jsonb,                               -- structured daily report (evening run)
  audience text not null default 'managers' check (audience in ('managers','admin')),
  report_date date,
  created_at timestamptz default now()
);
alter table ai_reports enable row level security;
drop policy if exists "ai_reports_read" on ai_reports;
create policy "ai_reports_read" on ai_reports for select
  using (my_role() = 'admin' or (audience = 'managers' and my_role() in ('gm','pm')));
drop policy if exists "ai_reports_delete" on ai_reports;
create policy "ai_reports_delete" on ai_reports for delete using (my_role() = 'admin');

-- Numbers allowed to use the AI manager on WhatsApp (digits only, with country code, e.g. 919876543210)
create table if not exists ai_whatsapp_users (
  phone text primary key check (phone ~ '^[0-9]{8,15}$'),
  name text not null,
  role text not null default 'pm' check (role in ('admin','gm','pm')),
  receive_reports boolean not null default false,
  active boolean not null default true,
  created_at timestamptz default now()
);
alter table ai_whatsapp_users enable row level security;
drop policy if exists "ai_whatsapp_users_admin" on ai_whatsapp_users;
create policy "ai_whatsapp_users_admin" on ai_whatsapp_users for all using (my_role() = 'admin') with check (my_role() = 'admin');

create table if not exists ai_whatsapp_log (
  message_id text primary key,
  phone text,
  question text,
  answer text,
  created_at timestamptz default now()
);
alter table ai_whatsapp_log enable row level security;
drop policy if exists "ai_whatsapp_log_admin" on ai_whatsapp_log;
create policy "ai_whatsapp_log_admin" on ai_whatsapp_log for select using (my_role() = 'admin');

-- Versions of two existing functions without the signed-in-user check, callable ONLY with the service key
-- (used by scheduled reports and WhatsApp, where nobody is signed in).
create or replace function order_actual_cost_internal(p_order uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare fabric json; mats json; other json; crew json; stocked json;
        t_fabric numeric; t_mats numeric; t_other numeric; t_transport numeric; t_crew numeric; unpriced int;
begin

  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into fabric, t_fabric from (
    select u.created_at::date as cut_date, f.fabric_type, f.color, u.kg_used, u.meters_used,
           coalesce(u.price_per_kg, f.price_per_kg) as price_per_kg, coalesce(u.price_per_meter, f.price_per_meter) as price_per_meter,
           coalesce(u.kg_used,0) * coalesce(u.price_per_kg, f.price_per_kg, 0)
             + coalesce(u.meters_used,0) * coalesce(u.price_per_meter, f.price_per_meter, 0) as cost
    from fabric_usage u left join inventory_fabric f on f.id = u.fabric_id
    where u.order_id = p_order and u.restored = false) x;

  select coalesce(json_agg(x order by x.used_on), '[]'::json), coalesce(sum(x.cost), 0) into mats, t_mats from (
    select m.used_on, m.item_name, m.category, m.unit, m.quantity, m.unit_price, m.quantity * coalesce(m.unit_price, 0) as cost
    from order_material_usage m where m.order_id = p_order and not m.returned) x;

  select coalesce(json_agg(x order by x.expense_date), '[]'::json), coalesce(sum(x.amount), 0),
         coalesce(sum(x.amount) filter (where x.category = 'Transport'), 0) into other, t_other, t_transport from (
    select e.expense_date, e.category, e.item, e.vendor, e.amount from expenditures e
    where e.linked_order_id = p_order and e.category <> 'Salary'
      and not exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x), '[]'::json) into stocked from (
    select e.expense_date, e.item, e.amount from expenditures e
    where e.linked_order_id = p_order
      and exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x order by x.work_date, x.name), '[]'::json), coalesce(sum(x.cost), 0) into crew, t_crew from (
    select e.name, l.work_date,
           round((coalesce(e.base_salary,0) / extract(day from (date_trunc('month', l.work_date) + interval '1 month - 1 day')))
                 / (select count(distinct l2.order_id) from order_labor l2 where l2.employee_id = l.employee_id and l2.work_date = l.work_date), 2) as cost
    from order_labor l join employees e on e.id = l.employee_id where l.order_id = p_order) x;

  select (select count(*) from json_array_elements(fabric) r where coalesce((r->>'cost')::numeric,0) = 0)
       + (select count(*) from json_array_elements(mats) r where coalesce((r->>'unit_price')::numeric,0) = 0) into unpriced;

  return json_build_object('fabric', fabric, 'materials', mats, 'other', other, 'stock_purchases', stocked, 'crew', crew,
    'totals', json_build_object('fabric', t_fabric, 'materials', t_mats, 'other', t_other, 'transport', t_transport, 'manpower', t_crew,
                                'total', t_fabric + t_mats + t_other + t_crew),
    'unpriced_lines', unpriced);
end $$;
grant execute on function order_actual_cost_internal(uuid) to service_role;
revoke execute on function order_actual_cost_internal(uuid) from public, anon, authenticated;

create or replace function commission_progress_internal() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s commission_settings%rowtype; out jsonb;
begin
  select * into s from commission_settings where id = 1;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.period_key desc, t.salesperson_name), '[]'::jsonb) into out from (
    select os.salesperson_id,
           (select name from employees where id = os.salesperson_id) as salesperson_name,
           commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period) as period_key,
           count(*) as orders,
           sum(commission_order_value(o.id, os.order_value)) as confirmed_value,
           sum(case when o.status in ('Completed','Shipped') then commission_order_value(o.id, os.order_value) else 0 end) as executed_value,
           sum(case when s.basis = 'confirmed' or o.status in ('Completed','Shipped') then commission_order_value(o.id, os.order_value) else 0 end) as counted_value,
           s.threshold, s.rate_pct, s.period, s.basis
      from order_sales os join orders o on o.id = os.order_id
     where os.salesperson_id is not null
       and (is_sales_finance_viewer() or os.salesperson_id = my_employee_id())
     group by os.salesperson_id, 3, s.threshold, s.rate_pct, s.period, s.basis
  ) t;
  return out;
end $$;
grant execute on function commission_progress_internal() to service_role;
revoke execute on function commission_progress_internal() from public, anon, authenticated;
-- migration_44.sql — v47
-- 1. Cutting: reject with a reason and send back to the cutting master, resend, delete
-- 2. Dispatch approval (Production Manager, then General Manager) after quality approval;
--    Shipped -> Completed (delivered to customer)
-- 3. QC role (quality team member)
-- 4. Per-user module access granted by the Admin
-- Run after migration_43.sql. Safe to run twice.

-- ============================================================ 3. QC role
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance','qc'));

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'role_invitations'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%intended_role%' loop
    execute format('alter table role_invitations drop constraint %I', c.conname);
  end loop;
end $$;
alter table role_invitations add constraint role_invitations_intended_role_check
  check (intended_role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance','qc'));

-- QC team members can run inspections just like the Quality Manager
create or replace function is_quality_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role in ('quality_manager','qc'));
$$ language sql security definer stable;

-- ============================================================ 1. Cutting
alter table cutting_entries add column if not exists reject_reason text;
alter table cutting_entries add column if not exists resend_count int not null default 0;

-- Reject (from pending OR approved) with a reason; the cutting master sees it and can resend.
-- The existing on_cutting_rejected trigger puts the fabric back in stock.
create or replace function reject_cutting(p_id uuid, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; v_name text;
begin
  if not is_gm_pm_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Production Manager, General Manager or Admin can reject cutting');
  end if;
  if coalesce(trim(p_reason), '') = '' then
    return json_build_object('ok', false, 'error', 'Write the reason so the cutting master knows what to fix');
  end if;
  select * into e from cutting_entries where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  if e.status = 'Rejected' then return json_build_object('ok', false, 'error', 'Already rejected'); end if;
  if exists (select 1 from jsonb_each_text(coalesce(e.completed_sizes, '{}'::jsonb)) x where coalesce(nullif(x.value, '')::numeric, 0) > 0) then
    return json_build_object('ok', false, 'error', 'Stitching has already been logged against this cutting entry, so it cannot be rejected');
  end if;
  select name into v_name from profiles where id = auth.uid();
  update cutting_entries
     set status = 'Rejected', reject_reason = trim(p_reason), reviewed_by = v_name, reviewed_at = now()
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function reject_cutting(uuid, text) to authenticated;

-- Cutting master corrects a rejected entry and sends it back for approval.
create or replace function resubmit_cutting(
  p_id uuid, p_cut_date date, p_sizes jsonb, p_fabric_id uuid, p_kg numeric, p_meters numeric
) returns json language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; f inventory_fabric%rowtype; v_name text;
begin
  if not (is_cutting_or_admin() or is_gm_pm_or_admin()) then
    return json_build_object('ok', false, 'error', 'Not allowed to resend cutting');
  end if;
  select * into e from cutting_entries where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  if e.status <> 'Rejected' then return json_build_object('ok', false, 'error', 'Only a rejected entry can be resent'); end if;
  if p_fabric_id is null then return json_build_object('ok', false, 'error', 'Select the fabric used'); end if;
  if coalesce(p_kg,0) <= 0 and coalesce(p_meters,0) <= 0 then
    return json_build_object('ok', false, 'error', 'Enter the fabric used (kg or meters)');
  end if;
  if p_sizes is null or p_sizes = '{}'::jsonb then
    return json_build_object('ok', false, 'error', 'Enter the cut quantity for at least one size');
  end if;
  select * into f from inventory_fabric where id = p_fabric_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Fabric not found in inventory'); end if;
  if coalesce(p_kg,0) > coalesce(f.stock_kg,0) then
    return json_build_object('ok', false, 'error', 'Only ' || coalesce(f.stock_kg,0) || ' kg available for this fabric');
  end if;
  if coalesce(p_meters,0) > coalesce(f.stock_meters,0) then
    return json_build_object('ok', false, 'error', 'Only ' || coalesce(f.stock_meters,0) || ' m available for this fabric');
  end if;
  select name into v_name from profiles where id = auth.uid();

  update inventory_fabric
     set stock_kg = coalesce(stock_kg,0) - coalesce(p_kg,0),
         stock_meters = coalesce(stock_meters,0) - coalesce(p_meters,0)
   where id = p_fabric_id;
  insert into fabric_usage (fabric_id, order_id, cutting_entry_id, kg_used, meters_used, used_by)
  values (p_fabric_id, e.order_id, e.id, coalesce(p_kg,0), coalesce(p_meters,0), v_name);

  update cutting_entries
     set status = 'Submitted', cut_date = coalesce(p_cut_date, cut_date), sizes = p_sizes,
         fabric_id = p_fabric_id, fabric_kg_used = coalesce(p_kg,0), fabric_meters_used = coalesce(p_meters,0),
         completed_sizes = '{}'::jsonb, reviewed_by = null, reviewed_at = null,
         resend_count = resend_count + 1
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function resubmit_cutting(uuid, date, jsonb, uuid, numeric, numeric) to authenticated;

-- Delete a cutting entry. Fabric that is still deducted goes back into stock first.
-- Admin / HR / GM / PM can delete any entry; a cutting master only their own entry that has not been approved.
create or replace function delete_cutting_entry(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; v_name text;
begin
  select * into e from cutting_entries where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  select name into v_name from profiles where id = auth.uid();
  if not (is_gm_pm_or_admin()
          or (my_role() = 'cutting_master' and e.status in ('Submitted','Rejected') and e.submitted_by is not distinct from v_name)) then
    return json_build_object('ok', false, 'error', 'You cannot delete this cutting entry');
  end if;
  update inventory_fabric f
     set stock_kg = coalesce(f.stock_kg,0) + u.kg_used,
         stock_meters = coalesce(f.stock_meters,0) + u.meters_used
    from fabric_usage u
   where u.cutting_entry_id = p_id and u.restored = false and f.id = u.fabric_id;
  delete from cutting_entries where id = p_id;   -- fabric_usage rows cascade
  return json_build_object('ok', true);
end $$;
grant execute on function delete_cutting_entry(uuid) to authenticated;

-- ============================================================ 2. Dispatch approval
alter table orders add column if not exists dispatch_status text not null default 'Not requested';
alter table orders drop constraint if exists orders_dispatch_status_check;
alter table orders add constraint orders_dispatch_status_check
  check (dispatch_status in ('Not requested','Pending PM','Pending GM','Approved','Rejected'));
alter table orders add column if not exists dispatch_pm_by text;
alter table orders add column if not exists dispatch_pm_at timestamptz;
alter table orders add column if not exists dispatch_gm_by text;
alter table orders add column if not exists dispatch_gm_at timestamptz;
alter table orders add column if not exists dispatch_note text;

-- Orders that already shipped / were completed / already have deliveries are treated as approved.
update orders set dispatch_status = 'Approved'
 where dispatch_status = 'Not requested'
   and (status in ('Shipped','Completed') or exists (select 1 from order_deliveries d where d.order_id = orders.id));
-- Orders already passed by quality but not yet dispatched now wait for the PM.
update orders set dispatch_status = 'Pending PM'
 where dispatch_status = 'Not requested' and quality_status = 'Approved';

-- Quality approval opens the dispatch approval; losing quality approval closes it.
create or replace function sync_dispatch_on_quality()
returns trigger language plpgsql as $$
begin
  if new.quality_status = 'Approved' and old.quality_status is distinct from 'Approved'
     and new.dispatch_status in ('Not requested','Rejected') then
    new.dispatch_status := 'Pending PM';
    new.dispatch_pm_by := null; new.dispatch_pm_at := null;
    new.dispatch_gm_by := null; new.dispatch_gm_at := null;
    new.dispatch_note := null;
  elsif new.quality_status <> 'Approved' and new.status not in ('Shipped','Completed')
        and new.dispatch_status in ('Pending PM','Pending GM','Approved') then
    new.dispatch_status := 'Not requested';
  end if;
  return new;
end $$;
drop trigger if exists orders_sync_dispatch on orders;
create trigger orders_sync_dispatch before update of quality_status on orders
  for each row execute procedure sync_dispatch_on_quality();

-- PM approves first, then GM. Admin can act at either step. A rejection sends the order back to quality.
create or replace function approve_dispatch(p_order_id uuid, p_decision text, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r text; v_name text;
begin
  r := my_role();
  if r not in ('pm','gm','admin') then
    return json_build_object('ok', false, 'error', 'Only the Production Manager and General Manager approve dispatch');
  end if;
  if p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid decision'); end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.quality_status <> 'Approved' then return json_build_object('ok', false, 'error', 'The order has not passed quality inspection'); end if;
  select name into v_name from profiles where id = auth.uid();

  if o.dispatch_status = 'Pending PM' then
    if r not in ('pm','admin') then return json_build_object('ok', false, 'error', 'Waiting for the Production Manager to approve first'); end if;
  elsif o.dispatch_status = 'Pending GM' then
    if r not in ('gm','admin') then return json_build_object('ok', false, 'error', 'Waiting for the General Manager'); end if;
  else
    return json_build_object('ok', false, 'error', 'This order is not waiting for dispatch approval');
  end if;

  if p_decision = 'Rejected' then
    if coalesce(trim(p_note), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
    update orders set dispatch_status = 'Rejected', dispatch_note = trim(p_note),
           quality_status = 'Not inspected', quality_approved_at = null, quality_approved_by = null
     where id = p_order_id;
  elsif o.dispatch_status = 'Pending PM' then
    update orders set dispatch_status = 'Pending GM', dispatch_pm_by = v_name, dispatch_pm_at = now(), dispatch_note = null
     where id = p_order_id;
  else
    update orders set dispatch_status = 'Approved', dispatch_gm_by = v_name, dispatch_gm_at = now(), dispatch_note = null
     where id = p_order_id;
  end if;
  return json_build_object('ok', true);
end $$;
grant execute on function approve_dispatch(uuid, text, text) to authenticated;

-- Gates: Shipped needs quality + dispatch approval; Completed (delivered) is only reachable from Shipped.
create or replace function block_ship_without_quality()
returns trigger language plpgsql as $$
begin
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    if new.quality_status <> 'Approved' then
      raise exception 'Quality approval is required before this order can be shipped';
    end if;
    if new.dispatch_status <> 'Approved' then
      raise exception 'Dispatch approval (Production Manager, then General Manager) is required before this order can be shipped';
    end if;
  end if;
  if new.status = 'Completed' and old.status is distinct from 'Completed' and old.status <> 'Shipped' then
    raise exception 'The order must be Shipped before it can be marked Completed (delivered to the customer)';
  end if;
  return new;
end $$;

create or replace function block_delivery_without_quality()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from orders where id = new.order_id and quality_status = 'Approved') then
    raise exception 'Quality approval is required before goods are dispatched for this order';
  end if;
  if not exists (select 1 from orders where id = new.order_id and dispatch_status = 'Approved') then
    raise exception 'Dispatch approval (Production Manager, then General Manager) is required before goods are dispatched';
  end if;
  return new;
end $$;

-- ============================================================ 4. Module access granted by the Admin
create table if not exists user_module_access (
  user_id uuid primary key references profiles(id) on delete cascade,
  modules text[] not null default '{}',
  updated_by text,
  updated_at timestamptz default now()
);
alter table user_module_access enable row level security;
drop policy if exists "uma_select" on user_module_access;
drop policy if exists "uma_admin_write" on user_module_access;
-- everyone reads their own row; the Admin reads all
create policy "uma_select" on user_module_access for select
  using (user_id = auth.uid() or my_role() = 'admin');
-- only the Admin (not HR) writes
create policy "uma_admin_write" on user_module_access for all
  using (my_role() = 'admin') with check (my_role() = 'admin');

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='user_module_access') then
    alter publication supabase_realtime add table user_module_access;
  end if;
end $$;
-- migration_45.sql — v48: day-by-day stitching history per cutting entry. Run after migration_44.sql. Safe to run twice.
create table if not exists cutting_stitch_log (
  id uuid primary key default gen_random_uuid(),
  cutting_entry_id uuid not null references cutting_entries(id) on delete cascade,
  log_date date not null,
  sizes jsonb not null default '{}',      -- pieces stitched on THIS day, per size
  note text,
  logged_by text,
  created_at timestamptz default now()
);
create index if not exists cutting_stitch_log_entry_idx on cutting_stitch_log(cutting_entry_id, log_date);
alter table cutting_stitch_log enable row level security;
drop policy if exists "csl_select" on cutting_stitch_log;
create policy "csl_select" on cutting_stitch_log for select using (auth.role() = 'authenticated');
-- no direct writes: everything goes through the functions below

-- Totals shown on the cutting card (completed_sizes) are always the sum of the daily rows.
create or replace function recompute_stitched(p_entry uuid) returns void
language sql security definer set search_path = public as $$
  update cutting_entries set completed_sizes = coalesce((
    select jsonb_object_agg(k, t) from (
      select e.key k, sum(e.value::numeric) t
      from cutting_stitch_log l, jsonb_each_text(l.sizes) e
      where l.cutting_entry_id = p_entry group by e.key
    ) x), '{}'::jsonb)
  where id = p_entry;
$$;

-- Add one day's stitching. Can be called again on later days; the totals keep adding up.
create or replace function log_stitching(p_entry uuid, p_date date, p_sizes jsonb, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; k text; v numeric; cur numeric; v_name text; v_clean jsonb := '{}'::jsonb;
begin
  if not is_gm_pm_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Production Manager, General Manager or Admin can log stitching');
  end if;
  select * into e from cutting_entries where id = p_entry for update;
  if not found then return json_build_object('ok', false, 'error', 'Cutting entry not found'); end if;
  if e.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Stitching can only be logged on an approved cutting entry'); end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then
    return json_build_object('ok', false, 'error', 'Choose today or an earlier date');
  end if;
  for k, v in select key, nullif(value, '')::numeric from jsonb_each_text(coalesce(p_sizes, '{}'::jsonb)) loop
    if coalesce(v, 0) <= 0 then continue; end if;
    if not (e.sizes ? k) then return json_build_object('ok', false, 'error', 'Size ' || k || ' is not part of this cutting entry'); end if;
    cur := coalesce(nullif(e.completed_sizes->>k, '')::numeric, 0);
    if cur + v > (e.sizes->>k)::numeric then
      return json_build_object('ok', false, 'error', 'Size ' || k || ': ' || (cur + v) || ' stitched would exceed the ' || (e.sizes->>k) || ' cut');
    end if;
    v_clean := v_clean || jsonb_build_object(k, v);
  end loop;
  if v_clean = '{}'::jsonb then return json_build_object('ok', false, 'error', 'Enter the pieces stitched for at least one size'); end if;
  select name into v_name from profiles where id = auth.uid();
  insert into cutting_stitch_log (cutting_entry_id, log_date, sizes, note, logged_by)
  values (p_entry, p_date, v_clean, nullif(trim(coalesce(p_note, '')), ''), v_name);
  perform recompute_stitched(p_entry);
  return json_build_object('ok', true);
end $$;
grant execute on function log_stitching(uuid, date, jsonb, text) to authenticated;

-- Remove a mistaken daily row; the totals are recalculated.
create or replace function delete_stitch_log(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_entry uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select cutting_entry_id into v_entry from cutting_stitch_log where id = p_id;
  if v_entry is null then return json_build_object('ok', false, 'error', 'Row not found'); end if;
  delete from cutting_stitch_log where id = p_id;
  perform recompute_stitched(v_entry);
  return json_build_object('ok', true);
end $$;
grant execute on function delete_stitch_log(uuid) to authenticated;

-- Keep what was already logged: one opening row per entry that has totals but no history yet.
insert into cutting_stitch_log (cutting_entry_id, log_date, sizes, note, logged_by)
select c.id, coalesce(c.reviewed_at::date, c.cut_date),
       (select jsonb_object_agg(x.key, x.value::numeric) from jsonb_each_text(c.completed_sizes) x where coalesce(nullif(x.value,'')::numeric,0) > 0),
       'Total logged before daily history was added', 'System'
from cutting_entries c
where c.completed_sizes <> '{}'::jsonb
  and exists (select 1 from jsonb_each_text(c.completed_sizes) x where coalesce(nullif(x.value,'')::numeric,0) > 0)
  and not exists (select 1 from cutting_stitch_log l where l.cutting_entry_id = c.id);

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='cutting_stitch_log') then
    alter publication supabase_realtime add table cutting_stitch_log;
  end if;
end $$;
-- migration_46.sql — v49 (offer-letter type, duplicate-expenditure review, alerts). Run after migration_45.sql. Safe to run twice.
alter table offer_letters add column if not exists letter_type text not null default 'staff';

-- ===== Duplicate expenditures: a Finance / Admin reviewer can mark an entry as genuine =====
alter table expenditures add column if not exists dup_cleared_at timestamptz;
alter table expenditures add column if not exists dup_cleared_by text;

-- If the fields that decide "duplicate" are edited afterwards, the entry must be reviewed again.
create or replace function reset_dup_review() returns trigger language plpgsql as $$
begin
  if (new.amount, new.expense_date, new.category, coalesce(new.vendor,''), coalesce(new.item,''))
     is distinct from (old.amount, old.expense_date, old.category, coalesce(old.vendor,''), coalesce(old.item,'')) then
    new.dup_cleared_at := null; new.dup_cleared_by := null;
  end if;
  return new;
end $$;
drop trigger if exists expenditures_reset_dup on expenditures;
create trigger expenditures_reset_dup before update on expenditures
  for each row execute procedure reset_dup_review();

-- ===== Alerts & escalations (Production Manager, General Manager, Admin) =====
alter table order_finance add column if not exists approved_estimate numeric default 0;   -- approved cost estimate for the order

create table if not exists alert_settings (
  id int primary key default 1 check (id = 1),
  defect_limit_pct numeric not null default 5,        -- approved defect limit (% of inspected pieces)
  cost_overrun_pct numeric not null default 0,        -- tolerance above the approved estimate
  target_shortfall_pct numeric not null default 20,   -- how far below the pro-rated daily target before alerting
  low_stock_qty numeric not null default 20,          -- accessories at or below this are "insufficient"
  escalate_after_hours numeric not null default 24,   -- an alert still open after this is shown as ESCALATED
  updated_by text,
  updated_at timestamptz default now()
);
insert into alert_settings (id) values (1) on conflict do nothing;
alter table alert_settings enable row level security;
drop policy if exists "alert_settings_select" on alert_settings;
drop policy if exists "alert_settings_admin_write" on alert_settings;
create policy "alert_settings_select" on alert_settings for select using (my_role() in ('admin','gm','pm'));
create policy "alert_settings_admin_write" on alert_settings for all using (my_role() = 'admin') with check (my_role() = 'admin');

-- Remembers when each alert first appeared so that old, unresolved ones can be escalated.
create table if not exists alert_state (
  key text primary key,
  kind text not null,
  severity text not null,
  message text not null,
  order_number text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table alert_state enable row level security;
drop policy if exists "alert_state_select" on alert_state;
create policy "alert_state_select" on alert_state for select using (my_role() in ('admin','gm','pm'));

-- Every alert is computed live from the current data, so it clears itself once the problem is fixed.
create or replace function factory_alerts() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  s alert_settings%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_clock numeric := extract(hour from (now() at time zone 'Asia/Kolkata')) + extract(minute from (now() at time zone 'Asia/Kolkata')) / 60.0;
  v_frac numeric;
  v_dow int := extract(dow from (now() at time zone 'Asia/Kolkata'));
  v_cur jsonb;
  v_need numeric; v_stock numeric; v_global numeric;
begin
  if coalesce(my_role(), '') not in ('admin','gm','pm') then return '[]'::jsonb; end if;
  select * into s from alert_settings where id = 1;
  v_frac := greatest(0, least(1, (v_clock - 9) / 9.0));   -- share of the 9:00-18:00 shift that has passed

  -- fabric needed for the next working day (daily target, else recent pace, capped at pieces left) vs stock
  select coalesce(sum(cp.k), 0) / nullif(coalesce(sum(cp.p), 0), 0) into v_global from (
    select sum(c.fabric_kg_used) k, sum((select coalesce(sum(x.value::numeric), 0) from jsonb_each_text(c.sizes) x)) p
    from cutting_entries c where c.status = 'Approved') cp;
  select coalesce(sum(least(plan, remaining) * coalesce(rate, v_global, 0)), 0) into v_need from (
    select
      greatest(o.qty - coalesce(pr.done, 0), 0) as remaining,
      case when coalesce(o.daily_target, 0) > 0 then o.daily_target
           when coalesce(pr.days14, 0) > 0 then pr.q14 / pr.days14 else 0 end as plan,
      (select sum(c.fabric_kg_used) / nullif(sum((select coalesce(sum(x.value::numeric), 0) from jsonb_each_text(c.sizes) x)), 0)
         from cutting_entries c where c.order_id = o.id and c.status = 'Approved') as rate
    from (select oo.*, (select coalesce(sum((i->>'quantity')::numeric), 0) from jsonb_array_elements(coalesce(oo.items, '[]'::jsonb)) i) qty
          from orders oo where oo.status not in ('Shipped','Completed')) o
    left join (select order_id, sum(quantity) done,
                      sum(quantity) filter (where date >= v_today - 13) q14,
                      count(distinct date) filter (where date >= v_today - 13 and quantity > 0) days14
               from order_progress group by order_id) pr on pr.order_id = o.id) t;
  select coalesce(sum(stock_kg), 0) into v_stock from inventory_fabric;

  select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) into v_cur from (
    with ord as (
      select o.id, o.order_number, o.customer_name, o.due_date, o.status, coalesce(o.daily_target, 0) target,
             (select coalesce(sum((i->>'quantity')::numeric), 0) from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) i) qty
      from orders o where o.status not in ('Shipped','Completed')),
    pr as (select order_id, sum(quantity) done,
                  sum(quantity) filter (where date = v_today) today_done,
                  sum(quantity) filter (where date >= v_today - 13) q14,
                  count(distinct date) filter (where date >= v_today - 13 and quantity > 0) days14
           from order_progress group by order_id),
    m as (select ord.*, coalesce(pr.done, 0) done, coalesce(pr.today_done, 0) today_done,
                 greatest(ord.qty - coalesce(pr.done, 0), 0) remaining,
                 case when ord.target > 0 then ord.target when coalesce(pr.days14, 0) > 0 then pr.q14 / pr.days14 else 0 end rate
          from ord left join pr on pr.order_id = ord.id)

    -- 1. delivery date at risk
    select 'delivery:' || id as key, 'delivery' as kind, 'critical' as severity, order_number,
           order_number || ' (' || coalesce(customer_name, '') || ') is ' || (v_today - due_date) || ' day(s) past its delivery date of ' || due_date || ' and is not shipped yet.' as message
    from m where due_date is not null and due_date < v_today
    union all
    select 'delivery:' || id, 'delivery', 'high', order_number,
           order_number || ' (' || coalesce(customer_name, '') || ') is likely to miss its delivery date ' || due_date || ': ' || round(remaining) || ' pcs left, '
           || case when rate > 0 then 'needs about ' || ceil(remaining / rate) || ' working day(s) at ' || round(rate) || ' pcs/day' else 'no production pace yet' end
           || ', ' || (due_date - v_today) || ' day(s) left.'
    from m where due_date is not null and due_date >= v_today and remaining > 0
      and ((rate > 0 and ceil(remaining / rate) > floor((due_date - v_today) * 6 / 7.0))
           or (rate = 0 and due_date - v_today <= 3 and status = 'Not Started'))

    -- 2. production below planned target (checked once half the shift has passed; not on Sundays)
    union all
    select 'target:' || id, 'target', 'high', order_number,
           order_number || ': ' || round(today_done) || ' pcs done today against a daily target of ' || round(target) || ' (about ' || round(target * v_frac) || ' expected by now).'
    from m where v_dow <> 0 and v_frac >= 0.5 and target > 0 and status in ('Cutting','Stitching','Finishing','Ironing')
      and today_done < target * v_frac * (1 - s.target_shortfall_pct / 100.0)

    -- 3a. fabric short for tomorrow's plan
    union all
    select 'fabric', 'material', 'high', null,
           'Fabric may be insufficient: the next working day needs about ' || round(v_need, 1) || ' kg but only ' || round(v_stock, 1) || ' kg is in stock (short by ' || round(v_need - v_stock, 1) || ' kg).'
    where v_need > v_stock and v_need > 0

    -- 3b. accessories at or below the limit
    union all
    select 'accessories', 'material', 'high', null,
           'Accessories running low (at or below ' || s.low_stock_qty || '): ' ||
           (select string_agg(name || ' (' || quantity || ' ' || coalesce(unit, 'pcs') || ')', ', ' order by quantity)
              from (select * from inventory_items where quantity <= s.low_stock_qty order by quantity limit 6) z) || '.'
    where exists (select 1 from inventory_items where quantity <= s.low_stock_qty)

    -- 4. quality defects above the approved limit (latest inspection that recorded a sample)
    union all
    select 'quality:' || o.id, 'quality', 'critical', o.order_number,
           o.order_number || ': defect rate ' || round(li.defective_qty / li.inspected_qty * 100, 1) || '% (' || li.defective_qty || ' of ' || li.inspected_qty
           || ' inspected) is above the approved limit of ' || s.defect_limit_pct || '%.'
    from ord o
    join lateral (select qi.inspected_qty, qi.defective_qty from quality_inspections qi
                  where qi.order_id = o.id and coalesce(qi.inspected_qty, 0) > 0
                  order by qi.created_at desc limit 1) li on true
    where li.defective_qty / li.inspected_qty * 100 > s.defect_limit_pct

    -- 5. machine breakdown while orders are in production
    union all
    select 'machines', 'machine',
           case when down * 5 >= total then 'critical' else 'high' end, null,
           'Machine breakdown: ' || down || ' of ' || total || ' machine(s) are not running (' || detail || '), while '
           || (select count(*) from ord where status in ('Cutting','Stitching','Finishing','Ironing')) || ' order(s) are in production.'
    from (select coalesce(sum(quantity) filter (where working_condition in ('Under repair','Not working')), 0) down,
                 coalesce(sum(quantity), 0) total,
                 string_agg(coalesce(nullif(model_other, ''), model) || ' ' || machine_type || ' ×' || quantity || ' ' || working_condition, '; ')
                   filter (where working_condition in ('Under repair','Not working')) detail
          from inventory_machines) mm
    where down > 0 and exists (select 1 from ord where status in ('Cutting','Stitching','Finishing','Ironing'))

    -- 6. actual cost above the approved estimate
    union all
    select 'cost:' || o.id, 'cost', 'critical', o.order_number,
           o.order_number || ': actual cost ₹' || round(c.actual) || ' is above the approved estimate of ₹' || round(f.approved_estimate)
           || ' (+' || round((c.actual - f.approved_estimate) / f.approved_estimate * 100, 1) || '%).'
    from ord o
    join order_finance f on f.order_id = o.id and coalesce(f.approved_estimate, 0) > 0
    cross join lateral (select coalesce((order_actual_cost_internal(o.id)->'totals'->>'total')::numeric, 0) actual) c
    where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)
  ) a;

  -- remember / resolve
  insert into alert_state (key, kind, severity, message, order_number, first_seen_at, last_seen_at, resolved_at)
  select r.key, r.kind, r.severity, r.message, r.order_number, now(), now(), null
  from jsonb_to_recordset(v_cur) as r(key text, kind text, severity text, message text, order_number text)
  on conflict (key) do update
    set severity = excluded.severity, message = excluded.message, order_number = excluded.order_number, last_seen_at = now(),
        first_seen_at = case when alert_state.resolved_at is not null then now() else alert_state.first_seen_at end,
        resolved_at = null;
  update alert_state set resolved_at = now()
   where resolved_at is null and key not in (select r.key from jsonb_to_recordset(v_cur) as r(key text));

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', st.key, 'kind', st.kind, 'severity', st.severity, 'message', st.message, 'order_number', st.order_number,
             'first_seen_at', st.first_seen_at,
             'age_hours', round(extract(epoch from (now() - st.first_seen_at)) / 3600.0, 1),
             'escalated', extract(epoch from (now() - st.first_seen_at)) / 3600.0 >= s.escalate_after_hours)
           order by case st.severity when 'critical' then 0 else 1 end, st.first_seen_at)
    from alert_state st
    where st.resolved_at is null and st.key in (select r.key from jsonb_to_recordset(v_cur) as r(key text))), '[]'::jsonb);
end $$;
grant execute on function factory_alerts() to authenticated;
-- v52: Production Manager full access, "Rejected by Customer" status, customer delivery acceptance link,
-- Garment Design & Size Master. Run after migration_46.sql. Safe to re-run.

-- ============================================================ 1. Production Manager: full access in Production Management
create or replace function is_quality_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role in ('quality_manager','qc','pm'));
$$ language sql security definer stable;

create or replace function is_cutting_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role in ('cutting_master','pm'));
$$ language sql security definer stable;

-- ============================================================ 2. Rejected by Customer (Shipped -> Rejected by Customer -> Completed)
alter table orders add column if not exists customer_reject_reason text;
alter table orders add column if not exists customer_rejected_at timestamptz;
alter table orders add column if not exists customer_rejected_by text;

create or replace function block_ship_without_quality()
returns trigger language plpgsql as $$
begin
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    if new.quality_status <> 'Approved' then
      raise exception 'Quality approval is required before this order can be shipped';
    end if;
    if new.dispatch_status <> 'Approved' then
      raise exception 'Dispatch approval (Production Manager, then General Manager) is required before this order can be shipped';
    end if;
  end if;
  if new.status = 'Rejected by Customer' and old.status is distinct from 'Rejected by Customer' then
    if old.status <> 'Shipped' then
      raise exception 'Only a Shipped order can be marked Rejected by Customer';
    end if;
    if auth.uid() is not null and my_role() not in ('admin','gm','pm') then
      raise exception 'Only the Admin, Production Manager or General Manager can mark an order Rejected by Customer';
    end if;
  end if;
  if new.status = 'Completed' and old.status is distinct from 'Completed' and old.status not in ('Shipped','Rejected by Customer') then
    raise exception 'The order must be Shipped before it can be marked Completed (delivered to the customer)';
  end if;
  return new;
end $$;

-- GM cannot update orders directly, so the customer-rejection steps go through these two functions.
create or replace function set_customer_rejection(p_order_id uuid, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_name text;
begin
  if my_role() not in ('admin','gm','pm') then
    return json_build_object('ok', false, 'error', 'Only the Admin, Production Manager or General Manager can mark an order Rejected by Customer');
  end if;
  if length(trim(coalesce(p_reason,''))) < 3 then return json_build_object('ok', false, 'error', 'Write the reason the customer gave'); end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status <> 'Shipped' then return json_build_object('ok', false, 'error', 'Only a Shipped order can be marked Rejected by Customer'); end if;
  select name into v_name from profiles where id = auth.uid();
  update orders set status = 'Rejected by Customer', customer_reject_reason = left(trim(p_reason), 1000),
         customer_rejected_at = now(), customer_rejected_by = v_name
   where id = p_order_id;
  return json_build_object('ok', true);
end $$;

-- After a rejection: goods re-dispatched (back to Shipped) or the customer finally accepted (Completed).
create or replace function resolve_customer_rejection(p_order_id uuid, p_to text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  if my_role() not in ('admin','gm','pm') then
    return json_build_object('ok', false, 'error', 'Only the Admin, Production Manager or General Manager can do this');
  end if;
  if p_to not in ('Shipped','Completed') then return json_build_object('ok', false, 'error', 'Invalid status'); end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status <> 'Rejected by Customer' then return json_build_object('ok', false, 'error', 'This order is not marked Rejected by Customer'); end if;
  update orders set status = p_to where id = p_order_id;
  return json_build_object('ok', true);
end $$;
grant execute on function set_customer_rejection(uuid, text) to authenticated;
grant execute on function resolve_customer_rejection(uuid, text) to authenticated;

-- A rejected order is no longer "in production": keep it out of the alert and dispatch-sync rules.
do $$
declare fn text; oid_ oid; def text;
begin
  foreach fn in array array['factory_alerts','sync_dispatch_on_quality'] loop
    select p.oid into oid_ from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = fn limit 1;
    if oid_ is not null then
      def := pg_get_functiondef(oid_);
      if position('(''Shipped'',''Completed'')' in def) > 0 then
        execute replace(def, '(''Shipped'',''Completed'')', '(''Shipped'',''Completed'',''Rejected by Customer'')');
      end if;
    end if;
  end loop;
end $$;

-- ============================================================ 3. Customer acceptance of dispatched goods
alter table order_deliveries add column if not exists customer_status text not null default 'Pending';
alter table order_deliveries drop constraint if exists order_deliveries_customer_status_check;
alter table order_deliveries add constraint order_deliveries_customer_status_check
  check (customer_status in ('Pending','Accepted','Partly accepted','Rejected'));
alter table order_deliveries add column if not exists accepted_qty numeric not null default 0;
alter table order_deliveries add column if not exists rejected_qty numeric not null default 0;
alter table order_deliveries add column if not exists customer_reason text;
alter table order_deliveries add column if not exists customer_responded_at timestamptz;
alter table order_deliveries add column if not exists customer_responder text;

-- The customer's answer can only be written by the customer's link or reset by Admin/PM/GM.
create or replace function guard_delivery_customer_fields()
returns trigger language plpgsql as $$
declare via_rpc boolean := coalesce(current_setting('tp.cust_rpc', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    new.customer_status := 'Pending'; new.accepted_qty := 0; new.rejected_qty := 0;
    new.customer_reason := null; new.customer_responded_at := null; new.customer_responder := null;
  elsif not via_rpc then
    if (new.customer_status, new.accepted_qty, new.rejected_qty, new.customer_reason, new.customer_responded_at, new.customer_responder)
       is distinct from
       (old.customer_status, old.accepted_qty, old.rejected_qty, old.customer_reason, old.customer_responded_at, old.customer_responder) then
      raise exception 'The customer''s response can only be given from the customer link, or reset by the Admin / Production Manager / General Manager';
    end if;
    if old.customer_status <> 'Pending' and new.quantity is distinct from old.quantity then
      raise exception 'The customer has already answered for this dispatch. Reset the response before changing the quantity.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_delivery_customer on order_deliveries;
create trigger guard_delivery_customer before insert or update on order_deliveries
  for each row execute procedure guard_delivery_customer_fields();

create or replace function reset_delivery_response(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin','gm','pm') then
    return json_build_object('ok', false, 'error', 'Only the Admin, Production Manager or General Manager can reset a customer response');
  end if;
  perform set_config('tp.cust_rpc', '1', true);
  update order_deliveries set customer_status = 'Pending', accepted_qty = 0, rejected_qty = 0,
         customer_reason = null, customer_responded_at = null, customer_responder = null
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function reset_delivery_response(uuid) to authenticated;

create or replace function public_delivery_status(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name, 'status', o.status, 'due_date', o.due_date,
    'items', (select coalesce(json_agg(row_to_json(x)), '[]'::json) from (
        select it->>'description' as description,
               coalesce((it->>'quantity')::numeric, 0) as ordered,
               coalesce((select sum(d.quantity) from order_deliveries d where d.order_id = o.id and d.item_description = it->>'description'), 0) as dispatched,
               coalesce((select sum(d.accepted_qty) from order_deliveries d where d.order_id = o.id and d.item_description = it->>'description'), 0) as accepted,
               coalesce((select sum(d.rejected_qty) from order_deliveries d where d.order_id = o.id and d.item_description = it->>'description'), 0) as rejected,
               coalesce((select sum(d.quantity) from order_deliveries d where d.order_id = o.id and d.item_description = it->>'description' and d.customer_status = 'Pending'), 0) as awaiting
          from jsonb_array_elements(o.items) with ordinality as t(it, n) order by n) x),
    'deliveries', (select coalesce(json_agg(row_to_json(y)), '[]'::json) from (
        select d.id, d.date, d.item_description, d.quantity, d.customer_status, d.accepted_qty, d.rejected_qty,
               d.customer_reason, d.customer_responded_at, d.customer_responder
          from order_deliveries d where d.order_id = o.id order by d.date desc, d.created_at desc) y),
    'payments', (select coalesce(json_agg(row_to_json(z)), '[]'::json) from (
        select p.payment_date, p.amount, p.mode from order_payments p where p.order_id = o.id order by p.payment_date desc, p.created_at desc) z),
    'payments_total', coalesce((select sum(amount) from order_payments where order_id = o.id), 0),
    'invoices', (select coalesce(json_agg(row_to_json(w)), '[]'::json) from (
        select i.invoice_number, i.issue_date, i.amount, i.status from invoices i where i.linked_order_id = o.id order by i.issue_date desc) w)
  );
end $$;

create or replace function public_delivery_respond(p_order_number text, p_tracking_code text, p_delivery_id uuid, p_accepted numeric, p_reason text, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; d order_deliveries%rowtype; v_rej numeric; v_status text;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  select * into d from order_deliveries where id = p_delivery_id and order_id = o.id for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if d.customer_status <> 'Pending' then return json_build_object('ok', false, 'error', 'already_answered'); end if;
  if length(trim(coalesce(p_name,''))) < 2 then return json_build_object('ok', false, 'error', 'name_required'); end if;
  if p_accepted is null or p_accepted < 0 or p_accepted > d.quantity or p_accepted <> floor(p_accepted) then
    return json_build_object('ok', false, 'error', 'bad_quantity');
  end if;
  v_rej := d.quantity - p_accepted;
  if v_rej > 0 and length(trim(coalesce(p_reason,''))) < 3 then return json_build_object('ok', false, 'error', 'reason_required'); end if;
  v_status := case when v_rej = 0 then 'Accepted' when p_accepted = 0 then 'Rejected' else 'Partly accepted' end;
  perform set_config('tp.cust_rpc', '1', true);
  update order_deliveries set customer_status = v_status, accepted_qty = p_accepted, rejected_qty = v_rej,
         customer_reason = nullif(left(trim(coalesce(p_reason,'')), 1000), ''),
         customer_responded_at = now(), customer_responder = left(trim(p_name), 120)
   where id = d.id;
  return json_build_object('ok', true, 'status', v_status, 'accepted', p_accepted, 'rejected', v_rej);
end $$;
grant execute on function public_delivery_status(text, text) to anon, authenticated;
grant execute on function public_delivery_respond(text, text, uuid, numeric, text, text) to anon, authenticated;

-- ============================================================ 4. Garment Design & Size Master
create table if not exists garment_types (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'Dress types',
  name text not null unique,
  models text[] not null default '{}',
  gender text,
  size_prefix text not null unique check (size_prefix ~ '^[A-Z0-9]{1,14}$'),
  sizes text[] not null default '{}',
  start_size text,
  end_size text,
  typical_length text,
  sleeve_type text,
  collar_type text,
  pocket_config text,
  fabric_type text,
  colour text,
  measurements text,
  compliance_note text,
  sku text,
  purchase_price numeric,
  selling_price numeric,
  active boolean not null default true,
  sort_no int not null default 0,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists size_chart_ref (
  letter_size text primary key,
  chest text,
  waist text,
  sort_no int not null default 0
);
create table if not exists size_systems (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  start_size text,
  end_size text,
  sort_no int not null default 0
);
alter table garment_types enable row level security;
alter table size_chart_ref enable row level security;
alter table size_systems enable row level security;
do $$
declare t text;
begin
  foreach t in array array['garment_types','size_chart_ref','size_systems'] loop
    execute format('drop policy if exists "%1$s_select" on %1$s', t);
    execute format('drop policy if exists "%1$s_write" on %1$s', t);
    execute format('create policy "%1$s_select" on %1$s for select using (auth.role() = ''authenticated'')', t);
    execute format('create policy "%1$s_write" on %1$s for all using (is_admin() or my_role() in (''gm'',''pm'')) with check (is_admin() or my_role() in (''gm'',''pm''))', t);
  end loop;
end $$;
do $$ begin alter publication supabase_realtime add table garment_types; exception when others then null; end $$;

insert into garment_types (category, name, models, size_prefix, sizes, start_size, end_size, typical_length, compliance_note, active, sort_no) values
  ('Dress types','Knicker / Shorts',array['Regular','Boxer','Denim','School shorts']::text[],'KNICKER',array['9','10','11','12','13','14','15','16','17','18','19','20','21','22','23','24','25','26']::text[],'9','26',null,null,true,1),
  ('Dress types','Frock',array['Baby frock','A-line','Party wear','Gown','Layered']::text[],'FROCK',array['0–3 M','3–6 M','6–9 M','9–12 M','1 Y','2 Y','3 Y','4 Y','5 Y','6 Y','7 Y','8 Y','9 Y','10 Y','11 Y','12 Y','13 Y','14 Y','15 Y','16 Y']::text[],'0–3 months','16 years',null,null,true,2),
  ('Dress types','Chudidhar',array['Straight cut','Anarkali','Umbrella','Palazzo set']::text[],'CHUD',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,3),
  ('Dress types','T-shirt',array['Round neck','V-neck','Polo','Oversized','Printed']::text[],'T',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,4),
  ('Dress types','Pant / Trouser',array['Formal','Casual','Slim fit','Straight fit','Cargo']::text[],'P',array['28','30','32','34','36','38','40','42','44']::text[],'28','44',null,null,true,5),
  ('Dress types','Skirt',array['Mini','Midi','Maxi','Pleated','Pencil','Circular']::text[],'SKIRT',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,6),
  ('Dress types','Track pant',array['Jogger','Slim fit','Regular','Zipper','Cuffed']::text[],'TRACK',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,7),
  ('Dress types','Coat / Blazer',array['Formal','Slim fit','Double-breasted','Casual blazer']::text[],'COAT',array['34','36','38','40','42','44','46','48','50']::text[],'34','50',null,null,true,8),
  ('Dress types','Safari shirt',array['Half sleeve','Full sleeve','Utility pocket','Formal']::text[],'SAFARISHIRT',array['36','38','40','42','44','46','48','50']::text[],'36','50',null,null,true,9),
  ('Dress types','Safari pant',array['Regular fit','Pleated','Flat front','Cargo style']::text[],'SAFARIPANT',array['28','30','32','34','36','38','40','42','44']::text[],'28','44',null,null,true,10),
  ('Dress types','Shirt',array['Formal','Casual','Checked','Printed','Slim fit']::text[],'SHIRT',array['36','38','40','42','44','46','48','50']::text[],'36','50',null,null,true,11),
  ('Dress types','Jeans',array['Skinny','Slim','Straight','Bootcut','Relaxed']::text[],'JEANS',array['28','30','32','34','36','38','40','42','44']::text[],'28','44',null,null,true,12),
  ('Dress types','Kurti',array['Straight','A-line','Anarkali','Short','Long']::text[],'KURTI',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,13),
  ('Dress types','Salwar',array['Patiala','Straight salwar','Churidar','Dhoti style']::text[],'SALWAR',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,14),
  ('Dress types','Leggings',array['Ankle length','Full length','Capri','Cotton']::text[],'LEGGINGS',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,15),
  ('Dress types','Nightwear',array['Nighty','Pajama set','Night suit','Shorts set']::text[],'NIGHTWEAR',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,16),
  ('Dress types','Innerwear',array['Brief','Boxer','Vest','Camisole']::text[],'INNERWEAR',array['S','M','L','XL','XXL']::text[],'S','XXL',null,null,true,17),
  ('Dress types','Jacket',array['Denim','Bomber','Hoodie jacket','Winter jacket']::text[],'JACKET',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,18),
  ('Dress types','Suit',array['Two-piece','Three-piece','Wedding suit']::text[],'SUIT',array['34','36','38','40','42','44','46','48','50']::text[],'34','50',null,null,true,19),
  ('Dress types','Dhoti',array['Traditional','Readymade','Double border','Silk']::text[],'DHOTI',array['Free size','Custom']::text[],'Dhoti-specific sizing','Dhoti-specific sizing',null,null,true,20),
  ('Medical & hospital','Doctor coat / Doctor dress',array['Classic white coat','Short coat','Long coat','Fitted coat','Mandarin collar','Notched collar']::text[],'DOCTORCOATDO',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL','30–42 inches',null,true,21),
  ('Medical & hospital','Scrub suit',array['V-neck','Round neck','Crossover top','Jogger scrub','Unisex scrub','Surgical scrub']::text[],'SCRUBSUIT',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,'Components: scrub top and scrub pant',true,22),
  ('Medical & hospital','Nurse dress / Nursing uniform',array['Button-front dress','Tunic uniform','Nursing top and pant','Maternity nursing uniform']::text[],'NURSEDRESSNU',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,23),
  ('Medical & hospital','Patient gown',array['Back-open gown','Side-tie gown','Examination gown','Patient nightgown']::text[],'PATIENTGOWN',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,'Adjustable ties can provide a wider fit',true,24),
  ('Medical & hospital','Surgical gown',array['Reusable cotton gown','Sterile surgical gown','Disposable gown','Reinforced surgical gown']::text[],'SURGICALGOWN',array['M','L','XL','XXL','3XL','4XL']::text[],'M','4XL',null,'Manufacturer-specific sizes possible. Sterile and fluid-resistant gowns require appropriately validated materials and construction.',true,25),
  ('Aprons & laboratory','Apron',array['Bib apron','Waist apron','Cross-back apron','Sleeveless apron','Full-length apron','Pocket apron']::text[],'APRON',array['Free size','S','M','L','XL','XXL','Custom']::text[],'Free size','Custom',null,'Hospitals, laboratories, kitchens, salons and factories',true,26),
  ('Aprons & laboratory','Lab coat',array['Short lab coat','Knee-length coat','Long lab coat','Unisex coat','Women''s fitted coat','Men''s coat']::text[],'LABCOAT',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,'Research laboratories, colleges, pharmaceutical companies and testing centres',true,27),
  ('Aprons & laboratory','Chemical safety coat',array['Chemical-resistant coat','Splash-resistant coat','Coated-fabric coat','Disposable protective gown']::text[],'CHEMICALSAFE',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,'Choose the fabric based on the actual chemicals and exposure risks. Manufacturer-specific sizing possible.',true,28),
  ('Aprons & laboratory','Pharmacist coat',array['Half coat','Full coat','Short fitted coat','Unisex pharmacy coat']::text[],'PHARMACISTCO',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,29),
  ('Industrial & safety','Safety coat',array['Reflective coat','High-visibility coat','Industrial coat']::text[],'SAFETYCOAT',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,30),
  ('Industrial & safety','Boiler suit / Coverall',array['Full sleeve','Half sleeve','Zipper','Button-front','Disposable']::text[],'BOILERSUITCO',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,31),
  ('Industrial & safety','Industrial uniform',array['Shirt-pant set','Two-piece uniform','Colour-coded uniform']::text[],'INDUSTRIALUN',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,32),
  ('Industrial & safety','Safety vest',array['Reflective vest','Mesh vest','Multi-pocket vest']::text[],'SAFETYVEST',array['S','M','L','XL','XXL','3XL','4XL','5XL','Adjustable']::text[],'S','5XL; adjustable',null,null,true,33),
  ('Industrial & safety','Flame-resistant coverall',array['Arc-rated','Flame-resistant','Industrial protective']::text[],'FLAMERESISTA',array['Custom']::text[],'Manufacturer-specific','Manufacturer-specific',null,'Flame-resistant, arc-rated, chemical-protective and cleanroom garments are not ordinary coats: material, seams, closures and protective performance must meet the workplace requirement.',true,34),
  ('Industrial & safety','Chemical coverall',array['Splash protection','Disposable','Reusable chemical suit']::text[],'CHEMICALCOVE',array['Custom']::text[],'Manufacturer-specific','Manufacturer-specific',null,'Flame-resistant, arc-rated, chemical-protective and cleanroom garments are not ordinary coats: material, seams, closures and protective performance must meet the workplace requirement.',true,35),
  ('Industrial & safety','Welding apron',array['Leather apron','Split-leg apron','Full-body apron']::text[],'WELDINGAPRON',array['Adjustable','Custom']::text[],'Adjustable','Custom',null,null,true,36),
  ('Industrial & safety','Industrial apron',array['PVC apron','Canvas apron','Coated-fabric apron']::text[],'INDUSTRIALAP',array['Free size','Custom']::text[],'Free size','Custom',null,null,true,37),
  ('Industrial & safety','High-visibility jacket',array['Reflective jacket','Padded safety jacket','Rain jacket']::text[],'HIGHVISIBILI',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,38),
  ('Industrial & safety','Rain suit',array['Jacket and pant set','Hooded suit','PVC rainwear']::text[],'RAINSUIT',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,39),
  ('Industrial & safety','ESD / Antistatic coat',array['Lab coat','ESD jacket','Cleanroom coat']::text[],'ESDANTISTATI',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,40),
  ('Industrial & safety','Cleanroom suit',array['Coverall','Hooded suit','Cleanroom gown']::text[],'CLEANROOMSUI',array['Custom']::text[],'Manufacturer-specific','Manufacturer-specific',null,'Flame-resistant, arc-rated, chemical-protective and cleanroom garments are not ordinary coats: material, seams, closures and protective performance must meet the workplace requirement.',true,41),
  ('Industrial & safety','Dust coat',array['Cotton dust coat','Industrial dust coat','Workshop coat']::text[],'DUSTCOAT',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,42),
  ('Industrial & safety','Security uniform',array['Security shirt','Trouser','Blazer','Winter jacket']::text[],'SECURITYUNIF',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,43),
  ('Industrial & safety','Housekeeping uniform',array['Tunic','Shirt-pant set','Dress uniform','Apron set']::text[],'HOUSEKEEPING',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,44),
  ('Professional uniforms','Chef coat',array['Double-breasted','Single-breasted','Short sleeve','Long sleeve']::text[],'CHEFCOAT',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,45),
  ('Professional uniforms','Kitchen apron',array['Bib','Waist','Cross-back','Waterproof']::text[],'KITCHENAPRON',array['Free size','Custom']::text[],'Free size','Custom',null,null,true,46),
  ('Professional uniforms','Hotel uniform',array['Reception coat','Housekeeping dress','Service shirt']::text[],'HOTELUNIFORM',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,47),
  ('Professional uniforms','Salon uniform',array['Tunic','Beauty therapist coat','Salon apron']::text[],'SALONUNIFORM',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,48),
  ('Professional uniforms','Dental coat',array['Short coat','Long coat','Dental tunic','Scrub suit']::text[],'DENTALCOAT',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,49),
  ('Professional uniforms','Veterinary coat',array['Lab coat','Scrub suit','Protective apron']::text[],'VETERINARYCO',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,50),
  ('Professional uniforms','Factory coat',array['Button coat','Zipper coat','Pocket coat']::text[],'FACTORYCOAT',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,51),
  ('Professional uniforms','Workshop uniform',array['Shirt-pant set','Coverall','Mechanic coat']::text[],'WORKSHOPUNIF',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,52),
  ('Professional uniforms','School lab coat',array['Student coat','College lab coat','Junior lab coat']::text[],'SCHOOLLABCOA',array['6 Y','8 Y','10 Y','12 Y','14 Y','16 Y','XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'Children''s sizes','5XL',null,null,true,53),
  ('Professional uniforms','Maternity uniform',array['Maternity scrub','Adjustable tunic','Nursing gown']::text[],'MATERNITYUNI',array['S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'S','5XL',null,null,true,54),
  ('Professional uniforms','Patient attendant gown',array['Wrap gown','Tie gown','Washable gown']::text[],'PATIENTATTEN',array['M','L','XL','XXL','3XL','4XL','5XL','Adjustable']::text[],'M','5XL; adjustable',null,null,true,55),
  ('Professional uniforms','Laundry uniform',array['Tunic','Shirt-pant set','Apron']::text[],'LAUNDRYUNIFO',array['XS','S','M','L','XL','XXL','3XL','4XL','5XL']::text[],'XS','5XL',null,null,true,56)
on conflict (name) do nothing;

insert into size_chart_ref (letter_size, chest, waist, sort_no) values
  ('XS','32–34','26–28',1),('S','34–36','28–30',2),('M','38–40','32–34',3),('L','42–44','36–38',4),('XL','46–48','40–42',5),
  ('XXL','50–52','44–46',6),('3XL','54–56','48–50',7),('4XL','58–60','52–54',8),('5XL','62–64','56–58',9)
on conflict (letter_size) do nothing;

insert into size_systems (name, start_size, end_size, sort_no) values
  ('Children''s uniforms','0–3 months','16 years',1),
  ('Adult letter sizes','XS','5XL',2),
  ('Men''s trousers','26 inches waist','44 inches waist',3),
  ('Men''s shirts','36 inches chest','50 inches chest',4),
  ('Coats and blazers','34 inches chest','50 inches chest',5),
  ('Adjustable aprons','Free size','Custom size',6),
  ('Special protective clothing','Manufacturer-defined','Manufacturer-defined',7)
on conflict (name) do nothing;
-- v53: partial dispatches. Each lot of pieces goes through its own QC approval, then dispatch approval by the
-- Production Manager and the General Manager, before deliveries can be logged against it.
-- Run after migration_47.sql. Safe to re-run.

create table if not exists dispatch_lots (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  lot_no int not null,
  items jsonb not null default '[]',
  note text,
  status text not null default 'Pending QC' check (status in ('Pending QC','Pending PM','Pending GM','Approved','Rejected')),
  requested_by text,
  requested_at timestamptz default now(),
  qc_by text, qc_at timestamptz, qc_inspected numeric, qc_defective numeric, qc_note text,
  pm_by text, pm_at timestamptz,
  gm_by text, gm_at timestamptz,
  reject_stage text,
  reject_reason text,
  unique (order_id, lot_no)
);
alter table dispatch_lots enable row level security;
drop policy if exists "dispatch_lots_select" on dispatch_lots;
create policy "dispatch_lots_select" on dispatch_lots for select using (auth.role() = 'authenticated');
-- no write policies: lots are created and approved only through the functions below

alter table order_deliveries add column if not exists lot_id uuid references dispatch_lots(id) on delete set null;
do $$ begin alter publication supabase_realtime add table dispatch_lots; exception when others then null; end $$;

-- Pieces can leave the factory when the whole order is approved, OR against a fully approved partial dispatch.
create or replace function block_delivery_without_quality()
returns trigger language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; l dispatch_lots%rowtype; lot_qty numeric; done numeric;
begin
  select * into o from orders where id = new.order_id;
  if o.quality_status = 'Approved' and o.dispatch_status = 'Approved' then return new; end if;
  if new.lot_id is null then
    raise exception 'The order needs quality and dispatch approval, or choose an approved partial dispatch, before goods are dispatched';
  end if;
  select * into l from dispatch_lots where id = new.lot_id and order_id = new.order_id;
  if not found then raise exception 'This partial dispatch does not belong to the order'; end if;
  if l.status <> 'Approved' then
    raise exception 'Partial dispatch % is not fully approved yet (status: %)', l.lot_no, l.status;
  end if;
  select coalesce(sum((it->>'quantity')::numeric), 0) into lot_qty
    from jsonb_array_elements(l.items) it where it->>'description' = new.item_description;
  if lot_qty = 0 then raise exception 'This item is not part of the approved partial dispatch %', l.lot_no; end if;
  select coalesce(sum(quantity), 0) into done from order_deliveries
   where lot_id = l.id and item_description = new.item_description and id is distinct from new.id;
  if done + new.quantity > lot_qty then
    raise exception 'Only % more pieces of % are approved in partial dispatch %', greatest(0, lot_qty - done), new.item_description, l.lot_no;
  end if;
  return new;
end $$;

-- 1. Request a lot of already-made pieces
create or replace function request_dispatch_lot(p_order_id uuid, p_items jsonb, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; it jsonb; d text; q numeric; clean jsonb := '[]'; seen text[] := '{}';
        ordered numeric; made numeric; lotted numeric; avail numeric; v_no int; v_name text; v_id uuid;
begin
  if not (is_tl_or_above() or is_admin()) then
    return json_build_object('ok', false, 'error', 'Only the Team Lead, Production Manager, General Manager or Admin can request a partial dispatch');
  end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Shipped','Completed','Rejected by Customer') then
    return json_build_object('ok', false, 'error', 'This order has already been shipped');
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    d := trim(coalesce(it->>'description', ''));
    q := nullif(it->>'quantity', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    if q <> floor(q) then return json_build_object('ok', false, 'error', 'Pieces must be whole numbers'); end if;
    if d = any(seen) then return json_build_object('ok', false, 'error', 'Each item can appear once in a lot'); end if;
    seen := seen || d;
    select sum((x->>'quantity')::numeric) into ordered from jsonb_array_elements(o.items) x where x->>'description' = d;
    if ordered is null then return json_build_object('ok', false, 'error', format('"%s" is not an item of this order', d)); end if;
    select coalesce(sum(quantity), 0) into made from order_progress where order_id = o.id and item_description = d;
    select coalesce(sum((li->>'quantity')::numeric), 0) into lotted
      from dispatch_lots l, jsonb_array_elements(l.items) li
     where l.order_id = o.id and l.status <> 'Rejected' and li->>'description' = d;
    avail := greatest(0, least(made, ordered) - lotted);
    if q > avail then
      return json_build_object('ok', false, 'error', format('%s: only %s pieces are available (made %s, already in other partial dispatches %s)', d, avail, made, lotted));
    end if;
    clean := clean || jsonb_build_array(jsonb_build_object('description', d, 'quantity', q));
  end loop;
  if jsonb_array_length(clean) = 0 then return json_build_object('ok', false, 'error', 'Enter the pieces to dispatch'); end if;
  select coalesce(max(lot_no), 0) + 1 into v_no from dispatch_lots where order_id = o.id;
  select name into v_name from profiles where id = auth.uid();
  insert into dispatch_lots (order_id, lot_no, items, note, requested_by)
  values (o.id, v_no, clean, nullif(trim(coalesce(p_note, '')), ''), v_name) returning id into v_id;
  return json_build_object('ok', true, 'id', v_id, 'lot_no', v_no);
end $$;

-- 2. Quality check of the lot (Quality Manager / QC / PM / Admin)
create or replace function qc_dispatch_lot(p_lot uuid, p_decision text, p_inspected numeric, p_defective numeric, p_note text)
returns json language plpgsql security definer set search_path = public as $$
declare l dispatch_lots%rowtype; v_name text; v_total numeric;
begin
  if not is_quality_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Quality Manager, QC or Production Manager can approve quality');
  end if;
  if p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid decision'); end if;
  select * into l from dispatch_lots where id = p_lot for update;
  if not found then return json_build_object('ok', false, 'error', 'Partial dispatch not found'); end if;
  if l.status <> 'Pending QC' then return json_build_object('ok', false, 'error', 'This partial dispatch is not waiting for quality approval'); end if;
  select name into v_name from profiles where id = auth.uid();
  if p_decision = 'Rejected' then
    if length(trim(coalesce(p_note, ''))) < 3 then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
    update dispatch_lots set status = 'Rejected', reject_stage = 'QC', reject_reason = trim(p_note),
           qc_by = v_name, qc_at = now(), qc_inspected = p_inspected, qc_defective = p_defective, qc_note = trim(p_note)
     where id = p_lot;
    return json_build_object('ok', true, 'status', 'Rejected');
  end if;
  select coalesce(sum((it->>'quantity')::numeric), 0) into v_total from jsonb_array_elements(l.items) it;
  if coalesce(p_inspected, 0) <= 0 then return json_build_object('ok', false, 'error', 'Enter how many pieces were inspected'); end if;
  if p_inspected > v_total then return json_build_object('ok', false, 'error', format('Inspected pieces cannot be more than the %s pieces in this lot', v_total)); end if;
  if coalesce(p_defective, 0) < 0 or coalesce(p_defective, 0) > p_inspected then return json_build_object('ok', false, 'error', 'Check the defective count'); end if;
  if coalesce(p_defective, 0) > 0 then
    return json_build_object('ok', false, 'error', 'Defective pieces were found. Remove them from the lot (delete it and request a corrected one) or reject it.');
  end if;
  update dispatch_lots set status = 'Pending PM', qc_by = v_name, qc_at = now(), qc_inspected = p_inspected,
         qc_defective = 0, qc_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_lot;
  return json_build_object('ok', true, 'status', 'Pending PM');
end $$;

-- 3. Dispatch approval of the lot: Production Manager, then General Manager (Admin can act at either step)
create or replace function approve_lot_dispatch(p_lot uuid, p_decision text, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare l dispatch_lots%rowtype; r text; v_name text;
begin
  r := my_role();
  if r not in ('pm','gm','admin') then
    return json_build_object('ok', false, 'error', 'Only the Production Manager and General Manager approve dispatch');
  end if;
  if p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid decision'); end if;
  select * into l from dispatch_lots where id = p_lot for update;
  if not found then return json_build_object('ok', false, 'error', 'Partial dispatch not found'); end if;
  if l.status = 'Pending PM' then
    if r not in ('pm','admin') then return json_build_object('ok', false, 'error', 'Waiting for the Production Manager to approve first'); end if;
  elsif l.status = 'Pending GM' then
    if r not in ('gm','admin') then return json_build_object('ok', false, 'error', 'Waiting for the General Manager'); end if;
  else
    return json_build_object('ok', false, 'error', 'This partial dispatch is not waiting for dispatch approval');
  end if;
  select name into v_name from profiles where id = auth.uid();
  if p_decision = 'Rejected' then
    if length(trim(coalesce(p_note, ''))) < 3 then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
    update dispatch_lots set status = 'Rejected', reject_stage = case when l.status = 'Pending PM' then 'PM' else 'GM' end, reject_reason = trim(p_note) where id = p_lot;
  elsif l.status = 'Pending PM' then
    update dispatch_lots set status = 'Pending GM', pm_by = v_name, pm_at = now() where id = p_lot;
  else
    update dispatch_lots set status = 'Approved', gm_by = v_name, gm_at = now() where id = p_lot;
  end if;
  return json_build_object('ok', true);
end $$;

-- 4. Remove a lot that has not been dispatched yet
create or replace function delete_dispatch_lot(p_lot uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin','gm','pm') then
    return json_build_object('ok', false, 'error', 'Only the Admin, Production Manager or General Manager can remove a partial dispatch');
  end if;
  if exists (select 1 from order_deliveries where lot_id = p_lot) then
    return json_build_object('ok', false, 'error', 'Goods have already been dispatched against this lot');
  end if;
  delete from dispatch_lots where id = p_lot;
  return json_build_object('ok', true);
end $$;

grant execute on function request_dispatch_lot(uuid, jsonb, text) to authenticated;
grant execute on function qc_dispatch_lot(uuid, text, numeric, numeric, text) to authenticated;
grant execute on function approve_lot_dispatch(uuid, text, text) to authenticated;
grant execute on function delete_dispatch_lot(uuid) to authenticated;

-- ===== migration_49 (v56) =====
-- v56: Order assignment (GM -> Production Manager -> Team Lead), today's production plan,
-- and the day-end report (generated at 6 PM IST or on demand by Admin / GM / Production Manager).
-- Run after migration_48.sql. Safe to re-run.

-- ============================================================ 1. Order assignments
create table if not exists order_assignments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_description text,                         -- null = the whole order
  work_date date not null,
  priority text not null default 'Normal' check (priority in ('Top','High','Normal','Low')),
  target_qty numeric not null default 0,
  instructions text,
  assigned_by text,
  assigned_by_role text,
  created_at timestamptz default now(),
  -- Production Manager step (assignments made by the GM wait here until the PM accepts)
  pm_status text not null default 'Accepted' check (pm_status in ('Pending PM','Accepted')),
  pm_by text, pm_at timestamptz,
  -- Team Lead step
  tl_employee_id uuid references employees(id) on delete set null,
  tl_status text not null default 'Not assigned' check (tl_status in ('Not assigned','Assigned','Accepted','In progress','Completed','Declined')),
  tl_assigned_by text, tl_assigned_at timestamptz,
  tl_accepted_at timestamptz, tl_started_at timestamptz, tl_completed_at timestamptz,
  completed_qty numeric,
  tl_note text
);
create index if not exists order_assignments_date_idx on order_assignments (work_date);
create index if not exists order_assignments_tl_idx on order_assignments (tl_employee_id);

create table if not exists assignment_events (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references order_assignments(id) on delete cascade,
  at timestamptz default now(),
  by_name text,
  kind text not null,
  detail text
);
create index if not exists assignment_events_idx on assignment_events (assignment_id, at);

alter table order_assignments enable row level security;
alter table assignment_events enable row level security;
drop policy if exists "order_assignments_select" on order_assignments;
create policy "order_assignments_select" on order_assignments for select using (auth.role() = 'authenticated');
drop policy if exists "assignment_events_select" on assignment_events;
create policy "assignment_events_select" on assignment_events for select using (auth.role() = 'authenticated');
-- no write policies: everything goes through the functions below
do $$ begin alter publication supabase_realtime add table order_assignments; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table assignment_events; exception when others then null; end $$;

create or replace function asg_who() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select name from profiles where id = auth.uid()), 'System')
$$;
create or replace function asg_log(p_id uuid, p_kind text, p_detail text) returns void
language sql security definer set search_path = public as $$
  insert into assignment_events (assignment_id, by_name, kind, detail) values (p_id, asg_who(), p_kind, p_detail)
$$;
create or replace function asg_manager() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','hr','gm','pm'), false)
$$;
create or replace function asg_pm_or_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','hr','pm'), false)
$$;

-- Create an assignment. GM-made assignments wait for the Production Manager to accept.
create or replace function create_assignment(
  p_order_id uuid, p_item text, p_date date, p_priority text default 'Normal',
  p_target numeric default 0, p_instructions text default null, p_tl uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_id uuid; v_item text := nullif(trim(coalesce(p_item,'')), ''); v_role text := my_role(); v_pm text;
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can assign work'); end if;
  select * into o from orders where id = p_order_id;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Shipped','Completed','Rejected by Customer') then return json_build_object('ok', false, 'error', 'This order is already shipped or completed'); end if;
  if p_date is null then return json_build_object('ok', false, 'error', 'Choose the work date'); end if;
  if coalesce(p_priority,'Normal') not in ('Top','High','Normal','Low') then return json_build_object('ok', false, 'error', 'Invalid priority'); end if;
  if v_item is not null and not exists (select 1 from jsonb_array_elements(o.items) x where x->>'description' = v_item) then
    return json_build_object('ok', false, 'error', format('"%s" is not an item of this order', v_item));
  end if;
  if coalesce(p_target,0) < 0 or coalesce(p_target,0) <> floor(coalesce(p_target,0)) then return json_build_object('ok', false, 'error', 'Target must be a whole number'); end if;
  if p_tl is not null and not exists (select 1 from profiles where employee_id = p_tl and role = 'tl') then
    return json_build_object('ok', false, 'error', 'Choose a Team Lead');
  end if;
  v_pm := case when v_role = 'gm' then 'Pending PM' else 'Accepted' end;
  insert into order_assignments (order_id, item_description, work_date, priority, target_qty, instructions, assigned_by, assigned_by_role,
                                 pm_status, pm_by, pm_at, tl_employee_id, tl_status, tl_assigned_by, tl_assigned_at)
  values (p_order_id, v_item, p_date, coalesce(p_priority,'Normal'), coalesce(p_target,0), nullif(trim(coalesce(p_instructions,'')),''), asg_who(), v_role,
          v_pm, case when v_pm = 'Accepted' then asg_who() end, case when v_pm = 'Accepted' then now() end,
          p_tl, case when p_tl is null then 'Not assigned' else 'Assigned' end, case when p_tl is null then null else asg_who() end, case when p_tl is null then null else now() end)
  returning id into v_id;
  perform asg_log(v_id, 'Created', format('%s priority for %s%s%s', coalesce(p_priority,'Normal'), p_date, case when v_item is null then '' else ' — ' || v_item end,
                  case when v_pm = 'Pending PM' then ' (waiting for the Production Manager)' else '' end));
  if p_tl is not null then perform asg_log(v_id, 'Team Lead', 'Assigned to ' || (select name from employees where id = p_tl)); end if;
  return json_build_object('ok', true, 'id', v_id, 'pm_status', v_pm);
end $$;

-- Change priority / date / target / notes. After the PM has accepted, a priority or date change needs a reason.
create or replace function update_assignment(
  p_id uuid, p_priority text default null, p_date date default null, p_target numeric default null,
  p_instructions text default null, p_reason text default null)
returns json language plpgsql security definer set search_path = public as $$
declare a order_assignments%rowtype; chg text := ''; v_role text := my_role(); pc boolean; dc boolean;
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can change an assignment'); end if;
  select * into a from order_assignments where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Assignment not found'); end if;
  if a.tl_status = 'Completed' then return json_build_object('ok', false, 'error', 'This work is already completed'); end if;
  if p_priority is not null and p_priority not in ('Top','High','Normal','Low') then return json_build_object('ok', false, 'error', 'Invalid priority'); end if;
  if p_target is not null and (p_target < 0 or p_target <> floor(p_target)) then return json_build_object('ok', false, 'error', 'Target must be a whole number'); end if;
  pc := p_priority is not null and p_priority <> a.priority;
  dc := p_date is not null and p_date <> a.work_date;
  if (pc or dc) and a.pm_status = 'Accepted' and length(trim(coalesce(p_reason,''))) < 3 then
    return json_build_object('ok', false, 'error', 'Write the reason for changing the priority or date');
  end if;
  if pc then chg := chg || format('priority %s → %s; ', a.priority, p_priority); end if;
  if dc then chg := chg || format('date %s → %s; ', a.work_date, p_date); end if;
  if p_target is not null and p_target <> a.target_qty then chg := chg || format('target %s → %s; ', a.target_qty, p_target); end if;
  update order_assignments set
    priority = coalesce(p_priority, priority),
    work_date = coalesce(p_date, work_date),
    target_qty = coalesce(p_target, target_qty),
    instructions = case when p_instructions is null then instructions else nullif(trim(p_instructions),'') end,
    -- a GM change on a PM-accepted plan goes back to the PM; a date change asks the Team Lead to accept again
    pm_status = case when v_role = 'gm' and (pc or dc) and pm_status = 'Accepted' then 'Pending PM' else pm_status end,
    tl_status = case when dc and tl_status in ('Accepted','In progress') then 'Assigned' else tl_status end
  where id = p_id;
  if chg <> '' or p_instructions is not null then
    perform asg_log(p_id, case when pc or dc then 'Changed' else 'Edited' end, trim(chg) || case when length(trim(coalesce(p_reason,''))) > 0 then ' Reason: ' || trim(p_reason) else '' end);
  end if;
  return json_build_object('ok', true);
end $$;

-- The Production Manager accepts what the GM assigned, optionally changing priority / date.
create or replace function pm_accept_assignment(p_id uuid, p_priority text default null, p_date date default null, p_reason text default null)
returns json language plpgsql security definer set search_path = public as $$
declare a order_assignments%rowtype; chg text := '';
begin
  if not asg_pm_or_admin() then return json_build_object('ok', false, 'error', 'Only the Production Manager can accept this'); end if;
  select * into a from order_assignments where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Assignment not found'); end if;
  if a.pm_status = 'Accepted' then return json_build_object('ok', false, 'error', 'Already accepted'); end if;
  if p_priority is not null and p_priority not in ('Top','High','Normal','Low') then return json_build_object('ok', false, 'error', 'Invalid priority'); end if;
  if (p_priority is not null and p_priority <> a.priority) or (p_date is not null and p_date <> a.work_date) then
    if length(trim(coalesce(p_reason,''))) < 3 then return json_build_object('ok', false, 'error', 'Write the reason for changing the priority or date'); end if;
    if p_priority is not null and p_priority <> a.priority then chg := chg || format('priority %s → %s; ', a.priority, p_priority); end if;
    if p_date is not null and p_date <> a.work_date then chg := chg || format('date %s → %s; ', a.work_date, p_date); end if;
  end if;
  update order_assignments set priority = coalesce(p_priority, priority), work_date = coalesce(p_date, work_date),
    pm_status = 'Accepted', pm_by = asg_who(), pm_at = now() where id = p_id;
  perform asg_log(p_id, 'PM accepted', trim(chg) || case when chg <> '' then ' Reason: ' || trim(p_reason) else '' end);
  return json_build_object('ok', true);
end $$;

-- Choose (or clear) the Team Lead.
create or replace function assign_team_lead(p_id uuid, p_tl uuid)
returns json language plpgsql security definer set search_path = public as $$
declare a order_assignments%rowtype;
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can assign a Team Lead'); end if;
  select * into a from order_assignments where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Assignment not found'); end if;
  if a.tl_status = 'Completed' then return json_build_object('ok', false, 'error', 'This work is already completed'); end if;
  if p_tl is not null and not exists (select 1 from profiles where employee_id = p_tl and role = 'tl') then
    return json_build_object('ok', false, 'error', 'Choose a Team Lead');
  end if;
  update order_assignments set tl_employee_id = p_tl, tl_status = case when p_tl is null then 'Not assigned' else 'Assigned' end,
    tl_assigned_by = case when p_tl is null then null else asg_who() end, tl_assigned_at = case when p_tl is null then null else now() end,
    tl_accepted_at = null, tl_started_at = null where id = p_id;
  perform asg_log(p_id, 'Team Lead', case when p_tl is null then 'Team Lead removed' else 'Assigned to ' || (select name from employees where id = p_tl) end);
  return json_build_object('ok', true);
end $$;

-- The Team Lead's own actions: accept, decline, start, complete.
create or replace function tl_update_assignment(p_id uuid, p_action text, p_qty numeric default null, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare a order_assignments%rowtype; mine boolean;
begin
  select * into a from order_assignments where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Assignment not found'); end if;
  mine := a.tl_employee_id is not null and a.tl_employee_id = my_employee_id();
  if not (mine or asg_pm_or_admin()) then return json_build_object('ok', false, 'error', 'This work is not assigned to you'); end if;
  if a.pm_status <> 'Accepted' then return json_build_object('ok', false, 'error', 'Waiting for the Production Manager to accept this plan'); end if;
  if p_action = 'accept' then
    if a.tl_status <> 'Assigned' then return json_build_object('ok', false, 'error', 'Nothing to accept'); end if;
    update order_assignments set tl_status = 'Accepted', tl_accepted_at = now() where id = p_id;
    perform asg_log(p_id, 'TL accepted', null);
  elsif p_action = 'decline' then
    if a.tl_status not in ('Assigned','Accepted') then return json_build_object('ok', false, 'error', 'Cannot decline now'); end if;
    if length(trim(coalesce(p_note,''))) < 3 then return json_build_object('ok', false, 'error', 'Write the reason'); end if;
    update order_assignments set tl_status = 'Declined', tl_note = trim(p_note) where id = p_id;
    perform asg_log(p_id, 'TL declined', trim(p_note));
  elsif p_action = 'start' then
    if a.tl_status <> 'Accepted' then return json_build_object('ok', false, 'error', 'Accept the work first'); end if;
    update order_assignments set tl_status = 'In progress', tl_started_at = now() where id = p_id;
    perform asg_log(p_id, 'Started', null);
  elsif p_action = 'complete' then
    if a.tl_status not in ('Accepted','In progress') then return json_build_object('ok', false, 'error', 'Accept the work first'); end if;
    if p_qty is not null and (p_qty < 0 or p_qty <> floor(p_qty)) then return json_build_object('ok', false, 'error', 'Pieces must be a whole number'); end if;
    update order_assignments set tl_status = 'Completed', tl_completed_at = now(), completed_qty = p_qty,
      tl_note = coalesce(nullif(trim(coalesce(p_note,'')),''), tl_note) where id = p_id;
    perform asg_log(p_id, 'Completed', coalesce(p_qty::text || ' pcs. ', '') || coalesce(trim(p_note), ''));
  else
    return json_build_object('ok', false, 'error', 'Unknown action');
  end if;
  return json_build_object('ok', true);
end $$;

create or replace function delete_assignment(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can remove an assignment'); end if;
  if exists (select 1 from order_assignments where id = p_id and tl_status in ('In progress','Completed')) then
    return json_build_object('ok', false, 'error', 'Work that has started cannot be removed');
  end if;
  delete from order_assignments where id = p_id;
  return json_build_object('ok', true);
end $$;

-- ============================================================ 2. Day-end report
create table if not exists day_reports (
  id uuid primary key default gen_random_uuid(),
  report_date date not null unique,
  data jsonb not null default '{}',
  generated_by text,
  generated_at timestamptz default now(),
  auto boolean not null default false
);
alter table day_reports enable row level security;
drop policy if exists "day_reports_select" on day_reports;
create policy "day_reports_select" on day_reports for select using (auth.role() = 'authenticated');
do $$ begin alter publication supabase_realtime add table day_reports; exception when others then null; end $$;

-- Builds the day's report from attendance, hourly progress, assignments, approved/submitted cutting and sales activity.
-- Admin / HR / GM / PM can run it; the 6 PM schedule runs it with no user (auth.uid() is null).
create or replace function generate_day_report(p_date date default null, p_auto boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
        att jsonb; teams jsonb; unplanned jsonb; byitem jsonb; cut jsonb; sales jsonb; res jsonb; total_out numeric; v_id uuid;
begin
  if auth.uid() is not null and not asg_manager() then
    return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can generate the day report');
  end if;

  -- attendance: operators = employees with role Production; staff = everyone else except Sales
  with e as (
    select x.id, x.name, case when x.role = 'Production' then 'operators' else 'staff' end as grp,
           (a.status in ('Present','Half Day')) as present
      from employees x left join attendance a on a.employee_id = x.id and a.date = d
     where coalesce(x.status,'Active') <> 'Inactive' and x.role <> 'Sales'
  )
  select jsonb_build_object(
    'operators', jsonb_build_object('total', count(*) filter (where grp='operators'), 'present', count(*) filter (where grp='operators' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='operators' and not coalesce(present,false)), '[]')),
    'staff', jsonb_build_object('total', count(*) filter (where grp='staff'), 'present', count(*) filter (where grp='staff' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='staff' and not coalesce(present,false)), '[]')))
  into att from e;

  select coalesce(sum(quantity),0) into total_out from order_progress where date = d;

  select coalesce(jsonb_agg(jsonb_build_object('team_lead', t.tl, 'order_number', t.order_number, 'customer_name', t.customer_name, 'item', t.item,
           'priority', t.priority, 'status', t.tl_status, 'target', t.target_qty, 'output', t.output) order by t.tl nulls last, t.order_number), '[]')
  into teams from (
    select e.name as tl, o.order_number, o.customer_name, a.item_description as item, a.priority, a.tl_status, a.target_qty,
           (select coalesce(sum(p.quantity),0) from order_progress p where p.order_id = a.order_id and p.date = d
               and (a.item_description is null or p.item_description = a.item_description)) as output
      from order_assignments a join orders o on o.id = a.order_id left join employees e on e.id = a.tl_employee_id
     where a.work_date = d and a.pm_status = 'Accepted') t;

  -- output on orders that were not in the day's plan
  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number), '[]')
  into unplanned from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id
  where not exists (select 1 from order_assignments a where a.order_id = p.order_id and a.work_date = d and a.pm_status = 'Accepted'
                      and (a.item_description is null or a.item_description = p.item_description));

  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number, p.item_description), '[]')
  into byitem from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id;

  select coalesce(jsonb_agg(jsonb_build_object('by', c.submitted_by, 'order_number', o.order_number, 'customer_name', o.customer_name, 'item', c.item_description,
           'sizes', c.sizes, 'kg', coalesce(c.fabric_kg_used,0), 'meters', coalesce(c.fabric_meters_used,0), 'status', c.status) order by c.created_at), '[]')
  into cut from cutting_entries c left join orders o on o.id = c.order_id where c.cut_date = d and c.status <> 'Rejected';

  select jsonb_build_object(
    'activities', coalesce((select jsonb_agg(jsonb_build_object('kind', la.kind, 'company', sl.company_name, 'location', la.location, 'contact', la.contact_person,
                   'by', la.logged_by, 'response', la.customer_response, 'next', la.next_followup_date) order by la.created_at)
                   from lead_activities la join sales_leads sl on sl.id = la.lead_id where la.activity_date = d), '[]'),
    'new_leads', coalesce((select jsonb_agg(jsonb_build_object('company', sl.company_name, 'type', sl.lead_type, 'by', e.name, 'status', sl.status) order by sl.created_at)
                   from sales_leads sl left join employees e on e.id = sl.salesperson_id
                  where (sl.created_at at time zone 'Asia/Kolkata')::date = d), '[]'),
    'customer_visits', coalesce((select jsonb_agg(jsonb_build_object('customer', c.name, 'by', v.logged_by, 'notes', v.notes) order by v.created_at)
                   from customer_visits v join sales_customers c on c.id = v.customer_id where v.visit_date = d), '[]'),
    'followups_due', (select count(*) from sales_leads where next_followup_date = d))
  into sales;

  res := jsonb_build_object('date', d, 'attendance', att, 'teams', teams, 'unplanned', unplanned, 'by_item', byitem,
                            'total_output', total_out, 'cutting', cut, 'sales', sales);
  insert into day_reports (report_date, data, generated_by, generated_at, auto)
  values (d, res, case when auth.uid() is null then 'Auto (6 PM)' else asg_who() end, now(), p_auto and auth.uid() is null)
  on conflict (report_date) do update set data = excluded.data, generated_by = excluded.generated_by, generated_at = now(), auto = excluded.auto
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end $$;

-- Ask Supabase to run it every day at 6 PM IST (12:30 UTC). Needs the pg_cron extension (Database -> Extensions).
-- If it is not available the app still creates the report the first time Admin / GM / PM opens the dashboard after 6 PM.
do $$
begin
  create extension if not exists pg_cron;
  begin perform cron.unschedule('tp-day-report'); exception when others then null; end;
  perform cron.schedule('tp-day-report', '30 12 * * *', 'select generate_day_report(null, true)');
exception when others then
  raise notice 'pg_cron is not available - the 6 PM report will be created from the app instead (%).', sqlerrm;
end $$;

-- ===== migration_50 (v57) =====
-- v57: output is credited to the right Team Lead; Ironing role.
-- Run after migration_49.sql. Safe to re-run.

-- ============================================================ 1. Ironing login role
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance','qc','ironing'));

-- ============================================================ 2. Who gets the pieces?
-- For every hourly-progress line of a day:
--   1. Assignments of that order for that day (accepted by the PM) compete; one for the exact item beats one for the whole order.
--   2. If several Team Leads hold the same level, the line goes to the Team Lead who logged it (updated_by = their name);
--   3. otherwise it is shared by team size - people who worked that order that day (Manpower) and report to each Team Lead (employees.reporting_manager_id);
--   4. with no team information it is shared equally.
-- Assignments with no Team Lead only receive pieces that no Team Lead covers.
create or replace function assignment_outputs(p_from date, p_to date default null)
returns table (assignment_id uuid, output numeric)
language plpgsql stable security definer set search_path = public as $$
declare p record; ids uuid[]; w numeric[]; m numeric[]; tot numeric; i int; n int; share numeric; got numeric; spec int; tl_mode int;
        c record; res jsonb := '{}'; hc numeric; hit boolean;
begin
  for p in
    select order_id, date as d, item_description as item, coalesce(updated_by, '') as ub, sum(quantity) as q
      from order_progress where date between p_from and coalesce(p_to, p_from)
     group by 1, 2, 3, 4 having sum(quantity) <> 0
  loop
    ids := '{}';
    foreach tl_mode in array array[1,0] loop            -- 1 = assignments that have a Team Lead, 0 = those that do not
      foreach spec in array array[2,1] loop             -- exact item first, then the whole order
        ids := '{}';
        for c in select a.id from order_assignments a
                  where a.order_id = p.order_id and a.work_date = p.d and a.pm_status = 'Accepted' and a.tl_status <> 'Declined'
                    and ((tl_mode = 1 and a.tl_employee_id is not null) or (tl_mode = 0 and a.tl_employee_id is null))
                    and ((spec = 2 and a.item_description = p.item) or (spec = 1 and a.item_description is null))
                  order by a.created_at, a.id
        loop ids := ids || c.id; end loop;
        exit when coalesce(array_length(ids, 1), 0) > 0;
      end loop;
      exit when coalesce(array_length(ids, 1), 0) > 0;
    end loop;
    n := coalesce(array_length(ids, 1), 0);
    if n = 0 then continue; end if;

    w := array_fill(1::numeric, array[n]);
    if n > 1 then
      -- the Team Lead who logged the line
      m := array_fill(0::numeric, array[n]); hit := false;
      for i in 1..n loop
        if exists (select 1 from order_assignments a
                    left join employees e on e.id = a.tl_employee_id
                    left join profiles pr on pr.employee_id = a.tl_employee_id
                   where a.id = ids[i] and p.ub <> '' and (lower(e.name) = lower(p.ub) or lower(pr.name) = lower(p.ub))) then
          m[i] := 1; hit := true;
        end if;
      end loop;
      if hit then w := m;
      else
        -- team size
        m := array_fill(0::numeric, array[n]); tot := 0;
        for i in 1..n loop
          select count(distinct l.employee_id) into hc from order_labor l
           join order_assignments a on a.id = ids[i]
           where l.order_id = p.order_id and l.work_date = p.d and a.tl_employee_id is not null
             and (l.employee_id = a.tl_employee_id
                  or exists (select 1 from employees e where e.id = l.employee_id and e.reporting_manager_id = a.tl_employee_id));
          m[i] := coalesce(hc, 0); tot := tot + coalesce(hc, 0);
        end loop;
        if tot > 0 then w := m; end if;
      end if;
    end if;

    tot := 0; for i in 1..n loop tot := tot + w[i]; end loop;
    got := 0; for i in 1..n loop
      if w[i] > 0 then
        share := case when p.q = floor(p.q) then floor(p.q * w[i] / tot) else round(p.q * w[i] / tot, 2) end;
        got := got + share;
        res := jsonb_set(res, array[ids[i]::text], to_jsonb(coalesce((res ->> ids[i]::text)::numeric, 0) + share));
      end if;
    end loop;
    -- whatever is left after rounding goes to the first Team Lead with a share
    if p.q - got <> 0 then
      for i in 1..n loop
        if w[i] > 0 then
          res := jsonb_set(res, array[ids[i]::text], to_jsonb(coalesce((res ->> ids[i]::text)::numeric, 0) + (p.q - got)));
          exit;
        end if;
      end loop;
    end if;
  end loop;

  return query
    select a.id, coalesce((res ->> a.id::text)::numeric, 0)
      from order_assignments a
     where a.work_date between p_from and coalesce(p_to, p_from);
end $$;

-- ============================================================ 3. Day report uses the same rule (and counts Ironing as operators)
create or replace function generate_day_report(p_date date default null, p_auto boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
        att jsonb; teams jsonb; unplanned jsonb; byitem jsonb; cut jsonb; sales jsonb; res jsonb; total_out numeric; v_id uuid;
begin
  if auth.uid() is not null and not asg_manager() then
    return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can generate the day report');
  end if;

  -- attendance: operators = employees with role Production; staff = everyone else except Sales
  with e as (
    select x.id, x.name, case when x.role in ('Production','Ironing') then 'operators' else 'staff' end as grp,
           (a.status in ('Present','Half Day')) as present
      from employees x left join attendance a on a.employee_id = x.id and a.date = d
     where coalesce(x.status,'Active') <> 'Inactive' and x.role <> 'Sales'
  )
  select jsonb_build_object(
    'operators', jsonb_build_object('total', count(*) filter (where grp='operators'), 'present', count(*) filter (where grp='operators' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='operators' and not coalesce(present,false)), '[]')),
    'staff', jsonb_build_object('total', count(*) filter (where grp='staff'), 'present', count(*) filter (where grp='staff' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='staff' and not coalesce(present,false)), '[]')))
  into att from e;

  select coalesce(sum(quantity),0) into total_out from order_progress where date = d;

  select coalesce(jsonb_agg(jsonb_build_object('team_lead', t.tl, 'order_number', t.order_number, 'customer_name', t.customer_name, 'item', t.item,
           'priority', t.priority, 'status', t.tl_status, 'target', t.target_qty, 'output', t.output) order by t.tl nulls last, t.order_number), '[]')
  into teams from (
    select e.name as tl, o.order_number, o.customer_name, a.item_description as item, a.priority, a.tl_status, a.target_qty,
           coalesce((select ao.output from assignment_outputs(d) ao where ao.assignment_id = a.id), 0) as output
      from order_assignments a join orders o on o.id = a.order_id left join employees e on e.id = a.tl_employee_id
     where a.work_date = d and a.pm_status = 'Accepted') t;

  -- output on orders that were not in the day's plan
  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number), '[]')
  into unplanned from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id
  where not exists (select 1 from order_assignments a where a.order_id = p.order_id and a.work_date = d and a.pm_status = 'Accepted'
                      and (a.item_description is null or a.item_description = p.item_description));

  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number, p.item_description), '[]')
  into byitem from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id;

  select coalesce(jsonb_agg(jsonb_build_object('by', c.submitted_by, 'order_number', o.order_number, 'customer_name', o.customer_name, 'item', c.item_description,
           'sizes', c.sizes, 'kg', coalesce(c.fabric_kg_used,0), 'meters', coalesce(c.fabric_meters_used,0), 'status', c.status) order by c.created_at), '[]')
  into cut from cutting_entries c left join orders o on o.id = c.order_id where c.cut_date = d and c.status <> 'Rejected';

  select jsonb_build_object(
    'activities', coalesce((select jsonb_agg(jsonb_build_object('kind', la.kind, 'company', sl.company_name, 'location', la.location, 'contact', la.contact_person,
                   'by', la.logged_by, 'response', la.customer_response, 'next', la.next_followup_date) order by la.created_at)
                   from lead_activities la join sales_leads sl on sl.id = la.lead_id where la.activity_date = d), '[]'),
    'new_leads', coalesce((select jsonb_agg(jsonb_build_object('company', sl.company_name, 'type', sl.lead_type, 'by', e.name, 'status', sl.status) order by sl.created_at)
                   from sales_leads sl left join employees e on e.id = sl.salesperson_id
                  where (sl.created_at at time zone 'Asia/Kolkata')::date = d), '[]'),
    'customer_visits', coalesce((select jsonb_agg(jsonb_build_object('customer', c.name, 'by', v.logged_by, 'notes', v.notes) order by v.created_at)
                   from customer_visits v join sales_customers c on c.id = v.customer_id where v.visit_date = d), '[]'),
    'followups_due', (select count(*) from sales_leads where next_followup_date = d))
  into sales;

  res := jsonb_build_object('date', d, 'attendance', att, 'teams', teams, 'unplanned', unplanned, 'by_item', byitem,
                            'total_output', total_out, 'cutting', cut, 'sales', sales);
  insert into day_reports (report_date, data, generated_by, generated_at, auto)
  values (d, res, case when auth.uid() is null then 'Auto (6 PM)' else asg_who() end, now(), p_auto and auth.uid() is null)
  on conflict (report_date) do update set data = excluded.data, generated_by = excluded.generated_by, generated_at = now(), auto = excluded.auto
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end $$;


-- ===== migration_51 (v58) =====
-- v58: Sales Manager login role. Run after migration_50.sql. Safe to re-run.
-- The Sales Manager runs the sales team: sees every lead, customer and sales order (with values and commission),
-- and can add/edit customers, visits, leads and vendors. Targets & expense approval stay with Admin / GM / PM.

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance','qc','ironing','sales_manager'));

create or replace function is_sales_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','hr','gm','pm','sales_manager'))
$$;

create or replace function is_sales_finance_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','gm','pm','sales_manager'))
$$;

create or replace function is_sales_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'sales_manager') or exists (
    select 1 from profiles p
    join employees e on e.id = p.employee_id
    where p.id = auth.uid() and e.role = 'Sales'
  );
$$ language sql security definer stable;

drop policy if exists "vendors_select" on vendors;
drop policy if exists "vendors_insert" on vendors;
drop policy if exists "vendors_update" on vendors;
create policy "vendors_select" on vendors for select using (is_admin() or my_role() in ('gm','pm','sales','sales_manager'));
create policy "vendors_insert" on vendors for insert with check (is_admin() or my_role() in ('gm','pm','sales','sales_manager'));
create policy "vendors_update" on vendors for update using (is_admin() or my_role() in ('gm','pm','sales','sales_manager'));

-- ===== migration_52 (v59) =====
-- v59: employee roles & departments, the Cutting login role, names taken from the employee's role.
-- Run after migration_51.sql. Safe to re-run.

-- ============================================================ 1. Cutting login role
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','user','hr','gm','pm','tl','cutting_master','sales','quality_manager','finance','qc','ironing','sales_manager','cutting'));

create or replace function is_cutting_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role in ('cutting_master','cutting','pm'));
$$ language sql security definer stable;

-- cutters correct / delete their own un-approved counts, like the cutting master
do $$
declare f text; def text;
begin
  foreach f in array array['delete_cutting_entry', 'resubmit_cutting'] loop
    for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = f and p.pronamespace = 'public'::regnamespace loop
      if def like '%my_role() = ''cutting_master''%' then
        execute replace(def, 'my_role() = ''cutting_master''', 'my_role() in (''cutting_master'',''cutting'')');
      end if;
    end loop;
  end loop;
end $$;

-- ============================================================ 2. Sales access follows the new employee roles
create or replace function is_sales_or_admin()
returns boolean as $$
  select is_admin() or exists (select 1 from profiles where id = auth.uid() and role = 'sales_manager') or exists (
    select 1 from profiles p
    join employees e on e.id = p.employee_id
    where p.id = auth.uid() and e.role in ('Sales','Sales Executive','Sales Manager')
  );
$$ language sql security definer stable;

-- ============================================================ 3. Team Leads are the employees whose Role is Team Lead
create or replace function create_assignment(
  p_order_id uuid, p_item text, p_date date, p_priority text default 'Normal',
  p_target numeric default 0, p_instructions text default null, p_tl uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_id uuid; v_item text := nullif(trim(coalesce(p_item,'')), ''); v_role text := my_role(); v_pm text;
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can assign work'); end if;
  select * into o from orders where id = p_order_id;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Shipped','Completed','Rejected by Customer') then return json_build_object('ok', false, 'error', 'This order is already shipped or completed'); end if;
  if p_date is null then return json_build_object('ok', false, 'error', 'Choose the work date'); end if;
  if coalesce(p_priority,'Normal') not in ('Top','High','Normal','Low') then return json_build_object('ok', false, 'error', 'Invalid priority'); end if;
  if v_item is not null and not exists (select 1 from jsonb_array_elements(o.items) x where x->>'description' = v_item) then
    return json_build_object('ok', false, 'error', format('"%s" is not an item of this order', v_item));
  end if;
  if coalesce(p_target,0) < 0 or coalesce(p_target,0) <> floor(coalesce(p_target,0)) then return json_build_object('ok', false, 'error', 'Target must be a whole number'); end if;
  if p_tl is not null and not exists (select 1 from employees where id = p_tl and coalesce(status,'Active') <> 'Inactive' and role = 'Team Lead') and not exists (select 1 from profiles where employee_id = p_tl and role = 'tl') then
    return json_build_object('ok', false, 'error', 'Choose a Team Lead');
  end if;
  v_pm := case when v_role = 'gm' then 'Pending PM' else 'Accepted' end;
  insert into order_assignments (order_id, item_description, work_date, priority, target_qty, instructions, assigned_by, assigned_by_role,
                                 pm_status, pm_by, pm_at, tl_employee_id, tl_status, tl_assigned_by, tl_assigned_at)
  values (p_order_id, v_item, p_date, coalesce(p_priority,'Normal'), coalesce(p_target,0), nullif(trim(coalesce(p_instructions,'')),''), asg_who(), v_role,
          v_pm, case when v_pm = 'Accepted' then asg_who() end, case when v_pm = 'Accepted' then now() end,
          p_tl, case when p_tl is null then 'Not assigned' else 'Assigned' end, case when p_tl is null then null else asg_who() end, case when p_tl is null then null else now() end)
  returning id into v_id;
  perform asg_log(v_id, 'Created', format('%s priority for %s%s%s', coalesce(p_priority,'Normal'), p_date, case when v_item is null then '' else ' — ' || v_item end,
                  case when v_pm = 'Pending PM' then ' (waiting for the Production Manager)' else '' end));
  if p_tl is not null then perform asg_log(v_id, 'Team Lead', 'Assigned to ' || (select name from employees where id = p_tl)); end if;
  return json_build_object('ok', true, 'id', v_id, 'pm_status', v_pm);
end $$;

create or replace function assign_team_lead(p_id uuid, p_tl uuid)
returns json language plpgsql security definer set search_path = public as $$
declare a order_assignments%rowtype;
begin
  if not asg_manager() then return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can assign a Team Lead'); end if;
  select * into a from order_assignments where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Assignment not found'); end if;
  if a.tl_status = 'Completed' then return json_build_object('ok', false, 'error', 'This work is already completed'); end if;
  if p_tl is not null and not exists (select 1 from employees where id = p_tl and coalesce(status,'Active') <> 'Inactive' and role = 'Team Lead') and not exists (select 1 from profiles where employee_id = p_tl and role = 'tl') then
    return json_build_object('ok', false, 'error', 'Choose a Team Lead');
  end if;
  update order_assignments set tl_employee_id = p_tl, tl_status = case when p_tl is null then 'Not assigned' else 'Assigned' end,
    tl_assigned_by = case when p_tl is null then null else asg_who() end, tl_assigned_at = case when p_tl is null then null else now() end,
    tl_accepted_at = null, tl_started_at = null where id = p_id;
  perform asg_log(p_id, 'Team Lead', case when p_tl is null then 'Team Lead removed' else 'Assigned to ' || (select name from employees where id = p_tl) end);
  return json_build_object('ok', true);
end $$;

-- ============================================================ 4. Day report: operators by department / role
create or replace function generate_day_report(p_date date default null, p_auto boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
        att jsonb; teams jsonb; unplanned jsonb; byitem jsonb; cut jsonb; sales jsonb; res jsonb; total_out numeric; v_id uuid;
begin
  if auth.uid() is not null and not asg_manager() then
    return json_build_object('ok', false, 'error', 'Only Admin, General Manager or Production Manager can generate the day report');
  end if;

  -- attendance: operators = employees with role Production; staff = everyone else except Sales
  with e as (
    select x.id, x.name, case when x.department in ('Production','Ironing & Packing','Cutting') or x.role in ('Production','Ironing','Operator','Team Lead','Cutter','Cutting Master') then 'operators' else 'staff' end as grp,
           (a.status in ('Present','Half Day')) as present
      from employees x left join attendance a on a.employee_id = x.id and a.date = d
     where coalesce(x.status,'Active') <> 'Inactive' and x.role not in ('Sales','Sales Executive','Sales Manager') and coalesce(x.department,'') <> 'Sales'
  )
  select jsonb_build_object(
    'operators', jsonb_build_object('total', count(*) filter (where grp='operators'), 'present', count(*) filter (where grp='operators' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='operators' and not coalesce(present,false)), '[]')),
    'staff', jsonb_build_object('total', count(*) filter (where grp='staff'), 'present', count(*) filter (where grp='staff' and present),
                  'absent', coalesce(jsonb_agg(name order by name) filter (where grp='staff' and not coalesce(present,false)), '[]')))
  into att from e;

  select coalesce(sum(quantity),0) into total_out from order_progress where date = d;

  select coalesce(jsonb_agg(jsonb_build_object('team_lead', t.tl, 'order_number', t.order_number, 'customer_name', t.customer_name, 'item', t.item,
           'priority', t.priority, 'status', t.tl_status, 'target', t.target_qty, 'output', t.output) order by t.tl nulls last, t.order_number), '[]')
  into teams from (
    select e.name as tl, o.order_number, o.customer_name, a.item_description as item, a.priority, a.tl_status, a.target_qty,
           coalesce((select ao.output from assignment_outputs(d) ao where ao.assignment_id = a.id), 0) as output
      from order_assignments a join orders o on o.id = a.order_id left join employees e on e.id = a.tl_employee_id
     where a.work_date = d and a.pm_status = 'Accepted') t;

  -- output on orders that were not in the day's plan
  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number), '[]')
  into unplanned from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id
  where not exists (select 1 from order_assignments a where a.order_id = p.order_id and a.work_date = d and a.pm_status = 'Accepted'
                      and (a.item_description is null or a.item_description = p.item_description));

  select coalesce(jsonb_agg(jsonb_build_object('order_number', o.order_number, 'customer_name', o.customer_name, 'item', p.item_description, 'output', p.q) order by o.order_number, p.item_description), '[]')
  into byitem from (select order_id, item_description, sum(quantity) q from order_progress where date = d group by 1,2 having sum(quantity) > 0) p
  join orders o on o.id = p.order_id;

  select coalesce(jsonb_agg(jsonb_build_object('by', c.submitted_by, 'order_number', o.order_number, 'customer_name', o.customer_name, 'item', c.item_description,
           'sizes', c.sizes, 'kg', coalesce(c.fabric_kg_used,0), 'meters', coalesce(c.fabric_meters_used,0), 'status', c.status) order by c.created_at), '[]')
  into cut from cutting_entries c left join orders o on o.id = c.order_id where c.cut_date = d and c.status <> 'Rejected';

  select jsonb_build_object(
    'activities', coalesce((select jsonb_agg(jsonb_build_object('kind', la.kind, 'company', sl.company_name, 'location', la.location, 'contact', la.contact_person,
                   'by', la.logged_by, 'response', la.customer_response, 'next', la.next_followup_date) order by la.created_at)
                   from lead_activities la join sales_leads sl on sl.id = la.lead_id where la.activity_date = d), '[]'),
    'new_leads', coalesce((select jsonb_agg(jsonb_build_object('company', sl.company_name, 'type', sl.lead_type, 'by', e.name, 'status', sl.status) order by sl.created_at)
                   from sales_leads sl left join employees e on e.id = sl.salesperson_id
                  where (sl.created_at at time zone 'Asia/Kolkata')::date = d), '[]'),
    'customer_visits', coalesce((select jsonb_agg(jsonb_build_object('customer', c.name, 'by', v.logged_by, 'notes', v.notes) order by v.created_at)
                   from customer_visits v join sales_customers c on c.id = v.customer_id where v.visit_date = d), '[]'),
    'followups_due', (select count(*) from sales_leads where next_followup_date = d))
  into sales;

  res := jsonb_build_object('date', d, 'attendance', att, 'teams', teams, 'unplanned', unplanned, 'by_item', byitem,
                            'total_output', total_out, 'cutting', cut, 'sales', sales);
  insert into day_reports (report_date, data, generated_by, generated_at, auto)
  values (d, res, case when auth.uid() is null then 'Auto (6 PM)' else asg_who() end, now(), p_auto and auth.uid() is null)
  on conflict (report_date) do update set data = excluded.data, generated_by = excluded.generated_by, generated_at = now(), auto = excluded.auto
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end $$;

-- ============================================================ 5. Move existing employees to the new roles and departments
-- (1) people who already have a login take the matching role
update employees e set role = case p.role
    when 'gm' then 'General Manager' when 'pm' then 'Production Manager' when 'tl' then 'Team Lead'
    when 'cutting_master' then 'Cutting Master' when 'cutting' then 'Cutter' when 'sales_manager' then 'Sales Manager'
    when 'quality_manager' then 'Quality Manager' when 'qc' then 'Quality Executive' when 'ironing' then 'Ironing' when 'hr' then 'HR Manager' end
  from profiles p
 where p.employee_id = e.id
   and p.role in ('gm','pm','tl','cutting_master','cutting','sales_manager','quality_manager','qc','ironing','hr')
   and e.role in ('Production','Manager','Admin','Ironing','Sales');
-- (2) the old generic roles
update employees set role = 'Operator' where role = 'Production';
update employees set role = 'Sales Executive' where role = 'Sales';
-- (3) departments that are not one of the standard ones
update employees set department = case role
    when 'General Manager' then 'Management' when 'Production Manager' then 'Management' when 'Manager' then 'Management' when 'Admin' then 'Management'
    when 'Team Lead' then 'Production' when 'Operator' then 'Production' when 'Quality Manager' then 'Production' when 'Quality Executive' then 'Production'
    when 'Cutting Master' then 'Cutting' when 'Cutter' then 'Cutting' when 'Sales Manager' then 'Sales' when 'Sales Executive' then 'Sales'
    when 'HR Manager' then 'HR' when 'HR Executive' then 'HR' when 'Accountant' then 'Finance' when 'Ironing' then 'Ironing & Packing'
    else department end
 where department is null or department not in ('Production','Ironing & Packing','Cutting','Sales','Management','Staff','Information Technology','Finance','HR');

-- ===== migration_53 (v60) =====
-- migration_53.sql — v60: damaged pieces (during cutting / during stitching). Run after migration_52.sql. Safe to run twice.
create table if not exists cutting_damage (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  item_description text not null,
  damage_date date not null,
  stage text not null check (stage in ('Cutting','Stitching')),
  sizes jsonb not null default '{}',          -- damaged pieces per size
  total integer not null default 0,
  note text,
  logged_by text,
  logged_by_role text,
  created_at timestamptz default now()
);
create index if not exists cutting_damage_order_idx on cutting_damage(order_id, damage_date);
alter table cutting_damage enable row level security;
drop policy if exists "cd_select" on cutting_damage;
create policy "cd_select" on cutting_damage for select using (auth.role() = 'authenticated');
-- no direct writes: everything goes through the functions below

-- Production Manager / Team Lead / GM / Admin (and the Cutting Master or a Cutter for "Cutting") record damage.
create or replace function log_damage(p_order uuid, p_item text, p_date date, p_stage text, p_sizes jsonb, p_note text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; k text; v numeric; v_total integer := 0; v_clean jsonb := '{}'::jsonb;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role is null then return json_build_object('ok', false, 'error', 'Not signed in'); end if;
  if p_stage not in ('Cutting','Stitching') then return json_build_object('ok', false, 'error', 'Choose damaged during cutting or during stitching'); end if;
  if not (is_tl_or_above() or (p_stage = 'Cutting' and v_role in ('cutting_master','cutting'))) then
    return json_build_object('ok', false, 'error', 'Only the Production Manager, a Team Lead, the General Manager or an Admin can record damaged pieces');
  end if;
  if not exists (select 1 from orders where id = p_order) then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if coalesce(trim(p_item), '') = '' then return json_build_object('ok', false, 'error', 'Choose the order item'); end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then return json_build_object('ok', false, 'error', 'Choose today or an earlier date'); end if;
  for k, v in select key, nullif(value, '')::numeric from jsonb_each_text(coalesce(p_sizes, '{}'::jsonb)) loop
    if coalesce(v, 0) <= 0 then continue; end if;
    if v <> trunc(v) then return json_build_object('ok', false, 'error', 'Size ' || k || ': pieces must be a whole number'); end if;
    v_clean := v_clean || jsonb_build_object(k, v::integer);
    v_total := v_total + v::integer;
  end loop;
  if v_total <= 0 then return json_build_object('ok', false, 'error', 'Enter the damaged pieces for at least one size'); end if;
  insert into cutting_damage (order_id, item_description, damage_date, stage, sizes, total, note, logged_by, logged_by_role)
  values (p_order, trim(p_item), p_date, p_stage, v_clean, v_total, nullif(trim(coalesce(p_note, '')), ''), v_name, v_role);
  return json_build_object('ok', true, 'total', v_total);
end $$;
grant execute on function log_damage(uuid, text, date, text, jsonb, text) to authenticated;

-- Remove a mistaken entry: PM / GM / Admin, or the person who logged it.
create or replace function delete_damage(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare d cutting_damage%rowtype; v_name text;
begin
  select * into d from cutting_damage where id = p_id;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  select name into v_name from profiles where id = auth.uid();
  if not (is_gm_pm_or_admin() or d.logged_by = v_name) then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  delete from cutting_damage where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function delete_damage(uuid) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='cutting_damage') then
    alter publication supabase_realtime add table cutting_damage;
  end if;
end $$;

-- ===== migration_54 (v62) =====
-- migration_54.sql — v62: the Cutting Master / Cutters can add a missing item (and its size range) to an order from the
-- Cutting module, without access to the Orders module. Run after migration_53.sql. Safe to run twice.
create or replace function cutting_add_item(
  p_order uuid, p_description text, p_quantity numeric default 0,
  p_size_mode text default null, p_size_from text default null, p_size_to text default null, p_size_custom text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; o orders%rowtype; v_desc text := trim(coalesce(p_description, ''));
  v_items jsonb; v_idx int := -1; i int; v_new jsonb; v_size jsonb := '{}'::jsonb;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('cutting_master','cutting','admin','hr','gm','pm') then
    return json_build_object('ok', false, 'error', 'Only the Cutting Master, a Cutter, the Production Manager, General Manager or Admin can add items from the Cutting module');
  end if;
  select * into o from orders where id = p_order for update;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Completed','Shipped','Rejected by Customer') then
    return json_build_object('ok', false, 'error', 'This order is already ' || o.status || '; items can no longer be added');
  end if;
  if v_desc = '' then return json_build_object('ok', false, 'error', 'Enter the item name'); end if;
  if coalesce(p_quantity, 0) < 0 then return json_build_object('ok', false, 'error', 'Quantity cannot be negative'); end if;

  if coalesce(p_size_mode, '') <> '' then
    if p_size_mode not in ('num','let','custom') then return json_build_object('ok', false, 'error', 'Unknown size range type'); end if;
    if p_size_mode = 'custom' and coalesce(trim(p_size_custom), '') = '' then return json_build_object('ok', false, 'error', 'Enter the custom sizes'); end if;
    if p_size_mode in ('num','let') and (coalesce(trim(p_size_from), '') = '' or coalesce(trim(p_size_to), '') = '') then
      return json_build_object('ok', false, 'error', 'Enter the size range from and to'); end if;
    if p_size_mode = 'num' and (p_size_from !~ '^[0-9]+$' or p_size_to !~ '^[0-9]+$' or p_size_from::int > p_size_to::int or p_size_to::int > 200) then
      return json_build_object('ok', false, 'error', 'Check the size range numbers'); end if;
    v_size := jsonb_build_object('size_mode', p_size_mode, 'size_from', coalesce(p_size_from, ''), 'size_to', coalesce(p_size_to, ''), 'size_custom', coalesce(p_size_custom, ''));
  end if;

  v_items := coalesce(o.items::jsonb, '[]'::jsonb);
  for i in 0 .. jsonb_array_length(v_items) - 1 loop
    if lower(trim(v_items->i->>'description')) = lower(v_desc) then v_idx := i; exit; end if;
  end loop;

  if v_idx >= 0 then
    -- the item is already on the order: only a missing size range can be filled in
    if coalesce(v_items->v_idx->>'size_mode', '') <> '' then
      return json_build_object('ok', false, 'error', '"' || v_desc || '" is already on this order with a size range');
    end if;
    if v_size = '{}'::jsonb then return json_build_object('ok', false, 'error', '"' || v_desc || '" is already on this order. Add a size range to it, or use a different item name'); end if;
    v_items := jsonb_set(v_items, array[v_idx::text], (v_items->v_idx) || v_size || jsonb_build_object('size_added_by', v_name, 'size_added_by_role', v_role, 'size_added_at', now()));
  else
    v_new := jsonb_build_object('description', v_desc, 'quantity', coalesce(p_quantity, 0)) || v_size
             || jsonb_build_object('added_by', v_name, 'added_by_role', v_role, 'added_at', now());
    v_items := v_items || jsonb_build_array(v_new);
  end if;
  update orders set items = v_items where id = p_order;
  return json_build_object('ok', true, 'existing', v_idx >= 0);
end $$;
grant execute on function cutting_add_item(uuid, text, numeric, text, text, text, text) to authenticated;

-- ===== migration_55 (v64) =====
-- migration_55.sql — v64: leave types + yearly balances, Sundays no longer counted as leave.
-- Run after migration_54.sql. Safe to run twice.

-- ---------- yearly entitlements (edit the numbers here if the policy changes) ----------
create table if not exists leave_entitlements (
  leave_type text primary key check (leave_type in ('Casual','Earned','Sick')),
  days_per_year numeric not null
);
insert into leave_entitlements (leave_type, days_per_year) values ('Casual', 7), ('Earned', 16), ('Sick', 10)
on conflict (leave_type) do nothing;
alter table leave_entitlements enable row level security;
drop policy if exists "leave_ent_select" on leave_entitlements;
create policy "leave_ent_select" on leave_entitlements for select using (auth.role() = 'authenticated');
drop policy if exists "leave_ent_admin" on leave_entitlements;
create policy "leave_ent_admin" on leave_entitlements for update using (is_admin());

alter table leave_requests add column if not exists leave_type text;
alter table leave_requests add column if not exists days numeric;
update leave_requests set leave_type = 'Casual' where leave_type is null;
alter table leave_requests alter column leave_type set default 'Casual';
alter table leave_requests drop constraint if exists leave_requests_type_check;
alter table leave_requests add constraint leave_requests_type_check check (leave_type in ('Casual','Earned','Sick'));

-- days between two dates, Sundays excluded (a Sunday is never a leave day)
create or replace function leave_working_days(p_from date, p_to date) returns numeric
language sql immutable as $$
  select count(*)::numeric from generate_series(p_from, p_to, interval '1 day') d where extract(dow from d) <> 0;
$$;
update leave_requests set days = leave_working_days(start_date, end_date) where days is null;

-- balance for one employee in one calendar year
create or replace function leave_balance(p_employee uuid, p_year int default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare v_year int := coalesce(p_year, extract(year from (now() at time zone 'Asia/Kolkata'))::int); v_me uuid; out json;
begin
  select employee_id into v_me from profiles where id = auth.uid();
  if not (coalesce(is_admin(), false) or coalesce(v_me = p_employee, false) or exists (select 1 from employees e where e.id = p_employee and e.reporting_manager_id = v_me)) then
    raise exception 'Not allowed';
  end if;
  select coalesce(json_agg(json_build_object(
      'leave_type', e.leave_type, 'entitled', e.days_per_year,
      'used', coalesce(u.used, 0), 'pending', coalesce(u.pending, 0),
      'balance', e.days_per_year - coalesce(u.used, 0) - coalesce(u.pending, 0)) order by case e.leave_type when 'Casual' then 1 when 'Earned' then 2 else 3 end), '[]'::json)
  into out
  from leave_entitlements e
  left join (
    select leave_type, sum(days) filter (where status = 'Approved') used, sum(days) filter (where status = 'Pending') pending
    from leave_requests where employee_id = p_employee and extract(year from start_date) = v_year group by leave_type) u on u.leave_type = e.leave_type;
  return out;
end $$;
grant execute on function leave_balance(uuid, int) to authenticated;

-- every request: type required, Sundays excluded from the day count, and not more than the balance left
create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_used numeric; v_year int := extract(year from new.start_date)::int;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  if tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date)) then
    select days_per_year into v_ent from leave_entitlements where leave_type = new.leave_type;
    select coalesce(sum(days), 0) into v_used from leave_requests
      where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
        and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave left this year (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, new.days;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists leave_request_check_trg on leave_requests;
create trigger leave_request_check_trg before insert or update on leave_requests
  for each row execute function leave_request_check();

-- approved leave -> Attendance "Leave", never on Sundays
create or replace function sync_leave_to_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Approved' and old.status is distinct from 'Approved' then
    insert into attendance (employee_id, date, status)
    select new.employee_id, d::date, 'Leave'
    from generate_series(new.start_date, new.end_date, interval '1 day') d
    where extract(dow from d) <> 0
    on conflict (employee_id, date) do update set status = 'Leave'
      where attendance.check_in is null;      -- never overwrite a real punch
  elsif old.status = 'Approved' and new.status is distinct from 'Approved' then
    delete from attendance
    where employee_id = new.employee_id and date between new.start_date and new.end_date
      and status = 'Leave' and check_in is null;
  end if;
  return new;
end;
$$;

-- clean up: "Leave" rows that were written on Sundays
delete from attendance where status = 'Leave' and check_in is null and extract(dow from date) = 0;

-- ===== migration_56 (v64) =====
-- migration_56.sql — v64: Measurements module (schools -> students -> garment sizes and measurements).
-- Run after migration_55.sql. Safe to run twice.
create or replace function can_measure() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid()
                 and role in ('admin','hr','gm','pm','tl','cutting_master','cutting','sales_manager','sales'));
$$;
create or replace function can_manage_measure() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid()
                 and role in ('admin','hr','gm','pm','cutting_master','sales_manager'));
$$;

-- the garments measured and the measurements taken for each (anyone who measures can add more)
create table if not exists measurement_items (
  name text primary key,
  fields text[] not null default '{}',
  sort_no int not null default 100,
  created_by text,
  created_at timestamptz default now()
);
insert into measurement_items (name, fields, sort_no) values
  ('Shirt',   array['Length','Shoulder','Chest'], 10),
  ('T-Shirt', array['Length','Shoulder','Chest'], 20),
  ('Pant',    array['Waist','Length'], 30),
  ('Short',   array['Waist','Length'], 40),
  ('Skirt',   array['Waist','Length'], 50),
  ('Coat',    array['Length','Shoulder','Chest','Sleeve'], 60)
on conflict (name) do nothing;

create table if not exists measurement_schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  place text,
  contact text,
  order_id uuid references orders(id) on delete set null,
  notes text,
  created_by text,
  created_at timestamptz default now()
);
create table if not exists measurement_students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references measurement_schools(id) on delete cascade,
  student_name text not null,
  class_name text,
  section text,
  roll_no text,
  gender text,
  notes text,
  created_by text,
  created_at timestamptz default now()
);
create index if not exists measurement_students_school_idx on measurement_students(school_id);
create table if not exists measurement_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references measurement_students(id) on delete cascade,
  item text not null,
  size text,                         -- the size label, e.g. 32 / M — what the lists are filtered and counted by
  m jsonb not null default '{}',     -- the measurements, e.g. {"Length": "24", "Chest": "30"}
  created_by text,
  updated_at timestamptz default now(),
  unique (student_id, item)
);
create index if not exists measurement_records_student_idx on measurement_records(student_id);

alter table measurement_items enable row level security;
alter table measurement_schools enable row level security;
alter table measurement_students enable row level security;
alter table measurement_records enable row level security;

do $$ declare t text; begin
  foreach t in array array['measurement_schools','measurement_students','measurement_records','measurement_items'] loop
    execute format('drop policy if exists "%1$s_select" on %1$s', t);
    execute format('drop policy if exists "%1$s_insert" on %1$s', t);
    execute format('drop policy if exists "%1$s_update" on %1$s', t);
    execute format('drop policy if exists "%1$s_delete" on %1$s', t);
    execute format('create policy "%1$s_select" on %1$s for select using (can_measure())', t);
    execute format('create policy "%1$s_insert" on %1$s for insert with check (can_measure())', t);
    execute format('create policy "%1$s_update" on %1$s for update using (can_measure())', t);
    execute format('create policy "%1$s_delete" on %1$s for delete using (can_manage_measure())', t);
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array['measurement_schools','measurement_students','measurement_records','measurement_items'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
-- migration_57.sql — v65: measurements belong to an ORDER (no separate school list). Run after migration_56.sql. Safe to run twice.
alter table measurement_students add column if not exists order_id uuid references orders(id) on delete cascade;
alter table measurement_students alter column school_id drop not null;
create index if not exists measurement_students_order_idx on measurement_students(order_id);
-- students entered under a school that was linked to an order move to that order
update measurement_students s set order_id = sc.order_id
from measurement_schools sc where s.school_id = sc.id and s.order_id is null and sc.order_id is not null;
-- migration_58.sql — v67: "Leave without pay" request type. Run after migration_57.sql. Safe to run twice.
-- Salary is monthly ÷ 30 per day; leave from the balance is not deducted, leave without pay is.
alter table leave_requests drop constraint if exists leave_requests_type_check;
alter table leave_requests add constraint leave_requests_type_check check (leave_type in ('Casual','Earned','Sick','Unpaid'));

create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_used numeric; v_year int := extract(year from new.start_date)::int;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  -- leave without pay has no balance to check
  if new.leave_type <> 'Unpaid' and (tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date))) then
    select days_per_year into v_ent from leave_entitlements where leave_type = new.leave_type;
    select coalesce(sum(days), 0) into v_used from leave_requests
      where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
        and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave left this year (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, new.days;
    end if;
  end if;
  return new;
end $$;

-- approved leave -> Attendance ("Leave", or "Unpaid Leave" for leave without pay), never on Sundays
create or replace function sync_leave_to_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_st text;
begin
  if new.status = 'Approved' and old.status is distinct from 'Approved' then
    v_st := case when new.leave_type = 'Unpaid' then 'Unpaid Leave' else 'Leave' end;
    insert into attendance (employee_id, date, status)
    select new.employee_id, d::date, v_st
    from generate_series(new.start_date, new.end_date, interval '1 day') d
    where extract(dow from d) <> 0
    on conflict (employee_id, date) do update set status = v_st
      where attendance.check_in is null;      -- never overwrite a real punch
  elsif old.status = 'Approved' and new.status is distinct from 'Approved' then
    delete from attendance
    where employee_id = new.employee_id and date between new.start_date and new.end_date
      and status in ('Leave','Unpaid Leave') and check_in is null;
  end if;
  return new;
end;
$$;
-- migration_59.sql — v68: customers see their order's student measurements from the tracking link. Run after migration_58.sql.
-- Read-only; needs the order number + tracking code, like the dispatch / payments pages.
create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
grant execute on function public_order_measurements(text, text) to anon, authenticated;
-- migration_60.sql — v70: Earned leave is 4 days per QUARTER (not 16 a year). Run after migration_59.sql. Safe to run twice.
-- * Earned leave balance covers only the current quarter (Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec); it does not carry over.
--   A new quarter starts again at 4 (the "credit").
-- * Attendance bonus (worked out in Payroll, no table needed): a full quarter with no absent / leave / half-day / unmarked
--   day pays the 4 unused earned-leave days (4 × monthly salary ÷ 30) with the first month's salary of the next quarter.
-- Casual (7) and Sick (10) stay yearly.
alter table leave_entitlements add column if not exists period text not null default 'year';
alter table leave_entitlements drop constraint if exists leave_entitlements_period_check;
alter table leave_entitlements add constraint leave_entitlements_period_check check (period in ('year','quarter'));
update leave_entitlements set days_per_year = 4, period = 'quarter' where leave_type = 'Earned';

-- balance for one employee: yearly types for the year, earned leave for the current quarter only
create or replace function leave_balance(p_employee uuid, p_year int default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_year int := coalesce(p_year, extract(year from v_today)::int);
  v_qs date := date_trunc('quarter', v_today)::date;
  v_me uuid; out json;
begin
  select employee_id into v_me from profiles where id = auth.uid();
  if not (coalesce(is_admin(), false) or coalesce(v_me = p_employee, false) or exists (select 1 from employees e where e.id = p_employee and e.reporting_manager_id = v_me)) then
    raise exception 'Not allowed';
  end if;
  select coalesce(json_agg(json_build_object(
      'leave_type', e.leave_type, 'entitled', e.days_per_year, 'period', e.period,
      'used', coalesce(u.used, 0), 'pending', coalesce(u.pending, 0),
      'balance', e.days_per_year - coalesce(u.used, 0) - coalesce(u.pending, 0)) order by case e.leave_type when 'Casual' then 1 when 'Earned' then 2 else 3 end), '[]'::json)
  into out
  from leave_entitlements e
  left join lateral (
    select sum(r.days) filter (where r.status = 'Approved') used, sum(r.days) filter (where r.status = 'Pending') pending
    from leave_requests r
    where r.employee_id = p_employee and r.leave_type = e.leave_type
      and case when e.period = 'quarter' then r.start_date >= v_qs and r.start_date < (v_qs + interval '3 months')::date
               else extract(year from r.start_date) = v_year end) u on true;
  return out;
end $$;
grant execute on function leave_balance(uuid, int) to authenticated;

-- every request: type required, Sundays excluded, within the balance; earned leave must stay inside one quarter
create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_per text; v_used numeric; v_year int := extract(year from new.start_date)::int; v_qs date; v_qe date;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  if new.leave_type <> 'Unpaid' and (tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date))) then
    select days_per_year, period into v_ent, v_per from leave_entitlements where leave_type = new.leave_type;
    if v_per = 'quarter' then
      v_qs := date_trunc('quarter', new.start_date)::date; v_qe := (v_qs + interval '3 months')::date;
      if new.end_date >= v_qe then raise exception 'Earned leave is given per quarter: please raise a separate request for each quarter'; end if;
      select coalesce(sum(days), 0) into v_used from leave_requests
        where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
          and start_date >= v_qs and start_date < v_qe and (tg_op = 'INSERT' or id <> new.id);
    else
      select coalesce(sum(days), 0) into v_used from leave_requests
        where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
          and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    end if;
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave left % (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, case when v_per = 'quarter' then 'this quarter' else 'this year' end, new.days;
    end if;
  end if;
  return new;
end $$;
-- migration_61.sql — v71: casual leave is EARNED MONTH BY MONTH (7 a year = 7/12 ≈ 0.58 a month from the joining month),
-- earned leave can no longer be applied for (it is paid as the attendance bonus), sick leave is capped at 2 days a month.
-- Run after migration_60.sql. Safe to run twice.
alter table leave_entitlements drop constraint if exists leave_entitlements_period_check;
alter table leave_entitlements add constraint leave_entitlements_period_check check (period in ('year','quarter','accrual'));
update leave_entitlements set period = 'accrual', days_per_year = 7 where leave_type = 'Casual';

-- casual leave earned so far in a year: 7/12 per month from the joining month (or January) up to this month
create or replace function leave_accrued(p_employee uuid, p_year int, p_per_year numeric default 7) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_join date; v_from date; v_to date; v_months int;
begin
  select join_date into v_join from employees where id = p_employee;
  v_from := greatest(make_date(p_year, 1, 1), date_trunc('month', coalesce(v_join, make_date(p_year, 1, 1)))::date);
  v_to := case when p_year < extract(year from v_today)::int then make_date(p_year, 12, 1)
               when p_year > extract(year from v_today)::int then make_date(p_year, 1, 1) - 1
               else date_trunc('month', v_today)::date end;
  if v_to < v_from then return 0; end if;
  v_months := (extract(year from v_to)::int - extract(year from v_from)::int) * 12 + extract(month from v_to)::int - extract(month from v_from)::int + 1;
  return round(p_per_year * v_months / 12.0, 2);
end $$;
grant execute on function leave_accrued(uuid, int, numeric) to authenticated;

create or replace function leave_balance(p_employee uuid, p_year int default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_year int := coalesce(p_year, extract(year from v_today)::int);
  v_qs date := date_trunc('quarter', v_today)::date;
  v_me uuid; out json;
begin
  select employee_id into v_me from profiles where id = auth.uid();
  if not (coalesce(is_admin(), false) or coalesce(v_me = p_employee, false) or exists (select 1 from employees e where e.id = p_employee and e.reporting_manager_id = v_me)) then
    raise exception 'Not allowed';
  end if;
  select coalesce(json_agg(json_build_object(
      'leave_type', e.leave_type, 'period', e.period, 'yearly', e.days_per_year,
      'entitled', case when e.period = 'accrual' then leave_accrued(p_employee, v_year, e.days_per_year) else e.days_per_year end,
      'applicable', e.leave_type <> 'Earned',
      'used', coalesce(u.used, 0), 'pending', coalesce(u.pending, 0),
      'balance', greatest(0, (case when e.period = 'accrual' then leave_accrued(p_employee, v_year, e.days_per_year) else e.days_per_year end) - coalesce(u.used, 0) - coalesce(u.pending, 0))
    ) order by case e.leave_type when 'Casual' then 1 when 'Earned' then 2 else 3 end), '[]'::json)
  into out
  from leave_entitlements e
  left join lateral (
    select sum(r.days) filter (where r.status = 'Approved') used, sum(r.days) filter (where r.status = 'Pending') pending
    from leave_requests r
    where r.employee_id = p_employee and r.leave_type = e.leave_type
      and case when e.period = 'quarter' then r.start_date >= v_qs and r.start_date < (v_qs + interval '3 months')::date
               else extract(year from r.start_date) = v_year end) u on true;
  return out;
end $$;
grant execute on function leave_balance(uuid, int) to authenticated;

create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_per text; v_used numeric; v_year int := extract(year from new.start_date)::int; v_ms date; v_me date;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  if tg_op = 'INSERT' and new.leave_type = 'Earned' then
    raise exception 'Earned leave cannot be applied for: it is paid as an attendance bonus when there is no leave or absence in a quarter';
  end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  if new.leave_type <> 'Unpaid' and new.leave_type <> 'Earned' and (tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date))) then
    select days_per_year, period into v_ent, v_per from leave_entitlements where leave_type = new.leave_type;
    if new.leave_type = 'Sick' then   -- at most 2 sick days in a month
      v_ms := date_trunc('month', new.start_date)::date; v_me := (v_ms + interval '1 month')::date;
      if new.end_date >= v_me then raise exception 'Sick leave: please raise a separate request for each month'; end if;
      select coalesce(sum(days), 0) into v_used from leave_requests
        where employee_id = new.employee_id and leave_type = 'Sick' and status in ('Approved','Pending')
          and start_date >= v_ms and start_date < v_me and (tg_op = 'INSERT' or id <> new.id);
      if v_used + new.days > 2 then
        raise exception 'Sick leave is limited to 2 days a month (% already taken or pending this month, % requested)', v_used, new.days;
      end if;
    end if;
    if v_per = 'accrual' then v_ent := leave_accrued(new.employee_id, v_year, v_ent); end if;
    select coalesce(sum(days), 0) into v_used from leave_requests
      where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
        and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave available (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, new.days;
    end if;
  end if;
  return new;
end $$;
-- migration_62.sql — v72: public holidays. Run after migration_61.sql. Safe to run twice.
-- "public" = paid day off (no deduction, not counted as leave); "optional" = shown on the calendar only.
create table if not exists holidays (
  date date primary key,
  name text not null,
  kind text not null default 'public' check (kind in ('public','optional')),
  created_at timestamptz default now()
);
alter table holidays enable row level security;
drop policy if exists holidays_read on holidays;
create policy holidays_read on holidays for select to authenticated using (true);
drop policy if exists holidays_write on holidays;
create policy holidays_write on holidays for all to authenticated
  using (coalesce(is_admin(), false) or exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('hr','gm')))
  with check (coalesce(is_admin(), false) or exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('hr','gm')));

insert into holidays (date, name, kind) values
  ('2026-12-25','Christmas','public'),
  ('2027-01-14','Bhogi','optional'),
  ('2027-01-15','Makara Sankranti','public'),
  ('2027-01-26','Republic Day','public'),
  ('2027-04-07','Ugadi','optional'),
  ('2027-08-13','Varalakshmi Vratham','optional'),
  ('2027-08-15','Independence Day & Eid-e-Milad (tentative)','public'),
  ('2027-09-04','Vinayaka Chavithi','public'),
  ('2027-10-02','Mahatma Gandhi Jayanti','public'),
  ('2027-10-09','Vijaya Dashami (Dussehra)','public'),
  ('2027-10-29','Deepavali','public'),
  ('2027-12-25','Christmas','public')
on conflict (date) do nothing;

-- leave days skip Sundays and public holidays (no longer immutable: it reads the holidays table)
create or replace function leave_working_days(p_from date, p_to date) returns numeric
language sql stable security definer set search_path = public as $$
  select count(*)::numeric from generate_series(p_from, p_to, interval '1 day') d
  where extract(dow from d) <> 0 and not exists (select 1 from holidays h where h.date = d::date and h.kind = 'public');
$$;
-- v76: Customer details (GSTIN, contacts) built from orders, order value vs invoice fix, yearly commission target,
-- vendors auto-filled from purchase requests, HSN/GST on invoices. Run after migration_62.sql. Safe to re-run.

-- ---------- customers: more details + extra contacts ----------
alter table sales_customers add column if not exists gstin text;
alter table sales_customers add column if not exists email text;
alter table sales_customers add column if not exists address text;
alter table sales_customers add column if not exists credit_limit numeric;

create table if not exists customer_contacts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references sales_customers(id) on delete cascade,
  name text not null,
  designation text,
  phone text,
  email text,
  notes text,
  created_at timestamptz default now()
);
alter table customer_contacts enable row level security;
drop policy if exists "customer_contacts_select" on customer_contacts;
drop policy if exists "customer_contacts_insert" on customer_contacts;
drop policy if exists "customer_contacts_update" on customer_contacts;
drop policy if exists "customer_contacts_delete" on customer_contacts;
create policy "customer_contacts_select" on customer_contacts for select using (auth.role() = 'authenticated');
create policy "customer_contacts_insert" on customer_contacts for insert with check (is_sales_or_admin());
create policy "customer_contacts_update" on customer_contacts for update using (is_sales_or_admin());
create policy "customer_contacts_delete" on customer_contacts for delete using (is_sales_or_admin());
do $$ begin alter publication supabase_realtime add table customer_contacts; exception when others then null; end $$;

-- every customer name used on an order becomes a customer record (no duplicates, case/space-insensitive)
create or replace function sync_customers_from_orders() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with ins as (
    insert into sales_customers (name)
    select distinct on (lower(btrim(o.customer_name))) btrim(o.customer_name)
      from orders o
     where nullif(btrim(o.customer_name), '') is not null
       and not exists (select 1 from sales_customers c where lower(btrim(c.name)) = lower(btrim(o.customer_name)))
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;
grant execute on function sync_customers_from_orders() to authenticated;

create or replace function trg_order_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(btrim(new.customer_name), '') is not null
     and not exists (select 1 from sales_customers c where lower(btrim(c.name)) = lower(btrim(new.customer_name))) then
    insert into sales_customers (name) values (btrim(new.customer_name));
  end if;
  return new;
end $$;
drop trigger if exists orders_customer_sync on orders;
create trigger orders_customer_sync after insert or update of customer_name on orders
  for each row execute function trg_order_customer();
select sync_customers_from_orders();

-- ---------- invoices: HSN / GST ----------
alter table invoices add column if not exists gst_type text;            -- null/'none' | 'intra' (CGST+SGST) | 'inter' (IGST)
alter table invoices add column if not exists taxable_value numeric;    -- amount before GST
alter table invoices add column if not exists gst_amount numeric default 0;
alter table invoices add column if not exists customer_gstin text;
alter table invoices add column if not exists place_of_supply text;
-- items jsonb now also carries hsn_code and gst_rate per line; `amount` stays the total payable (incl. GST)

-- ---------- order value: the invoice (before GST) wins when it is larger than the agreed value ----------
create or replace function commission_order_value(p_order uuid, p_value numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(coalesce(p_value, 0),
                  coalesce((select sum(coalesce(taxable_value, amount)) from invoices where linked_order_id = p_order), 0))
$$;

create or replace function sales_order_tracking() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; fin boolean := is_finance_admin();
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_date desc nulls last, t.order_number desc), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.order_date, o.due_date, o.status,
           l.lead_number, os.lead_id, os.salesperson_id, e.name as salesperson_name,
           commission_order_value(o.id, os.order_value) as order_value,
           os.order_value as agreed_value,
           coalesce((select sum(nullif(i->>'quantity','')::numeric) from jsonb_array_elements(coalesce(o.items,'[]'::jsonb)) i), 0) as ordered_qty,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id), 0) as delivered_qty,
           case when fin then (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) end as invoiced,
           case when fin then (select coalesce(sum(coalesce(taxable_value, amount)),0) from invoices v where v.linked_order_id = o.id) end as invoiced_before_gst,
           case when fin then (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) end as received,
           case
             when (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) = 0 then 'Not invoiced'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) >= (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id) then 'Paid'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) > 0 then 'Part paid'
             else 'Invoiced' end as invoice_state,
           (select status from sales_commissions c where c.order_id = o.id) as commission_status,
           (select amount from sales_commissions c where c.order_id = o.id) as commission_amount
      from order_sales os
      join orders o on o.id = os.order_id
      left join sales_leads l on l.id = os.lead_id
      left join employees e on e.id = os.salesperson_id
     where is_sales_finance_viewer() or os.salesperson_id = my_employee_id()
  ) t;
  return out;
end $$;
grant execute on function sales_order_tracking() to authenticated;

-- ---------- commission: the 5,00,000 target is for the whole financial year (Apr-Mar) ----------
update commission_settings set period = 'year', updated_at = now() where id = 1 and period = 'month';
alter table commission_settings alter column period set default 'year';
select refresh_all_commissions();

-- ---------- vendors fill themselves from purchase requests ----------
alter table vendors add column if not exists source text;

create or replace function sync_vendor_from_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare vn text := nullif(btrim(coalesce(new.vendor, '')), '');
begin
  if vn is not null and not exists (select 1 from vendors v where lower(btrim(v.name)) = lower(vn)) then
    insert into vendors (name, supplier_type, source, created_by)
    values (vn, case new.category when 'Machine' then 'Machines' when 'Fabric' then 'Fabric'
                  when 'Spare Parts' then 'Spare Parts' when 'Accessories' then 'Accessories' else 'Other' end,
            'purchase_request', new.requested_by);
  end if;
  return new;
end $$;
drop trigger if exists purchase_request_vendor_sync on purchase_requests;
create trigger purchase_request_vendor_sync after insert or update of vendor on purchase_requests
  for each row execute function sync_vendor_from_request();

-- backfill from existing requests
insert into vendors (name, supplier_type, source)
select distinct on (lower(btrim(r.vendor))) btrim(r.vendor),
       case r.category when 'Machine' then 'Machines' when 'Fabric' then 'Fabric' when 'Spare Parts' then 'Spare Parts' when 'Accessories' then 'Accessories' else 'Other' end,
       'purchase_request'
  from purchase_requests r
 where nullif(btrim(coalesce(r.vendor,'')), '') is not null
   and not exists (select 1 from vendors v where lower(btrim(v.name)) = lower(btrim(r.vendor)));
-- v77: barcodes on order items, finished-goods stock per order, own products with barcodes + sale stock deduction.
-- Run after migration_63.sql. Safe to re-run.

create or replace function stock_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','hr','gm','pm','cutting_master','finance','tl'))
$$;

-- ---------- barcodes for order items ----------
create table if not exists item_barcodes (
  code text primary key,
  order_id uuid not null references orders(id) on delete cascade,
  item_index int not null,
  item_description text not null,
  created_at timestamptz default now(),
  unique (order_id, item_index)
);
alter table item_barcodes enable row level security;
drop policy if exists "item_barcodes_select" on item_barcodes;
create policy "item_barcodes_select" on item_barcodes for select using (stock_user());

create or replace function ensure_order_barcodes(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; i int := 0; it jsonb; c text; base text;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select * into o from orders where id = p_order;
  if not found then return '[]'::jsonb; end if;
  base := 'O' || regexp_replace(coalesce(o.order_number, ''), '[^0-9A-Za-z]', '', 'g');
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    i := i + 1;
    c := base || '-' || i;
    if exists (select 1 from item_barcodes b where b.code = c and b.order_id <> p_order) then c := c || 'X' || substr(p_order::text, 1, 4); end if;
    insert into item_barcodes (code, order_id, item_index, item_description)
    values (c, p_order, i, coalesce(it->>'description', 'Item ' || i))
    on conflict (order_id, item_index) do update set item_description = excluded.item_description;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.item_index) from item_barcodes b where b.order_id = p_order), '[]'::jsonb);
end $$;
grant execute on function ensure_order_barcodes(uuid) to authenticated;

-- ---------- finished goods (dresses made) per order ----------
create table if not exists finished_goods_log (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_description text not null,
  kind text not null check (kind in ('in','out')),
  qty numeric not null check (qty > 0),
  source text not null default 'manual' check (source in ('scan','manual','production')),
  note text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
create index if not exists finished_goods_log_order on finished_goods_log(order_id);
alter table finished_goods_log enable row level security;
drop policy if exists "fg_log_select" on finished_goods_log;
create policy "fg_log_select" on finished_goods_log for select using (stock_user());

-- one row per order item: ordered, stitched (production), in store, dispatched, balance
create or replace function fg_items(p_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_number desc, t.item_index), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.status, x.idx::int as item_index, x.it->>'description' as item_description,
           coalesce(nullif(x.it->>'quantity','')::numeric, 0) as ordered,
           coalesce((select sum(quantity) from order_progress p where p.order_id = o.id and p.item_description = x.it->>'description'), 0) as stitched,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'in'), 0) as made,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id and d.item_description = x.it->>'description'), 0) as delivered,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'out'), 0) as scanned_out,
           (select code from item_barcodes b where b.order_id = o.id and b.item_index = x.idx::int) as barcode
      from orders o
      cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as x(it, idx)
     where (p_order is null or o.id = p_order)
       and (p_order is not null or o.status not in ('Rejected by Customer'))
  ) t;
  -- dispatched = whichever is larger: recorded deliveries or scanned/manual out; balance = made - dispatched
  return (select coalesce(jsonb_agg(e || jsonb_build_object(
            'dispatched', greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric),
            'balance', (e->>'made')::numeric - greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric))), '[]'::jsonb)
            from jsonb_array_elements(out) e);
end $$;
grant execute on function fg_items(uuid) to authenticated;

create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then
    return jsonb_build_object('ok', false, 'error', 'Only ' || bal || ' in finished stock for this item.');
  end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text) to authenticated;

-- bring the store count up to what production has stitched
create or replace function fg_take_production(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e jsonb; gap numeric; n int := 0;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  for e in select * from jsonb_array_elements(fg_items(p_order)) loop
    gap := (e->>'stitched')::numeric - (e->>'made')::numeric;
    if gap > 0 then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, created_by)
      values (p_order, e->>'item_description', 'in', gap, 'production', 'Taken from production count', auth.uid());
      n := n + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'items', n);
end $$;
grant execute on function fg_take_production(uuid) to authenticated;

-- ---------- own products ----------
create sequence if not exists own_product_seq start 1;
create table if not exists own_products (
  id uuid primary key default gen_random_uuid(),
  barcode text unique not null default ('P' || lpad(nextval('own_product_seq')::text, 6, '0')),
  name text not null,
  category text not null default 'Kids wear',        -- Kids wear | Women wear | Doctors dress | Other
  size text,
  color text,
  price numeric not null default 0,                  -- selling price before GST
  gst_rate numeric not null default 0,
  hsn_code text,
  stock_qty numeric not null default 0,
  reorder_level numeric not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);
create table if not exists product_moves (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references own_products(id) on delete cascade,
  qty numeric not null,                              -- + stock in, - stock out
  reason text not null check (reason in ('sale','stock_in','adjust')),
  invoice_id uuid,
  note text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
create index if not exists product_moves_invoice on product_moves(invoice_id);
alter table own_products enable row level security;
alter table product_moves enable row level security;
drop policy if exists "own_products_select" on own_products;
drop policy if exists "product_moves_select" on product_moves;
create policy "own_products_select" on own_products for select using (stock_user());
create policy "product_moves_select" on product_moves for select using (stock_user());
do $$ begin alter publication supabase_realtime add table own_products; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table finished_goods_log; exception when others then null; end $$;

create or replace function save_product(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid uuid := nullif(p->>'id','')::uuid; opening numeric := coalesce(nullif(p->>'opening_stock','')::numeric, 0);
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if nullif(btrim(p->>'name'), '') is null then return jsonb_build_object('ok', false, 'error', 'Enter the product name.'); end if;
  if pid is null then
    insert into own_products (name, category, size, color, price, gst_rate, hsn_code, reorder_level, stock_qty)
    values (btrim(p->>'name'), coalesce(nullif(p->>'category',''), 'Other'), nullif(p->>'size',''), nullif(p->>'color',''),
            coalesce(nullif(p->>'price','')::numeric, 0), coalesce(nullif(p->>'gst_rate','')::numeric, 0), nullif(p->>'hsn_code',''),
            coalesce(nullif(p->>'reorder_level','')::numeric, 0), opening)
    returning id into pid;
    if opening <> 0 then insert into product_moves (product_id, qty, reason, note, created_by) values (pid, opening, 'stock_in', 'Opening stock', auth.uid()); end if;
  else
    update own_products set name = btrim(p->>'name'), category = coalesce(nullif(p->>'category',''), category), size = nullif(p->>'size',''),
           color = nullif(p->>'color',''), price = coalesce(nullif(p->>'price','')::numeric, 0), gst_rate = coalesce(nullif(p->>'gst_rate','')::numeric, 0),
           hsn_code = nullif(p->>'hsn_code',''), reorder_level = coalesce(nullif(p->>'reorder_level','')::numeric, 0),
           active = coalesce((p->>'active')::boolean, active)
     where id = pid;
  end if;
  return jsonb_build_object('ok', true, 'id', pid);
end $$;
grant execute on function save_product(jsonb) to authenticated;

create or replace function product_adjust(p_product uuid, p_qty numeric, p_reason text default 'stock_in', p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur numeric;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if coalesce(p_qty, 0) = 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity.'); end if;
  select stock_qty into cur from own_products where id = p_product for update;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Product not found.'); end if;
  if cur + p_qty < 0 then return jsonb_build_object('ok', false, 'error', 'Only ' || cur || ' in stock.'); end if;
  update own_products set stock_qty = stock_qty + p_qty where id = p_product;
  insert into product_moves (product_id, qty, reason, note, created_by) values (p_product, p_qty, case when p_reason in ('stock_in','adjust') then p_reason else 'adjust' end, p_note, auth.uid());
  return jsonb_build_object('ok', true, 'stock', cur + p_qty);
end $$;
grant execute on function product_adjust(uuid, numeric, text, text) to authenticated;

-- stock goes down when an invoice with product lines is saved; re-saving or deleting the invoice puts it back first
create or replace function restore_invoice_stock(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  for m in select * from product_moves where invoice_id = p_invoice and reason = 'sale' loop
    update own_products set stock_qty = stock_qty - m.qty where id = m.product_id;   -- m.qty is negative
  end loop;
  delete from product_moves where invoice_id = p_invoice and reason = 'sale';
end $$;
revoke execute on function restore_invoice_stock(uuid) from public, anon, authenticated;

create or replace function record_product_sale(p_invoice uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; pid uuid; q numeric; cur numeric; nm text;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  perform restore_invoice_stock(p_invoice);
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    pid := nullif(l->>'product_id','')::uuid; q := coalesce(nullif(l->>'qty','')::numeric, 0);
    if pid is null or q <= 0 then continue; end if;
    select stock_qty, name into cur, nm from own_products where id = pid for update;
    if cur is null then continue; end if;
    if cur < q then raise exception 'Only % of "%" in stock (invoice needs %).', cur, nm, q; end if;
    update own_products set stock_qty = stock_qty - q where id = pid;
    insert into product_moves (product_id, qty, reason, invoice_id, created_by) values (pid, -q, 'sale', p_invoice, auth.uid());
  end loop;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function record_product_sale(uuid, jsonb) to authenticated;

create or replace function trg_invoice_delete_restore() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform restore_invoice_stock(old.id); return old; end $$;
drop trigger if exists invoice_delete_restore_stock on invoices;
create trigger invoice_delete_restore_stock before delete on invoices for each row execute function trg_invoice_delete_restore();

-- ---------- one scanner for everything ----------
create or replace function scan_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_code, '')); b item_barcodes%rowtype; pr own_products%rowtype; it jsonb;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;
  select * into pr from own_products where barcode = c or upper(barcode) = upper(c);
  if found then return jsonb_build_object('kind', 'product', 'product', to_jsonb(pr)); end if;
  select * into b from item_barcodes where code = c or upper(code) = upper(c);
  if found then
    select e into it from jsonb_array_elements(fg_items(b.order_id)) e where (e->>'item_index')::int = b.item_index;
    return jsonb_build_object('kind', 'order_item', 'item', it);
  end if;
  return jsonb_build_object('kind', 'unknown');
end $$;
grant execute on function scan_code(text) to authenticated;
-- v78: finished-goods balance never goes negative, invoice scans reduce finished stock, unit price for the dress inventory report.
-- Run after migration_64.sql. Safe to re-run.

-- made = what was added to store, but never less than what has gone out (you cannot dispatch what was not made)
create or replace function fg_items(p_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_number desc, t.item_index), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.status, x.idx::int as item_index, x.it->>'description' as item_description,
           coalesce(nullif(x.it->>'quantity','')::numeric, 0) as ordered,
           coalesce((select sum(quantity) from order_progress p where p.order_id = o.id and p.item_description = x.it->>'description'), 0) as stitched,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'in'), 0) as made_logged,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id and d.item_description = x.it->>'description'), 0) as delivered,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'out'), 0) as scanned_out,
           coalesce((select avg(nullif(ii->>'price','')::numeric) from invoices v, jsonb_array_elements(coalesce(v.items,'[]'::jsonb)) ii
                      where v.linked_order_id = o.id and ii->>'description' = x.it->>'description' and nullif(ii->>'price','')::numeric > 0),
                    nullif(x.it->>'price','')::numeric, 0) as unit_price,
           (select code from item_barcodes b where b.order_id = o.id and b.item_index = x.idx::int) as barcode
      from orders o
      cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as x(it, idx)
     where (p_order is null or o.id = p_order)
       and (p_order is not null or o.status not in ('Rejected by Customer'))
  ) t;
  return (select coalesce(jsonb_agg(e || jsonb_build_object(
            'dispatched', greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric),
            'made', greatest((e->>'made_logged')::numeric, (e->>'delivered')::numeric, (e->>'scanned_out')::numeric),
            'balance', greatest((e->>'made_logged')::numeric, (e->>'delivered')::numeric, (e->>'scanned_out')::numeric)
                       - greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric))), '[]'::jsonb)
            from jsonb_array_elements(out) e);
end $$;
grant execute on function fg_items(uuid) to authenticated;

-- scanning order-item barcodes on an invoice counts those dresses as sold (out of finished stock); re-saving replaces them
create or replace function fg_invoice_sync(p_invoice uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; q numeric;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  delete from finished_goods_log where note = 'invoice:' || p_invoice::text;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    q := coalesce(nullif(l->>'qty','')::numeric, 0);
    if q > 0 and nullif(l->>'order_id','') is not null then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, created_by)
      values ((l->>'order_id')::uuid, l->>'item', 'out', q, 'scan', 'invoice:' || p_invoice::text, auth.uid());
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function fg_invoice_sync(uuid, jsonb) to authenticated;

create or replace function trg_invoice_delete_fg() returns trigger
language plpgsql security definer set search_path = public as $$
begin delete from finished_goods_log where note = 'invoice:' || old.id::text; return old; end $$;
drop trigger if exists invoice_delete_fg on invoices;
create trigger invoice_delete_fg before delete on invoices for each row execute function trg_invoice_delete_fg();

-- v80: dresses stitched in production count as made automatically (Made = stitched + any extra added/scanned in; never below what was dispatched).
-- Run after migration_65.sql. Safe to re-run.

create or replace function fg_items(p_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_number desc, t.item_index), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.status, x.idx::int as item_index, x.it->>'description' as item_description,
           coalesce(nullif(x.it->>'quantity','')::numeric, 0) as ordered,
           coalesce((select sum(quantity) from order_progress p where p.order_id = o.id and p.item_description = x.it->>'description'), 0) as stitched,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'in' and l.source <> 'production'), 0) as made_logged,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id and d.item_description = x.it->>'description'), 0) as delivered,
           coalesce((select sum(qty) from finished_goods_log l where l.order_id = o.id and l.item_description = x.it->>'description' and l.kind = 'out'), 0) as scanned_out,
           coalesce((select avg(nullif(ii->>'price','')::numeric) from invoices v, jsonb_array_elements(coalesce(v.items,'[]'::jsonb)) ii
                      where v.linked_order_id = o.id and ii->>'description' = x.it->>'description' and nullif(ii->>'price','')::numeric > 0),
                    nullif(x.it->>'price','')::numeric, 0) as unit_price,
           (select code from item_barcodes b where b.order_id = o.id and b.item_index = x.idx::int) as barcode
      from orders o
      cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality as x(it, idx)
     where (p_order is null or o.id = p_order)
       and (p_order is not null or o.status not in ('Rejected by Customer'))
  ) t;
  return (select coalesce(jsonb_agg(e || jsonb_build_object(
            'dispatched', greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric),
            'made', greatest((e->>'stitched')::numeric + (e->>'made_logged')::numeric, (e->>'delivered')::numeric, (e->>'scanned_out')::numeric),
            'balance', greatest((e->>'stitched')::numeric + (e->>'made_logged')::numeric, (e->>'delivered')::numeric, (e->>'scanned_out')::numeric)
                       - greatest((e->>'delivered')::numeric, (e->>'scanned_out')::numeric))), '[]'::jsonb)
            from jsonb_array_elements(out) e);
end $$;
grant execute on function fg_items(uuid) to authenticated;

-- v81: fabric history log. Fabric whose stock reaches zero moves from Inventory to Inventory -> History Logs together with
-- when it was bought, from which vendor, how much, and which orders used it. Run after migration_66.sql. Safe to re-run.

create table if not exists fabric_receipts (
  id uuid primary key default gen_random_uuid(),
  fabric_id uuid references inventory_fabric(id) on delete set null,
  request_id uuid references purchase_requests(id) on delete set null,
  vendor text,
  kg numeric not null default 0,
  meters numeric not null default 0,
  amount numeric,
  received_on date,
  received_by text,
  fabric_label text,
  order_id uuid references orders(id) on delete set null,   -- order the purchase was requested for, if any
  created_at timestamptz default now()
);
create index if not exists fabric_receipts_fabric on fabric_receipts(fabric_id);
alter table fabric_receipts enable row level security;
drop policy if exists "fabric_receipts_select" on fabric_receipts;
create policy "fabric_receipts_select" on fabric_receipts for select using (is_gm_pm_or_admin());
do $$ begin alter publication supabase_realtime add table fabric_receipts; exception when others then null; end $$;

alter table inventory_fabric add column if not exists exhausted_at timestamptz;

create or replace function trg_fabric_exhausted() returns trigger
language plpgsql as $$
begin
  if coalesce(new.stock_kg, 0) <= 0.0001 and coalesce(new.stock_meters, 0) <= 0.0001 then
    if tg_op = 'UPDATE' and (coalesce(old.stock_kg, 0) > 0.0001 or coalesce(old.stock_meters, 0) > 0.0001) then
      new.exhausted_at := now();            -- just used up: moves to the history log
    end if;
  else
    new.exhausted_at := null;               -- stock came back (return / new purchase): active again
  end if;
  return new;
end $$;
drop trigger if exists fabric_exhausted_flag on inventory_fabric;
create trigger fabric_exhausted_flag before insert or update of stock_kg, stock_meters on inventory_fabric
  for each row execute function trg_fabric_exhausted();

-- fabrics already at zero that have been used before go to the history now
update inventory_fabric f set exhausted_at = coalesce((select max(u.created_at) from fabric_usage u where u.fabric_id = f.id), f.created_at)
 where f.exhausted_at is null and coalesce(f.stock_kg, 0) <= 0.0001 and coalesce(f.stock_meters, 0) <= 0.0001
   and exists (select 1 from fabric_usage u where u.fabric_id = f.id);

-- purchases are recorded when goods are received
create or replace function receive_purchase_request(p_id uuid, p_received_qty numeric, p_notes text, p_inv jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; r purchase_requests%rowtype; v_msg text := 'No inventory posting (category: Other)';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_amt numeric; v_kg numeric; v_m numeric; v_q numeric; f inventory_fabric%rowtype; it inventory_items%rowtype; v_fid uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select name into v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Request is not approved'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Already received'); end if;
  v_amt := coalesce(r.invoice_amount, r.amount);

  if r.category = 'Fabric' then
    v_kg := coalesce((p_inv->>'kg')::numeric, 0); v_m := coalesce((p_inv->>'meters')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into f from inventory_fabric where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
      update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,
        stock_meters = coalesce(stock_meters,0) + v_m,
        price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
        price_per_meter = case when v_m > 0 and v_kg = 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
      where id = f.id;
      v_fid := f.id;
    else
      insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
      values (p_inv->>'fabric_type', nullif(p_inv->>'color',''), nullif(p_inv->>'weight_gsm','')::numeric, v_kg, v_m, r.vendor,
              case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end,
              case when v_m > 0 and v_kg = 0 and v_amt > 0 then round(v_amt / v_m, 2) end)
      returning id into v_fid;
    end if;
    insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
    values (v_fid, r.id, r.vendor, v_kg, v_m, v_amt, v_today, v_name, r.item, r.order_id);
    v_msg := 'Fabric +' || coalesce(p_inv->>'kg','0') || ' kg / ' || coalesce(p_inv->>'meters','0') || ' m';

  elsif r.category = 'Accessories' then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into it from inventory_items where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
      update inventory_items set quantity = coalesce(quantity,0) + v_q,
        unit_price = case when v_q > 0 and v_amt > 0 then round((coalesce(it.quantity,0) * coalesce(it.unit_price,0) + v_amt) / (coalesce(it.quantity,0) + v_q), 4) else unit_price end
      where id = it.id;
    else
      insert into inventory_items (category, name, quantity, unit, notes, unit_price)
      values (coalesce(nullif(p_inv->>'category',''),'Accessory'), p_inv->>'name', v_q, coalesce(nullif(p_inv->>'unit',''),'pcs'),
              'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);
    end if;
    v_msg := 'Item +' || coalesce(p_inv->>'quantity','0');

  elsif r.category = 'Machine' then
    insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)
    values (coalesce(nullif(p_inv->>'model',''),'OTHER'), nullif(p_inv->>'model_other',''), p_inv->>'machine_type',
            coalesce((p_inv->>'quantity')::integer,1), 'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Machine +' || coalesce(p_inv->>'quantity','1');

  elsif r.category = 'Spare Parts' then
    insert into inventory_spare_parts (machine_id, part_name, quantity, status, supplier, amount, purchase_date, notes)
    values (nullif(p_inv->>'machine_id','')::uuid, p_inv->>'part_name', coalesce((p_inv->>'quantity')::numeric,1),
            'Purchased', r.vendor, v_amt, coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Spare part +' || coalesce(p_inv->>'quantity','1');
  end if;

  update purchase_requests set received_at = v_today, received_by = v_name, received_qty = p_received_qty,
    received_notes = nullif(p_notes,''), inventory_posted = v_msg where id = p_id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function receive_purchase_request(uuid, numeric, text, jsonb) to authenticated;

-- best-effort back-fill of fabric already received before this version (matched on vendor + fabric name)
insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
select (select f.id from inventory_fabric f where lower(btrim(coalesce(f.supplier,''))) = lower(btrim(coalesce(r.vendor,'')))
          and lower(r.item) like '%' || lower(f.fabric_type) || '%' order by f.created_at limit 1),
       r.id, r.vendor,
       coalesce(nullif(substring(r.inventory_posted from 'Fabric \+([0-9.]+) kg'), '')::numeric, 0),
       coalesce(nullif(substring(r.inventory_posted from '/ ([0-9.]+) m'), '')::numeric, 0),
       coalesce(r.invoice_amount, r.amount), r.received_at, r.received_by, r.item, r.order_id
  from purchase_requests r
 where r.category = 'Fabric' and r.received_at is not null
   and not exists (select 1 from fabric_receipts x where x.request_id = r.id);
-- v84: one cutting entry can use several fabrics (body / sleeves / collar …) and
-- duplicate entries made for the same cut can be merged into one.

alter table fabric_usage add column if not exists part text;   -- e.g. Body, Sleeves, Collar

-- p_fabrics: [{ "fabric_id": "...", "kg": 5, "meters": 0, "part": "Body" }, ...]
create or replace function submit_cutting_multi(
  p_order_id uuid, p_item text, p_cut_date date, p_sizes jsonb, p_fabrics jsonb, p_submitted_by text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; r record; f inventory_fabric%rowtype;
  v_kg numeric := 0; v_m numeric := 0; v_first uuid;
begin
  if not (is_cutting_or_admin() or is_gm_pm_or_admin()) then raise exception 'Not allowed to log cutting'; end if;
  if p_fabrics is null or jsonb_typeof(p_fabrics) <> 'array' or jsonb_array_length(p_fabrics) = 0 then
    raise exception 'Select the fabric used before logging cutting';
  end if;
  if p_sizes is null or p_sizes = '{}'::jsonb then raise exception 'Enter the cut quantity for at least one size'; end if;

  -- check stock for every fabric (the same fabric listed twice is added up)
  for r in
    select (x->>'fabric_id')::uuid as fid, sum(coalesce((x->>'kg')::numeric,0)) as kg, sum(coalesce((x->>'meters')::numeric,0)) as m
      from jsonb_array_elements(p_fabrics) x group by 1
  loop
    if r.fid is null then raise exception 'Select the fabric for every line'; end if;
    if r.kg <= 0 and r.m <= 0 then raise exception 'Enter the fabric used (kg or meters) for every line'; end if;
    select * into f from inventory_fabric where id = r.fid for update;
    if not found then raise exception 'Fabric not found in inventory'; end if;
    if r.kg > coalesce(f.stock_kg,0) then raise exception 'Only % kg available of % %', coalesce(f.stock_kg,0), f.fabric_type, coalesce(f.color,''); end if;
    if r.m > coalesce(f.stock_meters,0) then raise exception 'Only % m available of % %', coalesce(f.stock_meters,0), f.fabric_type, coalesce(f.color,''); end if;
    v_kg := v_kg + r.kg; v_m := v_m + r.m;
  end loop;
  v_first := (p_fabrics->0->>'fabric_id')::uuid;

  insert into cutting_entries (order_id, item_description, cut_date, sizes, submitted_by, fabric_id, fabric_kg_used, fabric_meters_used)
  values (p_order_id, p_item, p_cut_date, p_sizes, p_submitted_by, v_first, v_kg, v_m) returning id into v_id;

  for r in select (x->>'fabric_id')::uuid as fid, coalesce((x->>'kg')::numeric,0) as kg, coalesce((x->>'meters')::numeric,0) as m, nullif(trim(x->>'part'),'') as part
             from jsonb_array_elements(p_fabrics) x
  loop
    update inventory_fabric set stock_kg = coalesce(stock_kg,0) - r.kg, stock_meters = coalesce(stock_meters,0) - r.m where id = r.fid;
    insert into fabric_usage (fabric_id, order_id, cutting_entry_id, kg_used, meters_used, used_by, part)
    values (r.fid, p_order_id, v_id, r.kg, r.m, p_submitted_by, r.part);
  end loop;
  return v_id;
end $$;
grant execute on function submit_cutting_multi(uuid, text, date, jsonb, jsonb, text) to authenticated;

create or replace function resubmit_cutting_multi(p_id uuid, p_cut_date date, p_sizes jsonb, p_fabrics jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; r record; f inventory_fabric%rowtype; v_name text;
        v_kg numeric := 0; v_m numeric := 0;
begin
  if not (is_cutting_or_admin() or is_gm_pm_or_admin()) then return json_build_object('ok', false, 'error', 'Not allowed to resend cutting'); end if;
  select * into e from cutting_entries where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  if e.status <> 'Rejected' then return json_build_object('ok', false, 'error', 'Only a rejected entry can be resent'); end if;
  if p_fabrics is null or jsonb_typeof(p_fabrics) <> 'array' or jsonb_array_length(p_fabrics) = 0 then
    return json_build_object('ok', false, 'error', 'Select the fabric used');
  end if;
  if p_sizes is null or p_sizes = '{}'::jsonb then return json_build_object('ok', false, 'error', 'Enter the cut quantity for at least one size'); end if;
  for r in
    select (x->>'fabric_id')::uuid as fid, sum(coalesce((x->>'kg')::numeric,0)) as kg, sum(coalesce((x->>'meters')::numeric,0)) as m
      from jsonb_array_elements(p_fabrics) x group by 1
  loop
    if r.fid is null then return json_build_object('ok', false, 'error', 'Select the fabric for every line'); end if;
    if r.kg <= 0 and r.m <= 0 then return json_build_object('ok', false, 'error', 'Enter the fabric used (kg or meters) for every line'); end if;
    select * into f from inventory_fabric where id = r.fid for update;
    if not found then return json_build_object('ok', false, 'error', 'Fabric not found in inventory'); end if;
    if r.kg > coalesce(f.stock_kg,0) then return json_build_object('ok', false, 'error', 'Only ' || coalesce(f.stock_kg,0) || ' kg available of ' || f.fabric_type); end if;
    if r.m > coalesce(f.stock_meters,0) then return json_build_object('ok', false, 'error', 'Only ' || coalesce(f.stock_meters,0) || ' m available of ' || f.fabric_type); end if;
    v_kg := v_kg + r.kg; v_m := v_m + r.m;
  end loop;
  select name into v_name from profiles where id = auth.uid();
  for r in select (x->>'fabric_id')::uuid as fid, coalesce((x->>'kg')::numeric,0) as kg, coalesce((x->>'meters')::numeric,0) as m, nullif(trim(x->>'part'),'') as part
             from jsonb_array_elements(p_fabrics) x
  loop
    update inventory_fabric set stock_kg = coalesce(stock_kg,0) - r.kg, stock_meters = coalesce(stock_meters,0) - r.m where id = r.fid;
    insert into fabric_usage (fabric_id, order_id, cutting_entry_id, kg_used, meters_used, used_by, part)
    values (r.fid, e.order_id, e.id, r.kg, r.m, v_name, r.part);
  end loop;
  update cutting_entries
     set status = 'Submitted', cut_date = coalesce(p_cut_date, cut_date), sizes = p_sizes,
         fabric_id = (p_fabrics->0->>'fabric_id')::uuid, fabric_kg_used = v_kg, fabric_meters_used = v_m,
         completed_sizes = '{}'::jsonb, reviewed_by = null, reviewed_at = null, resend_count = resend_count + 1
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function resubmit_cutting_multi(uuid, date, jsonb, jsonb) to authenticated;

-- Merge entries that are really ONE cut made from several fabrics.
-- The kept entry stays; the others' fabric usage moves onto it; piece counts are NOT added
-- (they are the same pieces) — per size the larger number is kept. Stitching logs move over too.
create or replace function merge_cutting_entries(p_keep uuid, p_merge uuid[])
returns json language plpgsql security definer set search_path = public as $$
declare k cutting_entries%rowtype; m cutting_entries%rowtype; v_name text; v_sizes jsonb; v_done jsonb; x record;
        v_kg numeric; v_mt numeric;
begin
  if p_merge is null or coalesce(array_length(p_merge,1),0) = 0 then return json_build_object('ok', false, 'error', 'Pick the entries to merge'); end if;
  select * into k from cutting_entries where id = p_keep for update;
  if not found then return json_build_object('ok', false, 'error', 'Entry not found'); end if;
  select name into v_name from profiles where id = auth.uid();
  if not (is_gm_pm_or_admin() or (my_role() = 'cutting_master' and k.status = 'Submitted' and k.submitted_by is not distinct from v_name)) then
    return json_build_object('ok', false, 'error', 'You cannot merge these cutting entries');
  end if;
  if k.status = 'Rejected' then return json_build_object('ok', false, 'error', 'Rejected entries cannot be merged'); end if;
  v_sizes := coalesce(k.sizes, '{}'::jsonb); v_done := coalesce(k.completed_sizes, '{}'::jsonb);
  for m in select * from cutting_entries where id = any(p_merge) and id <> p_keep for update loop
    if m.order_id is distinct from k.order_id or m.item_description is distinct from k.item_description then
      return json_build_object('ok', false, 'error', 'Only entries of the same order and item can be merged');
    end if;
    if m.status <> k.status then
      return json_build_object('ok', false, 'error', 'All entries must have the same status (approve or review them together first)');
    end if;
    if not (is_gm_pm_or_admin() or (m.status = 'Submitted' and m.submitted_by is not distinct from v_name)) then
      return json_build_object('ok', false, 'error', 'You cannot merge these cutting entries');
    end if;
    for x in select key, value from jsonb_each_text(coalesce(m.sizes,'{}'::jsonb)) loop
      v_sizes := jsonb_set(v_sizes, array[x.key], to_jsonb(greatest(coalesce((v_sizes->>x.key)::numeric,0), coalesce(nullif(x.value,'')::numeric,0))));
    end loop;
    for x in select key, value from jsonb_each_text(coalesce(m.completed_sizes,'{}'::jsonb)) loop
      v_done := jsonb_set(v_done, array[x.key], to_jsonb(greatest(coalesce((v_done->>x.key)::numeric,0), coalesce(nullif(x.value,'')::numeric,0))));
    end loop;
    update fabric_usage set cutting_entry_id = p_keep where cutting_entry_id = m.id;
    update cutting_stitch_log set cutting_entry_id = p_keep where cutting_entry_id = m.id;
    delete from cutting_entries where id = m.id;
  end loop;
  select coalesce(sum(kg_used),0), coalesce(sum(meters_used),0) into v_kg, v_mt from fabric_usage where cutting_entry_id = p_keep and restored = false;
  update cutting_entries set sizes = v_sizes, completed_sizes = v_done, fabric_kg_used = v_kg, fabric_meters_used = v_mt where id = p_keep;
  return json_build_object('ok', true);
end $$;
grant execute on function merge_cutting_entries(uuid, uuid[]) to authenticated;
-- v85: part-delivery invoicing. Each dispatch batch (order_deliveries row) can be billed on exactly one
-- invoice; an order can have many invoices (one per batch or group of batches).

alter table order_deliveries add column if not exists invoice_id uuid references invoices(id) on delete set null;
create index if not exists order_deliveries_invoice_idx on order_deliveries(invoice_id);

-- Links the given dispatch batches to the invoice (replaces the invoice's earlier links).
-- Deleting an invoice frees its batches again (on delete set null).
create or replace function set_invoice_deliveries(p_invoice uuid, p_deliveries uuid[])
returns json language plpgsql security definer set search_path = public as $$
declare inv invoices%rowtype; v_bad int;
begin
  if not is_finance_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select * into inv from invoices where id = p_invoice;
  if not found then return json_build_object('ok', false, 'error', 'Invoice not found'); end if;
  p_deliveries := coalesce(p_deliveries, '{}');
  if inv.linked_order_id is null and array_length(p_deliveries,1) > 0 then
    return json_build_object('ok', false, 'error', 'Link the invoice to an order first');
  end if;
  select count(*) into v_bad from order_deliveries d
   where d.id = any(p_deliveries) and (d.order_id is distinct from inv.linked_order_id or (d.invoice_id is not null and d.invoice_id <> p_invoice));
  if v_bad > 0 then
    return json_build_object('ok', false, 'error', 'One of the selected dispatches already belongs to another invoice (or another order)');
  end if;
  update order_deliveries set invoice_id = null where invoice_id = p_invoice and not (id = any(p_deliveries));
  update order_deliveries set invoice_id = p_invoice where id = any(p_deliveries);
  return json_build_object('ok', true);
end $$;
grant execute on function set_invoice_deliveries(uuid, uuid[]) to authenticated;
-- v91: per-invoice choice — print the earlier (previous) dispatch details on this invoice or not.
alter table invoices add column if not exists include_previous_dispatches boolean not null default false;
-- invoices made before part-delivery billing (not linked to any dispatch) used to print every dispatch: keep that
update invoices set include_previous_dispatches = true
 where linked_order_id is not null and not exists (select 1 from order_deliveries d where d.invoice_id = invoices.id);
-- v93 — Order spec (fabric / colours / trims), requirement planning, cutting plans, 3 quality gates.
-- Run after migration_70.sql. Safe to re-run.

-- ============================================================ 1. Order spec (one row per order)
create table if not exists order_specs (
  order_id uuid primary key references orders(id) on delete cascade,
  spec jsonb not null default '{}',          -- { tshirt:{…}, pant:{…}, other:{…} }
  photos jsonb not null default '{}',        -- { tshirt:[paths], pant:[paths] } in the 'bills' bucket
  requirements jsonb not null default '[]',  -- last calculated fabric + accessories lines
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table order_specs enable row level security;
drop policy if exists "order_specs_select" on order_specs;
drop policy if exists "order_specs_write" on order_specs;
create policy "order_specs_select" on order_specs for select using (auth.role() = 'authenticated');
create policy "order_specs_write" on order_specs for all
  using (my_role() in ('admin','hr','gm','pm','tl'))
  with check (my_role() in ('admin','hr','gm','pm','tl'));

-- ============================================================ 2. Cutting plan (size-wise counts sent to the cutting master)
create table if not exists order_cutting_plans (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  item_description text not null,
  sizes jsonb not null default '{}',           -- current plan, keys like "T-32"
  original_sizes jsonb not null default '{}',  -- as first sent
  extra jsonb not null default '[]',           -- [{description, quantity, note}] added by the cutting master
  source text not null default 'manual',       -- measurements | manual
  note text,
  sent_by text,
  sent_at timestamptz not null default now(),
  modified_by text,
  modified_at timestamptz,
  unique (order_id, item_description)
);
alter table order_cutting_plans enable row level security;
drop policy if exists "ocp_select" on order_cutting_plans;
drop policy if exists "ocp_write" on order_cutting_plans;
create policy "ocp_select" on order_cutting_plans for select using (auth.role() = 'authenticated');
create policy "ocp_write" on order_cutting_plans for all
  using (my_role() in ('admin','hr','gm','pm','tl','cutting_master','cutting','sales_manager'))
  with check (my_role() in ('admin','hr','gm','pm','tl','cutting_master','cutting','sales_manager'));

-- ============================================================ 3. Quality gates
-- Gate 1 = first stitched piece, Gate 2 = full professional checklist on the finished lot. Gate 3 = the existing order inspection.
create table if not exists order_flow (
  order_id uuid primary key references orders(id) on delete cascade,
  first_piece_status text not null default 'Not requested'
    check (first_piece_status in ('Not requested','Pending','Approved','Rejected')),
  first_piece_requested_by text, first_piece_requested_at timestamptz,
  first_piece_by text, first_piece_at timestamptz,
  tl_completed jsonb not null default '{}',     -- { item description: finished qty } submitted by the team lead
  tl_note text, tl_submitted_by text, tl_submitted_at timestamptz,
  pm_review_status text not null default 'Not submitted'
    check (pm_review_status in ('Not submitted','Pending','Approved','Rejected')),
  pm_review_by text, pm_review_at timestamptz, pm_review_note text,
  gate2_status text not null default 'Not started'
    check (gate2_status in ('Not started','Pending','Approved','Rejected')),
  gate2_by text, gate2_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table order_flow enable row level security;
drop policy if exists "order_flow_select" on order_flow;
create policy "order_flow_select" on order_flow for select using (auth.role() = 'authenticated');
-- writes only through the functions below

create table if not exists quality_gate_checks (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  gate text not null check (gate in ('G1','G2')),
  item_description text,
  size text,
  decision text not null check (decision in ('Approved','Rejected')),
  checks jsonb not null default '[]',       -- [{key,section,label,result: Pass|Fail|NA, severity, note}]
  measurements jsonb not null default '[]', -- [{point, chart, actual, tol, ok}]
  aql jsonb not null default '{}',          -- gate 2: lot / sample / defects found
  comments text,
  photos text[] default '{}',
  inspected_by uuid references profiles(id) on delete set null,
  inspected_by_name text,
  created_at timestamptz default now()
);
alter table quality_gate_checks enable row level security;
drop policy if exists "qgc_select" on quality_gate_checks;
create policy "qgc_select" on quality_gate_checks for select using (auth.role() = 'authenticated');

create or replace function flow_row(p_order uuid) returns void language sql security definer set search_path = public as $$
  insert into order_flow (order_id) values (p_order) on conflict (order_id) do nothing;
$$;

-- Team lead / PM / admin asks quality to check the first stitched piece
create or replace function request_first_piece(p_order uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','hr','gm','pm','tl') then return json_build_object('ok', false, 'error', 'Only the team lead, PM, GM or admin can request the first-piece check'); end if;
  perform flow_row(p_order);
  update order_flow set first_piece_status = 'Pending', first_piece_requested_by = v_name, first_piece_requested_at = now(), updated_at = now()
   where order_id = p_order and first_piece_status in ('Not requested','Rejected');
  return json_build_object('ok', true);
end $$;

-- Quality records a Gate 1 or Gate 2 inspection
create or replace function submit_gate_check(
  p_order uuid, p_gate text, p_item text, p_size text, p_decision text,
  p_checks jsonb, p_measurements jsonb, p_aql jsonb, p_comments text, p_photos text[]
) returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','quality_manager','qc') then return json_build_object('ok', false, 'error', 'Only the quality team can record this inspection'); end if;
  if p_gate not in ('G1','G2') or p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid request'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_comments), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if p_gate = 'G1' then
    if f.first_piece_status <> 'Pending' then return json_build_object('ok', false, 'error', 'No first-piece check is pending for this order'); end if;
  else
    if f.gate2_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Gate 2 is not open: the Production Manager must approve the team lead''s completed quantity first'); end if;
  end if;
  insert into quality_gate_checks (order_id, gate, item_description, size, decision, checks, measurements, aql, comments, photos, inspected_by, inspected_by_name)
  values (p_order, p_gate, p_item, p_size, p_decision, coalesce(p_checks,'[]'), coalesce(p_measurements,'[]'), coalesce(p_aql,'{}'), p_comments, coalesce(p_photos,'{}'), auth.uid(), v_name);
  if p_gate = 'G1' then
    update order_flow set first_piece_status = p_decision, first_piece_by = v_name, first_piece_at = now(), updated_at = now() where order_id = p_order;
  else
    update order_flow set gate2_status = p_decision, gate2_by = v_name, gate2_at = now(), updated_at = now(),
      pm_review_status = case when p_decision = 'Rejected' then 'Not submitted' else pm_review_status end
     where order_id = p_order;
  end if;
  return json_build_object('ok', true);
end $$;

-- Team lead hands in the finished quantity (only after Gate 1 is approved)
create or replace function tl_submit_completion(p_order uuid, p_completed jsonb, p_note text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','hr','gm','pm','tl') then return json_build_object('ok', false, 'error', 'Only the team lead can submit the completed quantity'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if f.first_piece_status <> 'Approved' then return json_build_object('ok', false, 'error', 'Quality Gate 1 (first piece) is not approved yet'); end if;
  if f.pm_review_status = 'Pending' then return json_build_object('ok', false, 'error', 'Already waiting for the Production Manager'); end if;
  update order_flow set tl_completed = coalesce(p_completed,'{}'), tl_note = p_note, tl_submitted_by = v_name, tl_submitted_at = now(),
    pm_review_status = 'Pending', pm_review_note = null, updated_at = now(),
    gate2_status = case when gate2_status = 'Rejected' then 'Not started' else gate2_status end
   where order_id = p_order;
  return json_build_object('ok', true);
end $$;

-- Production Manager reviews the team lead's quantity; approval opens Gate 2
create or replace function pm_review_completion(p_order uuid, p_decision text, p_note text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','gm','pm') then return json_build_object('ok', false, 'error', 'Only the Production Manager, GM or admin can review'); end if;
  if p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid decision'); end if;
  select * into f from order_flow where order_id = p_order for update;
  if not found or f.pm_review_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Nothing is waiting for review'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_note), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason so the team lead can fix it'); end if;
  update order_flow set pm_review_status = p_decision, pm_review_by = v_name, pm_review_at = now(), pm_review_note = p_note,
    gate2_status = case when p_decision = 'Approved' then 'Pending' else gate2_status end, updated_at = now()
   where order_id = p_order;
  return json_build_object('ok', true);
end $$;

-- Gate 3 (the existing order inspection) cannot approve an order whose flow has started until Gate 2 is approved.
create or replace function block_gate3_before_gate2() returns trigger language plpgsql security definer set search_path = public as $$
declare f order_flow%rowtype;
begin
  if new.decision = 'Approved' then
    select * into f from order_flow where order_id = new.order_id;
    if found and f.first_piece_status <> 'Not requested' and f.gate2_status <> 'Approved' then
      raise exception 'Quality Gate 2 must be approved before the final inspection (Gate 3)';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists quality_inspections_gate2_guard on quality_inspections;
create trigger quality_inspections_gate2_guard before insert on quality_inspections
  for each row execute function block_gate3_before_gate2();

-- Edit a purchase request that is still Pending (the person who raised it, or an admin)
create or replace function update_purchase_request(p_id uuid, p_data jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare r purchase_requests%rowtype; v_role text;
begin
  select role into v_role from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Only a pending request can be edited'); end if;
  if r.requested_by is distinct from auth.uid() and v_role not in ('admin','hr') then return json_build_object('ok', false, 'error', 'Only the requester or an admin can edit this'); end if;
  if r.gm_approved_at is not null or r.finance_approved_at is not null or r.admin_approved_at is not null then
    return json_build_object('ok', false, 'error', 'Approval has already started; reject it and raise a new request instead');
  end if;
  update purchase_requests set
    item = coalesce(nullif(p_data->>'item',''), item),
    quantity = case when p_data ? 'quantity' then nullif(p_data->>'quantity','')::numeric else quantity end,
    unit = case when p_data ? 'unit' then nullif(p_data->>'unit','') else unit end,
    amount = coalesce(nullif(p_data->>'amount','')::numeric, amount),
    vendor = case when p_data ? 'vendor' then nullif(p_data->>'vendor','') else vendor end,
    notes = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
   where id = p_id;
  return json_build_object('ok', true);
end $$;
grant execute on function request_first_piece(uuid) to authenticated;
grant execute on function submit_gate_check(uuid,text,text,text,text,jsonb,jsonb,jsonb,text,text[]) to authenticated;
grant execute on function tl_submit_completion(uuid,jsonb,text) to authenticated;
grant execute on function pm_review_completion(uuid,text,text) to authenticated;
grant execute on function update_purchase_request(uuid,jsonb) to authenticated;

-- ===== migration_72 =====
-- migration_72: invoice types (proforma / invoice), scan double-count guard, collar/cuff size, tipping type, placket colour
alter table invoices add column if not exists invoice_type text default 'invoice' check (invoice_type in ('proforma','invoice'));


-- a label scanned twice within 1.5 seconds (double event / scanner sends Enter twice) counts once
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  if p_source = 'scan' and exists (select 1 from finished_goods_log l where l.order_id = p_order and l.item_description = p_item and l.kind = p_kind
       and l.source = 'scan' and l.created_by is not distinct from auth.uid() and l.note is null and l.created_at > now() - interval '1.5 seconds') then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', cur);
  end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then
    return jsonb_build_object('ok', false, 'error', 'Only ' || bal || ' in finished stock for this item.');
  end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text) to authenticated;

-- collar & cuffs (and elastic / thread) carry a size
alter table inventory_items add column if not exists size text;
alter table inventory_items drop constraint if exists inventory_items_category_check;
alter table inventory_items add constraint inventory_items_category_check check (category in ('Thread','Elastic','Collar & Cuffs','Accessory','Other'));
alter table purchase_requests add column if not exists size text;

create or replace function receive_purchase_request(p_id uuid, p_received_qty numeric, p_notes text, p_inv jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; r purchase_requests%rowtype; v_msg text := 'No inventory posting (category: Other)';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_amt numeric; v_kg numeric; v_m numeric; v_q numeric; f inventory_fabric%rowtype; it inventory_items%rowtype; v_fid uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select name into v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Approved' then return json_build_object('ok', false, 'error', 'Request is not approved'); end if;
  if r.received_at is not null then return json_build_object('ok', false, 'error', 'Already received'); end if;
  v_amt := coalesce(r.invoice_amount, r.amount);

  if r.category = 'Fabric' then
    v_kg := coalesce((p_inv->>'kg')::numeric, 0); v_m := coalesce((p_inv->>'meters')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into f from inventory_fabric where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
      update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,
        stock_meters = coalesce(stock_meters,0) + v_m,
        price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
        price_per_meter = case when v_m > 0 and v_kg = 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
      where id = f.id;
      v_fid := f.id;
    else
      insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
      values (p_inv->>'fabric_type', nullif(p_inv->>'color',''), nullif(p_inv->>'weight_gsm','')::numeric, v_kg, v_m, r.vendor,
              case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end,
              case when v_m > 0 and v_kg = 0 and v_amt > 0 then round(v_amt / v_m, 2) end)
      returning id into v_fid;
    end if;
    insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
    values (v_fid, r.id, r.vendor, v_kg, v_m, v_amt, v_today, v_name, r.item, r.order_id);
    v_msg := 'Fabric +' || coalesce(p_inv->>'kg','0') || ' kg / ' || coalesce(p_inv->>'meters','0') || ' m';

  elsif r.category = 'Accessories' then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    if p_inv->>'mode' = 'existing' then
      select * into it from inventory_items where id = (p_inv->>'id')::uuid for update;
      if not found then return json_build_object('ok', false, 'error', 'Item not found'); end if;
      update inventory_items set quantity = coalesce(quantity,0) + v_q,
        unit_price = case when v_q > 0 and v_amt > 0 then round((coalesce(it.quantity,0) * coalesce(it.unit_price,0) + v_amt) / (coalesce(it.quantity,0) + v_q), 4) else unit_price end
      where id = it.id;
    else
      insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)
      values (coalesce(nullif(p_inv->>'category',''),'Accessory'), p_inv->>'name', nullif(p_inv->>'size',''), v_q, coalesce(nullif(p_inv->>'unit',''),'pcs'),
              'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);
    end if;
    v_msg := 'Item +' || coalesce(p_inv->>'quantity','0');

  elsif r.category = 'Machine' then
    insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)
    values (coalesce(nullif(p_inv->>'model',''),'OTHER'), nullif(p_inv->>'model_other',''), p_inv->>'machine_type',
            coalesce((p_inv->>'quantity')::integer,1), 'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Machine +' || coalesce(p_inv->>'quantity','1');

  elsif r.category = 'Spare Parts' then
    insert into inventory_spare_parts (machine_id, part_name, quantity, status, supplier, amount, purchase_date, notes)
    values (nullif(p_inv->>'machine_id','')::uuid, p_inv->>'part_name', coalesce((p_inv->>'quantity')::numeric,1),
            'Purchased', r.vendor, v_amt, coalesce(r.invoice_date, v_today), 'Received via purchase request');
    v_msg := 'Spare part +' || coalesce(p_inv->>'quantity','1');
  end if;

  update purchase_requests set received_at = v_today, received_by = v_name, received_qty = p_received_qty,
    received_notes = nullif(p_notes,''), inventory_posted = v_msg where id = p_id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function receive_purchase_request(uuid, numeric, text, jsonb) to authenticated;

-- ===== migration_75 =====
-- migration_75: Production Manager can approve Quality Gate 2 and Gate 3, and can approve a cut-vs-stitched count difference with a recorded reason
drop function if exists submit_quality_inspection(uuid, text, jsonb, numeric, numeric, text, text[]);
create or replace function submit_quality_inspection(
  p_order_id uuid, p_decision text, p_checks jsonb,
  p_inspected numeric, p_defective numeric, p_notes text, p_photos text[], p_count_override text default null
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text; v_counts json; v_cut numeric; v_stitched numeric;
  v_checks jsonb := '[]'; c jsonb; v_res text; v_role text; v_override boolean := false;
begin
  if not is_quality_or_admin() then
    return json_build_object('ok', false, 'error', 'Only the Quality Manager can inspect orders');
  end if;
  if p_decision not in ('Approved','Rejected') then
    return json_build_object('ok', false, 'error', 'Invalid decision');
  end if;
  select name, role into v_name, v_role from profiles where id = auth.uid();
  v_counts := order_count_summary(p_order_id);
  v_cut := (v_counts->>'cut')::numeric;
  v_stitched := (v_counts->>'stitched')::numeric;

  -- re-write the count check from the real numbers so it can't be faked
  for c in select * from jsonb_array_elements(p_checks) loop
    v_res := c->>'result';
    if c->>'key' = 'count_match' and v_cut > 0 then
      v_res := case when v_cut = v_stitched then 'Pass' else 'Fail' end;
      -- the Production Manager (or admin) may approve a count difference by recording the reason
      if v_res = 'Fail' and v_role in ('pm','admin') and coalesce(trim(p_count_override),'') <> '' then
        v_res := 'Pass'; v_override := true;
        c := jsonb_set(c, '{note}', to_jsonb('Count difference approved by ' || v_name || ': ' || trim(p_count_override) || ' (Cut ' || v_cut || ', Stitched ' || v_stitched || ')'));
      end if;
    end if;
    if v_res not in ('Pass','Fail','NA') then
      return json_build_object('ok', false, 'error', 'Answer every check (Pass / Fail / N/A)');
    end if;
    v_checks := v_checks || jsonb_build_array(jsonb_set(c, '{result}', to_jsonb(v_res)));
  end loop;

  if p_decision = 'Approved' then
    if exists (select 1 from jsonb_array_elements(v_checks) x where x->>'result' = 'Fail') then
      return json_build_object('ok', false, 'error',
        case when v_cut > 0 and v_cut <> v_stitched
             then 'Stitched count (' || v_stitched || ') does not match cut count (' || v_cut || ')'
             else 'A failed check cannot be approved — reject the order or fix the issue and re-inspect' end);
    end if;
  elsif coalesce(trim(p_notes),'') = '' then
    return json_build_object('ok', false, 'error', 'Write the reason for rejecting');
  end if;

  insert into quality_inspections (order_id, decision, checks, cut_total, stitched_total, inspected_qty, defective_qty,
                                   photos, notes, inspected_by, inspected_by_name)
  values (p_order_id, p_decision, v_checks, v_cut, v_stitched, p_inspected, p_defective,
          coalesce(p_photos,'{}'), nullif(p_notes,''), auth.uid(), v_name);

  update orders set quality_status = p_decision,
                    quality_approved_at = case when p_decision = 'Approved' then now() else null end,
                    quality_approved_by = case when p_decision = 'Approved' then v_name else null end
  where id = p_order_id;

  return json_build_object('ok', true);
end;
$$;
grant execute on function submit_quality_inspection(uuid, text, jsonb, numeric, numeric, text, text[], text) to authenticated;

create or replace function submit_gate_check(
  p_order uuid, p_gate text, p_item text, p_size text, p_decision text,
  p_checks jsonb, p_measurements jsonb, p_aql jsonb, p_comments text, p_photos text[]
) returns json language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin','quality_manager','qc','pm') then return json_build_object('ok', false, 'error', 'Only the quality team or Production Manager can record this inspection'); end if;
  if p_gate not in ('G1','G2') or p_decision not in ('Approved','Rejected') then return json_build_object('ok', false, 'error', 'Invalid request'); end if;
  if p_decision = 'Rejected' and coalesce(trim(p_comments), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for rejecting'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  if p_gate = 'G1' then
    if f.first_piece_status <> 'Pending' then return json_build_object('ok', false, 'error', 'No first-piece check is pending for this order'); end if;
  else
    if f.gate2_status <> 'Pending' then return json_build_object('ok', false, 'error', 'Gate 2 is not open: the Production Manager must approve the team lead''s completed quantity first'); end if;
  end if;
  insert into quality_gate_checks (order_id, gate, item_description, size, decision, checks, measurements, aql, comments, photos, inspected_by, inspected_by_name)
  values (p_order, p_gate, p_item, p_size, p_decision, coalesce(p_checks,'[]'), coalesce(p_measurements,'[]'), coalesce(p_aql,'{}'), p_comments, coalesce(p_photos,'{}'), auth.uid(), v_name);
  if p_gate = 'G1' then
    update order_flow set first_piece_status = p_decision, first_piece_by = v_name, first_piece_at = now(), updated_at = now() where order_id = p_order;
  else
    update order_flow set gate2_status = p_decision, gate2_by = v_name, gate2_at = now(), updated_at = now(),
      pm_review_status = case when p_decision = 'Rejected' then 'Not submitted' else pm_review_status end
     where order_id = p_order;
  end if;
  return json_build_object('ok', true);
end $$;
-- migration_76.sql — v102: customers upload their student roster (name, class, section, roll no) from the tracking link.
-- Run after migration_75.sql. Needs order number + tracking code. Adds students only (never edits/deletes); duplicates are skipped.
create or replace function public_import_students(p_order_number text, p_tracking_code text, p_students jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r jsonb; added int := 0; skipped int := 0;
  n text; c text; s text; rl text;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  if jsonb_typeof(p_students) <> 'array' then raise exception 'Invalid list'; end if;
  if jsonb_array_length(p_students) > 3000 then raise exception 'Too many students in one upload (max 3000)'; end if;
  for r in select * from jsonb_array_elements(p_students) loop
    n := left(btrim(coalesce(r->>'name','')), 120);
    c := nullif(left(btrim(coalesce(r->>'class_name','')), 20), '');
    s := nullif(upper(left(btrim(coalesce(r->>'section','')), 20)), '');
    rl := nullif(left(btrim(coalesce(r->>'roll_no','')), 30), '');
    if n = '' then skipped := skipped + 1; continue; end if;
    if exists (select 1 from measurement_students x where x.order_id = o.id
        and lower(x.student_name) = lower(n) and coalesce(lower(x.class_name),'') = coalesce(lower(c),'')
        and coalesce(lower(x.section),'') = coalesce(lower(s),'') and coalesce(x.roll_no,'') = coalesce(rl,'')) then
      skipped := skipped + 1; continue;
    end if;
    insert into measurement_students(order_id, student_name, class_name, section, roll_no, created_by)
      values (o.id, n, c, s, rl, 'Customer upload');
    added := added + 1;
  end loop;
  return json_build_object('added', added, 'skipped', skipped);
end $$;
grant execute on function public_import_students(text, text, jsonb) to anon, authenticated;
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
-- migration_78.sql — v107: when the customer agrees to the order agreement, the agreed order value
-- (sum of quantity × agreed rate, before GST) is written to the Sales Order (order_sales.order_value) and orders.sales_order_value.
-- It is refreshed if the agreement is edited after the customer agreed. Run after migration_77.sql.
create or replace function agreement_order_value(p_order uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o orders%rowtype; a order_agreements%rowtype; total numeric := 0; it jsonb; rate numeric;
begin
  select * into o from orders where id = p_order;
  if not found then return 0; end if;
  select * into a from order_agreements where order_id = p_order order by created_at desc limit 1;
  if not found then return 0; end if;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    select coalesce(nullif(r->>'rate','')::numeric, 0) into rate
      from jsonb_array_elements(coalesce(a.item_rates, '[]'::jsonb)) r where r->>'description' = it->>'description' limit 1;
    total := total + coalesce(nullif(it->>'quantity','')::numeric, 0) * coalesce(rate, 0);
  end loop;
  return round(total, 2);
end $$;

create or replace function sync_agreed_sales_value(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric := agreement_order_value(p_order);
begin
  if v <= 0 then return; end if;
  update orders set sales_order_value = v where id = p_order;
  insert into order_sales (order_id, order_value) values (p_order, v)
  on conflict (order_id) do update set order_value = excluded.order_value;
end $$;

create or replace function trg_orders_agreed_value() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.agreement_status = 'Agreed' and new.agreement_status is distinct from old.agreement_status then
    perform sync_agreed_sales_value(new.id);
  end if;
  return null;
end $$;
drop trigger if exists orders_agreement_value on orders;
-- named so it fires after orders_agreement_lead (which creates the Sales Order row for lead orders)
create trigger orders_agreement_value after update of agreement_status on orders
  for each row execute function trg_orders_agreed_value();

create or replace function trg_agreement_edit_value() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from orders where id = new.order_id and agreement_status = 'Agreed') then
    perform sync_agreed_sales_value(new.order_id);
  end if;
  return null;
end $$;
drop trigger if exists order_agreements_value on order_agreements;
create trigger order_agreements_value after insert or update on order_agreements
  for each row execute function trg_agreement_edit_value();

-- one-off: orders already agreed get their value now
do $$ declare r record; begin
  for r in select id from orders where agreement_status = 'Agreed' loop perform sync_agreed_sales_value(r.id); end loop;
end $$;
-- migration_79.sql — v111: new leave policy + 2027 holiday calendar. Run after migration_78.sql. Safe to run twice.
-- Casual 7/yr earned 7/12 a month from January (joining month for new joiners), Sick 8/yr, no carry-forward for either.
-- Earned leave: 1 day per 20 days worked, only once 180 days are worked in the calendar year, max 15 earned a year.
-- At year end an Earned balance up to 30 days carries into January; anything above 30 is paid out (monthly salary / 30 a day).
alter table leave_entitlements drop constraint if exists leave_entitlements_period_check;
alter table leave_entitlements add constraint leave_entitlements_period_check check (period in ('year','quarter','accrual','earned'));
update leave_entitlements set days_per_year = 7, period = 'accrual' where leave_type = 'Casual';
update leave_entitlements set days_per_year = 8, period = 'year'    where leave_type = 'Sick';
insert into leave_entitlements (leave_type, days_per_year, period) values ('Earned', 15, 'earned')
  on conflict (leave_type) do update set days_per_year = 15, period = 'earned';

-- days worked in a calendar year (Present = 1, Half Day = 0.5)
create or replace function leave_days_worked(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case status when 'Present' then 1 when 'Half Day' then 0.5 else 0 end), 0)
  from attendance where employee_id = p_employee and date >= make_date(p_year,1,1) and date <= make_date(p_year,12,31);
$$;
grant execute on function leave_days_worked(uuid, int) to authenticated;

-- earned leave of the year: 0 until 180 days are worked, then floor(days worked / 20), max 15
create or replace function leave_el_earned(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when w >= 180 then least(15, floor(w / 20)) else 0 end from (select leave_days_worked(p_employee, p_year) w) x;
$$;
grant execute on function leave_el_earned(uuid, int) to authenticated;

-- year-end closing of earned leave
create table if not exists leave_carry (
  employee_id uuid references employees(id) on delete cascade,
  year int not null,               -- the year that was closed
  closing numeric not null default 0,
  carried numeric not null default 0,   -- goes into year+1
  paid_days numeric not null default 0, -- above the 30-day cap, paid out
  amount numeric not null default 0,
  created_at timestamptz default now(),
  primary key (employee_id, year)
);
alter table leave_carry enable row level security;
drop policy if exists leave_carry_read on leave_carry;
create policy leave_carry_read on leave_carry for select to authenticated using (true);

create or replace function leave_el_open(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select carried from leave_carry where employee_id = p_employee and year = p_year - 1), 0);
$$;
grant execute on function leave_el_open(uuid, int) to authenticated;

create or replace function leave_year_close(p_year int) returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; r record; v_bal numeric; v_carry numeric; v_paid numeric; n int := 0; tot numeric := 0;
begin
  if not (coalesce(is_admin(), false) or exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('hr','gm'))) then raise exception 'Not allowed'; end if;
  if v_today < make_date(p_year, 12, 1) then raise exception 'Year % can only be closed from 1 December', p_year; end if;
  for r in select id, coalesce(base_salary, 0) base from employees loop
    v_bal := leave_el_open(r.id, p_year) + leave_el_earned(r.id, p_year)
      - coalesce((select sum(days) from leave_requests where employee_id = r.id and leave_type = 'Earned' and status = 'Approved' and extract(year from start_date) = p_year), 0);
    v_bal := greatest(0, v_bal); v_carry := least(30, v_bal); v_paid := v_bal - v_carry;
    insert into leave_carry (employee_id, year, closing, carried, paid_days, amount)
      values (r.id, p_year, v_bal, v_carry, v_paid, round(v_paid * r.base / 30.0, 2))
      on conflict (employee_id, year) do update set closing = excluded.closing, carried = excluded.carried, paid_days = excluded.paid_days, amount = excluded.amount;
    n := n + 1; tot := tot + round(v_paid * r.base / 30.0, 2);
  end loop;
  return json_build_object('employees', n, 'payout_total', tot);
end $$;
grant execute on function leave_year_close(int) to authenticated;

create or replace function leave_balance(p_employee uuid, p_year int default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_year int := coalesce(p_year, extract(year from v_today)::int);
  v_me uuid; out json;
begin
  select employee_id into v_me from profiles where id = auth.uid();
  if not (coalesce(is_admin(), false) or coalesce(v_me = p_employee, false) or exists (select 1 from employees e where e.id = p_employee and e.reporting_manager_id = v_me)) then
    raise exception 'Not allowed';
  end if;
  select coalesce(json_agg(json_build_object(
      'leave_type', e.leave_type, 'period', e.period, 'yearly', e.days_per_year,
      'entitled', ent.v, 'applicable', true,
      'used', coalesce(u.used, 0), 'pending', coalesce(u.pending, 0),
      'balance', greatest(0, ent.v - coalesce(u.used, 0) - coalesce(u.pending, 0)),
      'carried_in', case when e.leave_type = 'Earned' then leave_el_open(p_employee, v_year) else 0 end,
      'days_worked', case when e.leave_type = 'Earned' then leave_days_worked(p_employee, v_year) else null end
    ) order by case e.leave_type when 'Casual' then 1 when 'Earned' then 2 else 3 end), '[]'::json)
  into out
  from leave_entitlements e
  cross join lateral (select case e.period when 'accrual' then leave_accrued(p_employee, v_year, e.days_per_year)
                                           when 'earned' then leave_el_open(p_employee, v_year) + leave_el_earned(p_employee, v_year)
                                           else e.days_per_year end v) ent
  left join lateral (
    select sum(r.days) filter (where r.status = 'Approved') used, sum(r.days) filter (where r.status = 'Pending') pending
    from leave_requests r where r.employee_id = p_employee and r.leave_type = e.leave_type and extract(year from r.start_date) = v_year) u on true;
  return out;
end $$;
grant execute on function leave_balance(uuid, int) to authenticated;

-- request check: Earned leave can now be applied for, against the earned balance
create or replace function leave_request_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ent numeric; v_per text; v_used numeric; v_year int := extract(year from new.start_date)::int; v_ms date; v_me date;
begin
  if new.end_date < new.start_date then raise exception 'The end date is before the start date'; end if;
  if new.leave_type is null then raise exception 'Choose the leave type'; end if;
  new.days := leave_working_days(new.start_date, new.end_date);
  if new.days <= 0 then raise exception 'These dates are only Sundays or holidays; no leave is needed'; end if;
  if extract(year from new.end_date)::int <> v_year then raise exception 'Please raise separate requests for each year'; end if;
  if new.leave_type <> 'Unpaid' and (tg_op = 'INSERT' or (new.status = 'Pending' and (old.status is distinct from 'Pending' or old.leave_type is distinct from new.leave_type or old.start_date <> new.start_date or old.end_date <> new.end_date))) then
    select days_per_year, period into v_ent, v_per from leave_entitlements where leave_type = new.leave_type;
    if new.leave_type = 'Sick' then
      v_ms := date_trunc('month', new.start_date)::date; v_me := (v_ms + interval '1 month')::date;
      if new.end_date >= v_me then raise exception 'Sick leave: please raise a separate request for each month'; end if;
      select coalesce(sum(days), 0) into v_used from leave_requests
        where employee_id = new.employee_id and leave_type = 'Sick' and status in ('Approved','Pending')
          and start_date >= v_ms and start_date < v_me and (tg_op = 'INSERT' or id <> new.id);
      if v_used + new.days > 2 then raise exception 'Sick leave is limited to 2 days a month (% already taken or pending this month, % requested)', v_used, new.days; end if;
    end if;
    if v_per = 'accrual' then v_ent := leave_accrued(new.employee_id, v_year, v_ent);
    elsif v_per = 'earned' then
      v_ent := leave_el_open(new.employee_id, v_year) + leave_el_earned(new.employee_id, v_year);
      if leave_days_worked(new.employee_id, v_year) < 180 and leave_el_open(new.employee_id, v_year) = 0 then
        raise exception 'Earned leave starts after 180 days worked in the year (% worked so far)', leave_days_worked(new.employee_id, v_year);
      end if;
    end if;
    select coalesce(sum(days), 0) into v_used from leave_requests
      where employee_id = new.employee_id and leave_type = new.leave_type and status in ('Approved','Pending')
        and extract(year from start_date) = v_year and (tg_op = 'INSERT' or id <> new.id);
    if v_used + new.days > coalesce(v_ent, 0) then
      raise exception 'Only % day(s) of % leave available (% requested)', greatest(0, coalesce(v_ent, 0) - v_used), new.leave_type, new.days;
    end if;
  end if;
  return new;
end $$;

-- 2027 holiday calendar (replaces the earlier tentative list). 15 Aug 2027 is a Sunday; Christmas is optional.
delete from holidays where date in ('2027-01-14','2027-08-13');
insert into holidays (date, name, kind) values
  ('2027-01-15','Makara Sankranti','public'),
  ('2027-01-26','Republic Day','public'),
  ('2027-03-06','Maha Shivaratri','public'),
  ('2027-04-07','Ugadi / Jathara','public'),
  ('2027-04-15','Sri Rama Navami','public'),
  ('2027-08-15','Independence Day / Milad-un-Nabi','public'),
  ('2027-09-04','Vinayaka Chavithi','public'),
  ('2027-10-02','Mahatma Gandhi Jayanti','public'),
  ('2027-10-09','Vijaya Dasami / Dussehra','public'),
  ('2027-10-29','Deepavali','public'),
  ('2027-12-25','Christmas','optional')
on conflict (date) do update set name = excluded.name, kind = excluded.kind;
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
-- migration_81.sql — v116: "No, keep separate" on the cutting merge prompt, and the monthly expense review. Run after migration_80.sql. Safe to run twice.
alter table cutting_entries add column if not exists keep_separate boolean not null default false;
-- migration_82.sql — v118: proforma invoices are not counted as billed amounts in sales order tracking / commission order value. Run after migration_81.sql. Safe to run twice.
create or replace function commission_order_value(p_order uuid, p_value numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(coalesce(p_value, 0),
                  coalesce((select sum(coalesce(taxable_value, amount)) from invoices where linked_order_id = p_order and coalesce(invoice_type,'invoice') <> 'proforma'), 0))
$$;

create or replace function sales_order_tracking() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; fin boolean := is_finance_admin();
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_date desc nulls last, t.order_number desc), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.order_date, o.due_date, o.status,
           l.lead_number, os.lead_id, os.salesperson_id, e.name as salesperson_name,
           commission_order_value(o.id, os.order_value) as order_value,
           os.order_value as agreed_value,
           coalesce((select sum(nullif(i->>'quantity','')::numeric) from jsonb_array_elements(coalesce(o.items,'[]'::jsonb)) i), 0) as ordered_qty,
           coalesce((select sum(quantity) from order_deliveries d where d.order_id = o.id), 0) as delivered_qty,
           case when fin then (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id and coalesce(v.invoice_type,'invoice') <> 'proforma') end as invoiced,
           case when fin then (select coalesce(sum(coalesce(taxable_value, amount)),0) from invoices v where v.linked_order_id = o.id and coalesce(v.invoice_type,'invoice') <> 'proforma') end as invoiced_before_gst,
           case when fin then (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) end as received,
           case
             when (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id and coalesce(v.invoice_type,'invoice') <> 'proforma') = 0 then 'Not invoiced'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) >= (select coalesce(sum(amount),0) from invoices v where v.linked_order_id = o.id and coalesce(v.invoice_type,'invoice') <> 'proforma') then 'Paid'
             when (select coalesce(sum(amount),0) from order_payments p where p.order_id = o.id) > 0 then 'Part paid'
             else 'Invoiced' end as invoice_state,
           (select status from sales_commissions c where c.order_id = o.id) as commission_status,
           (select amount from sales_commissions c where c.order_id = o.id) as commission_amount
      from order_sales os
      join orders o on o.id = os.order_id
      left join sales_leads l on l.id = os.lead_id
      left join employees e on e.id = os.salesperson_id
     where is_sales_finance_viewer() or os.salesperson_id = my_employee_id()
  ) t;
  return out;
end $$;
grant execute on function sales_order_tracking() to authenticated;
select refresh_all_commissions();
-- migration_83.sql — v119: editable targets for the KPI scorecard. Run after migration_82.sql. Safe to run twice.
create table if not exists kpi_targets (
  kpi_key text primary key,
  target numeric not null,
  updated_by text,
  updated_at timestamptz default now()
);
alter table kpi_targets enable row level security;
drop policy if exists kpi_targets_read on kpi_targets;
drop policy if exists kpi_targets_write on kpi_targets;
create policy kpi_targets_read on kpi_targets for select to authenticated using (true);
create policy kpi_targets_write on kpi_targets for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm')) with check (coalesce(is_admin(), false) or my_role() in ('gm','pm'));
-- migration_84.sql — v123: Ironing / Packaging / Printing / Kaja & Button output (entered in Order progress) and the
-- daily person allocation for Printing and Kaja & Button. Run after migration_83.sql. Safe to run twice.
-- Kept in their own tables so stitching totals (order_progress) are never double counted.
create table if not exists stage_output (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  date date not null,
  hour_slot text not null,
  item_description text not null,
  stage text not null check (stage in ('Ironing','Packaging','Printing','Kaja & Button')),
  quantity numeric not null default 0,
  updated_by text,
  created_at timestamptz default now(),
  unique (order_id, date, hour_slot, item_description, stage)
);
create index if not exists stage_output_date_idx on stage_output (date, stage);
alter table stage_output enable row level security;
drop policy if exists stage_output_read on stage_output;
drop policy if exists stage_output_write on stage_output;
create policy stage_output_read on stage_output for select to authenticated using (true);
create policy stage_output_write on stage_output for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm','tl','ironing'))
  with check (coalesce(is_admin(), false) or my_role() in ('gm','pm','tl','ironing'));

create table if not exists stage_crew (
  id uuid primary key default gen_random_uuid(),
  work_date date not null,
  stage text not null check (stage in ('Printing','Kaja & Button')),
  employee_id uuid not null references employees(id) on delete cascade,
  assigned_by text,
  created_at timestamptz default now(),
  unique (work_date, stage, employee_id)
);
alter table stage_crew enable row level security;
drop policy if exists stage_crew_read on stage_crew;
drop policy if exists stage_crew_write on stage_crew;
create policy stage_crew_read on stage_crew for select to authenticated using (true);
-- HR, Admin, General Manager and Production Manager allocate the people
create policy stage_crew_write on stage_crew for all to authenticated
  using (coalesce(is_admin(), false) or my_role() in ('gm','pm'))
  with check (coalesce(is_admin(), false) or my_role() in ('gm','pm'));

do $$ begin
  begin alter publication supabase_realtime add table stage_output; exception when others then null; end;
  begin alter publication supabase_realtime add table stage_crew; exception when others then null; end;
end $$;
-- migration_85.sql — v125: Sales Manager assigns salespeople to orders; per-lead commission %; commission once the
-- customer has agreed; Admin can approve a purchase request at any stage. Run after migration_84.sql. Safe to run twice.

-- 1. Commission percentage lives on the lead (entered by Admin / HR / GM / PM / Sales Manager) and is copied onto the order link
alter table sales_leads add column if not exists commission_pct numeric;
alter table sales_leads drop constraint if exists sales_leads_commission_pct_check;
alter table sales_leads add constraint sales_leads_commission_pct_check check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100));
alter table order_sales add column if not exists commission_pct numeric;
alter table order_sales drop constraint if exists order_sales_commission_pct_check;
alter table order_sales add constraint order_sales_commission_pct_check check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 100));

-- 2. The Sales Manager role is a sales manager (sees all leads, assigns salespeople) and may see order values and commission
create or replace function is_sales_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','hr','gm','pm','sales_manager'))
$$;
create or replace function is_sales_finance_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','gm','pm','sales_manager'))
$$;

-- only a sales manager (not the salesperson who owns the lead) can set or change the percentage
create or replace function trg_lead_commission_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not is_sales_manager() then new.commission_pct := null; end if;
  elsif new.commission_pct is distinct from old.commission_pct and not is_sales_manager() then
    new.commission_pct := old.commission_pct;
  end if;
  return new;
end $$;
drop trigger if exists lead_commission_guard on sales_leads;
create trigger lead_commission_guard before insert or update on sales_leads
  for each row execute function trg_lead_commission_guard();

-- a changed lead percentage flows to the orders linked to that lead (Approved / Paid commissions are never touched)
create or replace function trg_lead_commission_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update order_sales set commission_pct = new.commission_pct where lead_id = new.id and commission_pct is distinct from new.commission_pct;
  return null;
end $$;
drop trigger if exists lead_commission_sync on sales_leads;
create trigger lead_commission_sync after update of commission_pct on sales_leads
  for each row when (old.commission_pct is distinct from new.commission_pct)
  execute function trg_lead_commission_sync();

-- an order linked to a lead takes that lead's percentage
create or replace function trg_order_sales_pct() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.commission_pct is null and new.lead_id is not null then
    select commission_pct into new.commission_pct from sales_leads where id = new.lead_id;
  end if;
  return new;
end $$;
drop trigger if exists order_sales_pct on order_sales;
create trigger order_sales_pct before insert on order_sales for each row execute function trg_order_sales_pct();

-- 3. Assign a salesperson (and the percentage) to an order: Admin, HR, GM, PM or Sales Manager
drop function if exists set_order_sales(uuid, uuid, numeric, uuid);
create or replace function set_order_sales(p_order uuid, p_salesperson uuid, p_value numeric, p_lead uuid default null, p_pct numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead uuid;
begin
  if not is_sales_manager() then
    return jsonb_build_object('ok', false, 'error', 'Only Admin, HR, GM, PM or the Sales Manager can assign an order to a salesperson.');
  end if;
  if p_pct is not null and (p_pct < 0 or p_pct > 100) then
    return jsonb_build_object('ok', false, 'error', 'Commission % must be between 0 and 100.');
  end if;
  if p_salesperson is null and coalesce(p_value, 0) = 0 and p_lead is null then
    delete from order_sales where order_id = p_order;
    return jsonb_build_object('ok', true);
  end if;
  insert into order_sales (order_id, salesperson_id, order_value, lead_id, customer_id, commission_pct)
  values (p_order, p_salesperson, coalesce(p_value, 0), p_lead, (select customer_id from sales_leads where id = p_lead), p_pct)
  on conflict (order_id) do update
     set salesperson_id = excluded.salesperson_id, order_value = excluded.order_value,
         lead_id = coalesce(excluded.lead_id, order_sales.lead_id),
         customer_id = coalesce(excluded.customer_id, order_sales.customer_id),
         commission_pct = coalesce(p_pct, order_sales.commission_pct);
  -- the percentage belongs to the lead too, so the lead and its orders agree
  select lead_id into v_lead from order_sales where order_id = p_order;
  if p_pct is not null and v_lead is not null then
    update sales_leads set commission_pct = p_pct where id = v_lead and commission_pct is distinct from p_pct;
  end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_order_sales(uuid, uuid, numeric, uuid, numeric) to authenticated;

-- 4. Commission rules
--    * an order with a commission % (from its lead) earns  order value x %  as soon as the CUSTOMER HAS AGREED to the order agreement;
--    * orders without a % keep the standard rule (combined value over the threshold, once completed / confirmed).
--    Approved / Paid rows are never changed or removed.
create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text, pct numeric, direct boolean) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name,
         os.commission_pct, os.commission_pct is not null
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp
    and (   (os.commission_pct is not null and o.agreement_status = 'Agreed')
         or (os.commission_pct is null and (s.basis = 'confirmed' or o.status in ('Completed','Shipped'))));

  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (
            select 1 from _comm_elig e
             where e.order_id = c.order_id and e.val > 0
               and (e.direct or (select sum(val) from _comm_elig x where x.period_key = e.period_key and not x.direct) > s.threshold)));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val,
         case when e.direct then e.pct else s.rate_pct end,
         round(e.val * (case when e.direct then e.pct else s.rate_pct end) / 100, 2)
    from _comm_elig e
   where e.val > 0 and (e.direct or (select sum(val) from _comm_elig x where x.period_key = e.period_key and not x.direct) > s.threshold)
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- recalculate when the customer's agreement answer changes
drop trigger if exists order_status_commission on orders;
create trigger order_status_commission after update of status, order_date, agreement_status on orders
  for each row execute function trg_order_status_commission();

-- 5. Admin approves a purchase request at any stage (General Manager -> Finance -> Admin); the Admin's approval covers the stages still open
create or replace function approve_purchase_request(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; r purchase_requests%rowtype; v_exp uuid; v_cat text;
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.status <> 'Pending' then return json_build_object('ok', false, 'error', 'Request is already ' || r.status); end if;

  if v_role = 'gm' then
    if r.gm_approved_at is not null then return json_build_object('ok', false, 'error', 'The General Manager has already approved'); end if;
    update purchase_requests set gm_approved_by = v_name, gm_approved_at = now() where id = p_id;
  elsif v_role = 'finance' then
    if r.gm_approved_at is null then return json_build_object('ok', false, 'error', 'The General Manager must approve first'); end if;
    if r.finance_approved_at is not null then return json_build_object('ok', false, 'error', 'Finance has already approved'); end if;
    update purchase_requests set finance_approved_by = v_name, finance_approved_at = now() where id = p_id;
  elsif v_role = 'admin' then
    update purchase_requests set
      gm_approved_by = coalesce(gm_approved_by, v_name || ' (Admin)'), gm_approved_at = coalesce(gm_approved_at, now()),
      finance_approved_by = coalesce(finance_approved_by, v_name || ' (Admin)'), finance_approved_at = coalesce(finance_approved_at, now()),
      admin_approved_by = coalesce(admin_approved_by, v_name), admin_approved_at = coalesce(admin_approved_at, now())
     where id = p_id;
  elsif v_role = 'hr' then
    if r.finance_approved_at is null then return json_build_object('ok', false, 'error', 'Finance must approve before the Admin'); end if;
    if r.admin_approved_at is not null then return json_build_object('ok', false, 'error', 'The Admin has already approved'); end if;
    update purchase_requests set admin_approved_by = v_name, admin_approved_at = now() where id = p_id;
  else
    return json_build_object('ok', false, 'error', 'Only the General Manager, Finance or an Admin can approve');
  end if;

  select * into r from purchase_requests where id = p_id;
  if r.gm_approved_at is not null and r.finance_approved_at is not null and r.admin_approved_at is not null then
    v_cat := case r.category when 'Machine' then 'Machinery' when 'Spare Parts' then 'Maintenance'
                             when 'Fabric' then 'Raw Material' when 'Accessories' then 'Raw Material' else 'Other' end;
    insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, investor_id)
    values (v_cat,
            r.category || ' — ' || r.item || case when r.quantity is not null then ' (' || r.quantity || coalesce(' ' || r.unit, '') || ')' else '' end,
            r.vendor, r.amount, (now() at time zone 'Asia/Kolkata')::date,
            coalesce(r.notes,'') || ' [Purchase request approved by ' || r.gm_approved_by || ', ' || r.finance_approved_by || ' & ' || r.admin_approved_by || ']',
            r.order_id, r.investor_id)
    returning id into v_exp;
    update purchase_requests set status = 'Approved', expenditure_id = v_exp where id = p_id;
  end if;
  return json_build_object('ok', true);
end;
$$;
grant execute on function approve_purchase_request(uuid) to authenticated;

select refresh_all_commissions();
-- migration_86.sql — v126: commission % set by the Admin only; old threshold rule removed; Sales Manager earns commission too;
-- monthly sales target with a bonus (5% of the target) paid in the next month's salary. Run after migration_85.sql. Safe to run twice.

alter table commission_settings add column if not exists target_bonus_pct numeric not null default 5;

-- 1. Only the Admin sets / changes a commission %
create or replace function trg_lead_commission_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not coalesce(is_admin(), false) then new.commission_pct := null; end if;
  elsif new.commission_pct is distinct from old.commission_pct and not coalesce(is_admin(), false) then
    new.commission_pct := old.commission_pct;
  end if;
  return new;
end $$;

-- Admin / HR / GM / PM / Sales Manager assign the salesperson (the Sales Manager can assign himself); the % is only taken from the Admin
create or replace function set_order_sales(p_order uuid, p_salesperson uuid, p_value numeric, p_lead uuid default null, p_pct numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead uuid; v_pct numeric := case when coalesce(is_admin(), false) then p_pct else null end;
begin
  if not is_sales_manager() then
    return jsonb_build_object('ok', false, 'error', 'Only Admin, HR, GM, PM or the Sales Manager can assign an order to a salesperson.');
  end if;
  if v_pct is not null and (v_pct < 0 or v_pct > 100) then
    return jsonb_build_object('ok', false, 'error', 'Commission % must be between 0 and 100.');
  end if;
  if p_salesperson is null and coalesce(p_value, 0) = 0 and p_lead is null then
    delete from order_sales where order_id = p_order;
    return jsonb_build_object('ok', true);
  end if;
  insert into order_sales (order_id, salesperson_id, order_value, lead_id, customer_id, commission_pct)
  values (p_order, p_salesperson, coalesce(p_value, 0), p_lead, (select customer_id from sales_leads where id = p_lead), v_pct)
  on conflict (order_id) do update
     set salesperson_id = excluded.salesperson_id, order_value = excluded.order_value,
         lead_id = coalesce(excluded.lead_id, order_sales.lead_id),
         customer_id = coalesce(excluded.customer_id, order_sales.customer_id),
         commission_pct = coalesce(v_pct, order_sales.commission_pct);
  select lead_id into v_lead from order_sales where order_id = p_order;
  if v_pct is not null and v_lead is not null then
    update sales_leads set commission_pct = v_pct where id = v_lead and commission_pct is distinct from v_pct;
  end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_order_sales(uuid, uuid, numeric, uuid, numeric) to authenticated;

-- 2. Commission: order value x % once the customer agrees. The old "combined value over a threshold" rule is gone.
create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text, pct numeric) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name, os.commission_pct
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp and os.commission_pct is not null and o.agreement_status = 'Agreed';

  delete from sales_commissions c
   where c.salesperson_id = p_sp and c.status = 'Pending'
     and (c.order_id is null or not exists (select 1 from _comm_elig e where e.order_id = c.order_id and e.val > 0));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, e.pct, round(e.val * e.pct / 100, 2)
    from _comm_elig e where e.val > 0
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- 3. Monthly targets. Achieved = value of the salesperson's orders the customer agreed to in that month.
create or replace function sales_achieved(p_emp uuid, p_month text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(commission_order_value(o.id, os.order_value)), 0)
    from order_sales os join orders o on o.id = os.order_id
   where os.salesperson_id = p_emp and o.agreement_status = 'Agreed'
     and to_char(coalesce((o.agreement_responded_at at time zone 'Asia/Kolkata')::date, o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM') = p_month
$$;

create or replace function sales_target_progress(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.name), '[]'::jsonb) into out from (
    select e.id as employee_id, e.name, coalesce(st.target, 0) as target, sales_achieved(e.id, p_month) as achieved,
           coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= coalesce(st.target, 0) as met,
           case when coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= st.target then round(st.target * pct / 100, 2) else 0 end as bonus
      from employees e
      left join sales_targets st on st.employee_id = e.id and st.month = p_month
     where (st.employee_id is not null or exists (select 1 from order_sales x where x.salesperson_id = e.id))
       and (is_sales_finance_viewer() or e.id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_target_progress(text) to authenticated;

-- bonus that falls due in p_month's salary = the bonus earned in the previous month
create or replace function sales_bonus_due(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare prev text := to_char(((p_month || '-01')::date - interval '1 month'), 'YYYY-MM'); out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', t.employee_id, 'amount', t.bonus, 'label', 'sales target ' || prev || ' achieved')), '[]'::jsonb) into out from (
    select st.employee_id, round(st.target * pct / 100, 2) as bonus
      from sales_targets st
     where st.month = prev and st.target > 0 and sales_achieved(st.employee_id, prev) >= st.target
       and (coalesce(is_admin(), false) or my_role() in ('hr','gm','pm','finance') or st.employee_id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_bonus_due(text) to authenticated;

select refresh_all_commissions();
-- migration_87.sql — v127: the sales-target bonus is OPTIONAL (added to next month's salary only when the Admin approves it);
-- commission can be marked Paid in one step by the Admin, posting to Expenditures against the investor who paid.
-- Run after migration_86.sql. Safe to run twice.

alter table sales_targets add column if not exists bonus_approved boolean not null default false;
alter table sales_targets add column if not exists bonus_approved_by text;
alter table sales_targets add column if not exists bonus_approved_at timestamptz;

-- Admin approves (or withdraws) the bonus for one salesperson's month. Only a month whose target was achieved can be approved.
create or replace function sales_bonus_approve(p_employee uuid, p_month text, p_approve boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st sales_targets%rowtype; who text;
begin
  if not coalesce(is_admin(), false) then return jsonb_build_object('ok', false, 'error', 'Only the Admin can approve the sales-target bonus.'); end if;
  select * into st from sales_targets where employee_id = p_employee and month = p_month for update;
  if not found or coalesce(st.target, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'No target is set for this month.'); end if;
  if p_approve and sales_achieved(p_employee, p_month) < st.target then
    return jsonb_build_object('ok', false, 'error', 'The target has not been achieved yet.');
  end if;
  select name into who from profiles where id = auth.uid();
  update sales_targets set bonus_approved = p_approve,
         bonus_approved_by = case when p_approve then who end, bonus_approved_at = case when p_approve then now() end
   where id = st.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function sales_bonus_approve(uuid, text, boolean) to authenticated;

create or replace function sales_target_progress(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.name), '[]'::jsonb) into out from (
    select e.id as employee_id, e.name, coalesce(st.target, 0) as target, sales_achieved(e.id, p_month) as achieved,
           coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= coalesce(st.target, 0) as met,
           case when coalesce(st.target, 0) > 0 and sales_achieved(e.id, p_month) >= st.target then round(st.target * pct / 100, 2) else 0 end as bonus,
           coalesce(st.bonus_approved, false) as bonus_approved, st.bonus_approved_by
      from employees e
      left join sales_targets st on st.employee_id = e.id and st.month = p_month
     where (st.employee_id is not null or exists (select 1 from order_sales x where x.salesperson_id = e.id))
       and (is_sales_finance_viewer() or e.id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_target_progress(text) to authenticated;

-- only an Admin-approved bonus falls due in the next month's salary
create or replace function sales_bonus_due(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare prev text := to_char(((p_month || '-01')::date - interval '1 month'), 'YYYY-MM'); out jsonb; pct numeric;
begin
  select target_bonus_pct into pct from commission_settings where id = 1;
  pct := coalesce(pct, 5);
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', t.employee_id, 'amount', t.bonus, 'label', 'sales target ' || prev || ' achieved')), '[]'::jsonb) into out from (
    select st.employee_id, round(st.target * pct / 100, 2) as bonus
      from sales_targets st
     where st.month = prev and st.target > 0 and st.bonus_approved and sales_achieved(st.employee_id, prev) >= st.target
       and (coalesce(is_admin(), false) or my_role() in ('hr','gm','pm','finance') or st.employee_id = my_employee_id())
  ) t;
  return out;
end $$;
grant execute on function sales_bonus_due(text) to authenticated;

-- Commission: the Admin can mark it Paid straight away (Pending or Approved), choosing the investor who paid (or none = company funds).
-- The payment posts once to Finance -> Expenditures, against that investor.
drop function if exists commission_set_status(uuid[], text, text);
create or replace function commission_set_status(p_ids uuid[], p_status text, p_note text default null, p_investor uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; who text; paid_on date := (now() at time zone 'Asia/Kolkata')::date; sp_name text; inv_name text;
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can approve or pay commission.'); end if;
  if p_status not in ('Pending','Approved','Paid') then return jsonb_build_object('ok', false, 'error', 'Unknown status.'); end if;
  select name into who from profiles where id = auth.uid();
  if p_investor is not null then
    select name into inv_name from investors where id = p_investor;
    if inv_name is null then return jsonb_build_object('ok', false, 'error', 'Investor not found.'); end if;
  end if;
  for r in select * from sales_commissions where id = any(p_ids) for update loop
    if r.status = 'Paid' then continue; end if;                       -- never pay twice / never undo a payment
    if p_status = 'Approved' and r.status <> 'Pending' then continue; end if;
    if p_status = 'Pending' and r.status <> 'Approved' then continue; end if;
    if p_status = 'Approved' then
      update sales_commissions set status = 'Approved', approved_by = who, approved_at = now(), note = coalesce(p_note, note) where id = r.id;
    elsif p_status = 'Paid' then
      update sales_commissions set status = 'Paid', paid_by = who, paid_at = now(), note = coalesce(p_note, note),
             approved_by = coalesce(approved_by, who), approved_at = coalesce(approved_at, now()) where id = r.id;
      select name into sp_name from employees where id = r.salesperson_id;
      insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, commission_id, investor_id, created_by)
      values ('Commission', 'Sales commission ' || coalesce(r.order_number, '') || ' - ' || coalesce(sp_name, 'salesperson'),
              sp_name, r.amount, paid_on,
              'Auto-posted when commission was marked paid (' || r.period_key || ')' || case when inv_name is not null then ' — paid by investor ' || inv_name else '' end,
              r.order_id, r.id, p_investor, auth.uid())
      on conflict (commission_id) where commission_id is not null do nothing;
    else
      update sales_commissions set status = 'Pending', approved_by = null, approved_at = null where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
grant execute on function commission_set_status(uuid[], text, text, uuid) to authenticated;
-- migration_88.sql — v128: employment type on employees (Full time / Part time / Contractor). Safe to run twice.
alter table employees add column if not exists employment_type text not null default 'Full time';
alter table employees drop constraint if exists employees_employment_type_check;
alter table employees add constraint employees_employment_type_check check (employment_type in ('Full time','Part time','Contractor'));
-- migration_89.sql — v130: (1) every assigned order shows in Commission with its % and expected commission, even before the customer agrees;
-- (2) re-assigning an order to another salesperson moves its commission (an Approved one goes back to Pending for re-approval; a Paid one stays with who was paid).
-- Run after migration_88.sql. Safe to run twice.

create or replace function refresh_commissions_for(p_sp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_settings%rowtype;
begin
  if p_sp is null then return; end if;
  select * into s from commission_settings where id = 1;

  create temp table if not exists _comm_elig (order_id uuid, period_key text, val numeric, order_number text, customer_name text, pct numeric) on commit drop;
  delete from _comm_elig where true;
  insert into _comm_elig
  select o.id, commission_period_key(coalesce(o.order_date, (o.created_at at time zone 'Asia/Kolkata')::date), s.period),
         commission_order_value(o.id, os.order_value), o.order_number, o.customer_name, os.commission_pct
  from order_sales os join orders o on o.id = os.order_id
  where os.salesperson_id = p_sp and os.commission_pct is not null and o.agreement_status = 'Agreed';

  -- Pending rows that are no longer earned by this person; Approved rows only when the order was given to someone else
  delete from sales_commissions c
   where c.salesperson_id = p_sp
     and ((c.status = 'Pending' and (c.order_id is null or not exists (select 1 from _comm_elig e where e.order_id = c.order_id and e.val > 0)))
       or (c.status = 'Approved' and (c.order_id is null or not exists (select 1 from order_sales os where os.order_id = c.order_id and os.salesperson_id = p_sp))));

  insert into sales_commissions (order_id, salesperson_id, period_key, order_number, customer_name, order_value, rate_pct, amount)
  select e.order_id, p_sp, e.period_key, e.order_number, e.customer_name, e.val, e.pct, round(e.val * e.pct / 100, 2)
    from _comm_elig e where e.val > 0
  on conflict (order_id) do update
     set period_key = excluded.period_key, order_number = excluded.order_number, customer_name = excluded.customer_name,
         order_value = excluded.order_value, rate_pct = excluded.rate_pct, amount = excluded.amount
   where sales_commissions.status = 'Pending' and sales_commissions.salesperson_id = p_sp;
end $$;

-- one row per assigned order: who, value, %, expected commission and where it stands
create or replace function commission_order_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.order_date desc nulls last, t.order_number), '[]'::jsonb) into out from (
    select o.id as order_id, o.order_number, o.customer_name, o.order_date, o.agreement_status,
           os.salesperson_id, e.name as salesperson_name,
           commission_order_value(o.id, os.order_value) as order_value, os.commission_pct,
           case when os.commission_pct is null then null else round(commission_order_value(o.id, os.order_value) * os.commission_pct / 100, 2) end as expected,
           c.id as commission_id, c.status as commission_status, c.amount as commission_amount, c.salesperson_id as commission_salesperson_id
      from order_sales os
      join orders o on o.id = os.order_id
      left join employees e on e.id = os.salesperson_id
      left join sales_commissions c on c.order_id = o.id
     where is_sales_finance_viewer() or os.salesperson_id = my_employee_id()
  ) t;
  return out;
end $$;
grant execute on function commission_order_overview() to authenticated;

select refresh_all_commissions();
-- migration_90.sql — v132: hand-over of an approved cutting bundle to a stitching team lead (name + count).
-- Run after migration_89.sql. Safe to run twice.

create table if not exists cutting_handovers (
  id uuid primary key default gen_random_uuid(),
  cutting_entry_id uuid not null references cutting_entries(id) on delete cascade,
  team_lead_id uuid references employees(id) on delete set null,
  team_lead_name text not null,
  qty int not null check (qty > 0),
  note text,
  handed_by text,
  handed_at timestamptz not null default now()
);
create index if not exists cutting_handovers_entry_idx on cutting_handovers(cutting_entry_id);
alter table cutting_handovers enable row level security;
drop policy if exists cutting_handovers_read on cutting_handovers;
create policy cutting_handovers_read on cutting_handovers for select to authenticated using (true);

create or replace function cutting_handover_add(p_entry uuid, p_team_lead uuid, p_name text, p_qty int, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e cutting_entries%rowtype; total int; given int; nm text := nullif(trim(coalesce(p_name, '')), ''); who text;
begin
  if my_role() not in ('admin','hr','gm','pm','cutting_master','cutting') then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into e from cutting_entries where id = p_entry for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Cutting entry not found.'); end if;
  if e.status <> 'Approved' then return jsonb_build_object('ok', false, 'error', 'The cutting must be approved before it is handed over.'); end if;
  if coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter the count handed over.'); end if;
  if p_team_lead is not null then select name into nm from employees where id = p_team_lead; end if;
  if nm is null then return jsonb_build_object('ok', false, 'error', 'Enter the team leader name.'); end if;
  select coalesce(sum((v.value)::numeric), 0)::int into total from jsonb_each_text(e.sizes) v(key, value);
  select coalesce(sum(qty), 0) into given from cutting_handovers where cutting_entry_id = p_entry;
  if given + p_qty > total then return jsonb_build_object('ok', false, 'error', 'Only ' || (total - given) || ' pieces are left in this bundle (cut ' || total || ', already handed over ' || given || ').'); end if;
  select name into who from profiles where id = auth.uid();
  insert into cutting_handovers (cutting_entry_id, team_lead_id, team_lead_name, qty, note, handed_by) values (p_entry, p_team_lead, nm, p_qty, nullif(trim(coalesce(p_note, '')), ''), who);
  return jsonb_build_object('ok', true, 'remaining', total - given - p_qty);
end $$;
grant execute on function cutting_handover_add(uuid, uuid, text, int, text) to authenticated;

create or replace function cutting_handover_remove(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin','hr','gm','pm') then return jsonb_build_object('ok', false, 'error', 'Only the Production Manager / Admin can remove a hand-over.'); end if;
  delete from cutting_handovers where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function cutting_handover_remove(uuid) to authenticated;
-- migration_91.sql — v133: a separate barcode for every SIZE of an order item (finished goods labels), size noted on stock scans.
-- Run after migration_90.sql. Safe to run twice.

alter table finished_goods_log add column if not exists size text;

create table if not exists item_size_barcodes (
  code text primary key,
  order_id uuid not null references orders(id) on delete cascade,
  item_index int not null,
  item_description text not null,
  size text not null,
  created_at timestamptz default now(),
  unique (order_id, item_index, size)
);
alter table item_size_barcodes enable row level security;
drop policy if exists "item_size_barcodes_select" on item_size_barcodes;
create policy "item_size_barcodes_select" on item_size_barcodes for select using (stock_user());

-- p_item_index is 1-based (same as item_barcodes); returns one row per requested size
create or replace function ensure_item_size_barcodes(p_order uuid, p_item_index int, p_sizes text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; sz text; c text; base text; desc_ text;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select * into o from orders where id = p_order;
  if not found then return '[]'::jsonb; end if;
  desc_ := coalesce(o.items -> (p_item_index - 1) ->> 'description', 'Item ' || p_item_index);
  base := 'O' || regexp_replace(coalesce(o.order_number, ''), '[^0-9A-Za-z]', '', 'g') || '-' || p_item_index;
  foreach sz in array coalesce(p_sizes, '{}') loop
    sz := btrim(coalesce(sz, ''));
    if sz = '' then continue; end if;
    c := base || '-' || upper(regexp_replace(sz, '[^0-9A-Za-z]', '', 'g'));
    if exists (select 1 from item_size_barcodes b where b.code = c and (b.order_id <> p_order or b.item_index <> p_item_index or b.size <> sz)) then
      c := c || 'X' || substr(md5(sz), 1, 3);
    end if;
    insert into item_size_barcodes (code, order_id, item_index, item_description, size) values (c, p_order, p_item_index, desc_, sz)
    on conflict (order_id, item_index, size) do update set item_description = excluded.item_description;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.size) from item_size_barcodes b where b.order_id = p_order and b.item_index = p_item_index and b.size = any(p_sizes)), '[]'::jsonb);
end $$;
grant execute on function ensure_item_size_barcodes(uuid, int, text[]) to authenticated;

-- one scanner: a size barcode returns the item and its size
create or replace function scan_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := btrim(coalesce(p_code, '')); b item_barcodes%rowtype; sb item_size_barcodes%rowtype; pr own_products%rowtype; it jsonb;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;
  select * into pr from own_products where barcode = c or upper(barcode) = upper(c);
  if found then return jsonb_build_object('kind', 'product', 'product', to_jsonb(pr)); end if;
  select * into sb from item_size_barcodes where code = c or upper(code) = upper(c);
  if found then
    select e into it from jsonb_array_elements(fg_items(sb.order_id)) e where (e->>'item_index')::int = sb.item_index;
    return jsonb_build_object('kind', 'order_item', 'item', it, 'size', sb.size);
  end if;
  select * into b from item_barcodes where code = c or upper(code) = upper(c);
  if found then
    select e into it from jsonb_array_elements(fg_items(b.order_id)) e where (e->>'item_index')::int = b.item_index;
    return jsonb_build_object('kind', 'order_item', 'item', it);
  end if;
  return jsonb_build_object('kind', 'unknown');
end $$;
grant execute on function scan_code(text) to authenticated;

-- fg_add now remembers the size of a scanned piece
drop function if exists fg_add(uuid, text, text, numeric, text, text);
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual', p_size text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  if p_source = 'scan' and exists (select 1 from finished_goods_log l where l.order_id = p_order and l.item_description = p_item and l.kind = p_kind
       and l.source = 'scan' and l.created_by is not distinct from auth.uid() and l.note is null and l.size is not distinct from p_size and l.created_at > now() - interval '1.5 seconds') then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', cur);
  end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then
    return jsonb_build_object('ok', false, 'error', 'Only ' || bal || ' in finished stock for this item.');
  end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, nullif(btrim(coalesce(p_size, '')), ''), auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text, text) to authenticated;
-- migration_92.sql — v134: Retail module (scan-to-sell school uniforms, invoice with UPI QR, payment received -> revenue).
-- Run after migration_91.sql. Safe to run twice.

create or replace function retail_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales'))
$$;

create table if not exists retail_settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'T&P Textiles — Retail',
  address text default 'Chintavaram Village, Chillakur Mandal, Nellore District, AP 524412',
  phone text default '7416216691',
  gst_number text,
  upi_id text not null default 'paytmqr5d4wiq@ptys',
  payee_name text not null default 'ROYAL DINIYS',
  default_gst numeric not null default 0,
  footer_note text default 'Thank you for shopping with us.'
);
insert into retail_settings (id) values (1) on conflict (id) do nothing;

create sequence if not exists retail_inv_seq;
create table if not exists retail_invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique not null,
  invoice_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  customer_name text,
  customer_phone text,
  subtotal numeric not null default 0,
  gst_amount numeric not null default 0,
  total numeric not null default 0,
  status text not null default 'Unpaid' check (status in ('Unpaid','Paid','Cancelled')),
  payment_mode text,
  payment_ref text,
  paid_amount numeric,
  paid_at timestamptz,
  received_by text,
  notes text,
  created_by uuid references profiles(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists retail_invoices_date on retail_invoices(invoice_date);
create table if not exists retail_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references retail_invoices(id) on delete cascade,
  kind text not null default 'manual' check (kind in ('order_item','product','manual')),
  order_id uuid references orders(id) on delete set null,
  item_description text,
  size text,
  product_id uuid references own_products(id) on delete set null,
  description text not null,
  qty numeric not null check (qty > 0),
  unit_price numeric not null default 0,
  gst_rate numeric not null default 0,
  line_total numeric not null default 0
);
create index if not exists retail_invoice_lines_inv on retail_invoice_lines(invoice_id);

alter table retail_settings enable row level security;
alter table retail_invoices enable row level security;
alter table retail_invoice_lines enable row level security;
drop policy if exists retail_settings_read on retail_settings;
create policy retail_settings_read on retail_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists retail_invoices_read on retail_invoices;
create policy retail_invoices_read on retail_invoices for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists retail_lines_read on retail_invoice_lines;
create policy retail_lines_read on retail_invoice_lines for select to authenticated using (retail_user() or is_finance_admin());
do $$ begin alter publication supabase_realtime add table retail_invoices; exception when others then null; end $$;

create or replace function retail_save_settings(p_shop text, p_address text, p_phone text, p_gst text, p_upi text, p_payee text, p_default_gst numeric, p_footer text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Only the Admin / Finance can change retail settings.'); end if;
  if coalesce(btrim(p_upi), '') = '' then return jsonb_build_object('ok', false, 'error', 'UPI ID is required.'); end if;
  update retail_settings set shop_name = coalesce(nullif(btrim(p_shop), ''), shop_name), address = p_address, phone = p_phone, gst_number = nullif(btrim(coalesce(p_gst, '')), ''),
         upi_id = btrim(p_upi), payee_name = coalesce(nullif(btrim(p_payee), ''), payee_name), default_gst = coalesce(p_default_gst, 0), footer_note = p_footer where id = 1;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_save_settings(text, text, text, text, text, text, numeric, text) to authenticated;

-- p_lines: [{kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate}]
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'Scan or add at least one item.'); end if;
  select name into who from profiles where id = auth.uid();
  num := 'RINV/' || to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY') || '/' || lpad(nextval('retail_inv_seq')::text, 5, '0');
  insert into retail_invoices (number, customer_name, customer_phone, notes, created_by, created_by_name)
  values (num, nullif(btrim(coalesce(p_customer, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), p_notes, auth.uid(), who) returning * into inv;
  for l in select * from jsonb_array_elements(p_lines) loop
    q := coalesce(nullif(l->>'qty', '')::numeric, 0); pr := coalesce(nullif(l->>'unit_price', '')::numeric, 0); g := coalesce(nullif(l->>'gst_rate', '')::numeric, 0);
    if q <= 0 then continue; end if;
    lt := round(q * pr, 2); sub := sub + lt; gst := gst + round(lt * g / 100, 2); n := n + 1;
    pid := nullif(l->>'product_id', '')::uuid;
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
    -- stock out: finished goods (order items) or own products
    if coalesce(l->>'kind', '') = 'order_item' and nullif(l->>'order_id', '') is not null and coalesce(l->>'item_description', '') <> '' then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
      values ((l->>'order_id')::uuid, l->>'item_description', 'out', q, 'scan', 'retail:' || inv.id::text, nullif(l->>'size', ''), auth.uid());
    elsif pid is not null then
      select stock_qty into cur from own_products where id = pid for update;
      if cur is not null then
        update own_products set stock_qty = greatest(0, stock_qty - q) where id = pid;
        insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (pid, -q, 'sale', null, 'retail:' || inv.id::text, auth.uid());
      end if;
    end if;
  end loop;
  if n = 0 then raise exception 'No valid items.'; end if;
  update retail_invoices set subtotal = sub, gst_amount = gst, total = sub + gst where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', sub + gst);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text) to authenticated;

create or replace function retail_mark_paid(p_id uuid, p_mode text, p_ref text default null, p_amount numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; who text;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  if inv.status <> 'Unpaid' then return jsonb_build_object('ok', false, 'error', 'This invoice is already ' || lower(inv.status) || '.'); end if;
  select name into who from profiles where id = auth.uid();
  update retail_invoices set status = 'Paid', payment_mode = coalesce(nullif(btrim(coalesce(p_mode, '')), ''), 'UPI'), payment_ref = nullif(btrim(coalesce(p_ref, '')), ''),
         paid_amount = coalesce(p_amount, inv.total), paid_at = now(), received_by = who where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_mark_paid(uuid, text, text, numeric) to authenticated;

-- cancel an invoice and put the stock back (Admin only once it has been paid)
create or replace function retail_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; l record;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  if inv.status = 'Cancelled' then return jsonb_build_object('ok', true); end if;
  if inv.status = 'Paid' and not is_admin() then return jsonb_build_object('ok', false, 'error', 'Only the Admin can cancel a paid invoice.'); end if;
  delete from finished_goods_log where note = 'retail:' || p_id::text;
  for l in select product_id, qty from retail_invoice_lines where invoice_id = p_id and product_id is not null and kind = 'product' loop
    update own_products set stock_qty = stock_qty + l.qty where id = l.product_id;
    insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (l.product_id, l.qty, 'adjust', null, 'retail cancel:' || p_id::text, auth.uid());
  end loop;
  update retail_invoices set status = 'Cancelled' where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function retail_cancel(uuid) to authenticated;

-- migration_93.sql — v136: purchases of collars & cuffs go to the Collar & Cuffs module (not Thread/Elastic/Accessories).
-- Run after migration_92.sql. Safe to run twice.

-- 1. new purchase category
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'purchase_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%Spare Parts%' loop
    execute format('alter table purchase_requests drop constraint %I', c);
  end loop;
  alter table purchase_requests add constraint purchase_requests_category_check check (category in ('Fabric','Machine','Spare Parts','Accessories','Collar & Cuffs','Other'));
end $$;

-- 2. fully-approved collar/cuff purchases are booked as Raw Material expenditure, like Accessories
do $$ declare d text; begin
  select pg_get_functiondef('approve_purchase_request(uuid)'::regprocedure) into d;
  if position($q$when 'Accessories' then 'Raw Material'$q$ in d) > 0 and position('Collar & Cuffs' in d) = 0 then
    d := replace(d, $q$when 'Accessories' then 'Raw Material'$q$, $q$when 'Accessories' then 'Raw Material' when 'Collar & Cuffs' then 'Raw Material'$q$);
    execute d;
  end if;
end $$;

-- 3. vendors created from a collar/cuff request are filed under Accessories
do $$ declare d text; begin
  select pg_get_functiondef('sync_vendor_from_request()'::regprocedure) into d;
  if position($q$when 'Accessories' then 'Accessories'$q$ in d) > 0 and position('Collar & Cuffs' in d) = 0 then
    d := replace(d, $q$when 'Accessories' then 'Accessories'$q$, $q$when 'Accessories' then 'Accessories' when 'Collar & Cuffs' then 'Accessories'$q$);
    execute d;
  end if;
end $$;

-- 4. receiving: category "Collar & Cuffs" (or an Accessories request received as collar_cuff) adds stock to collar_cuff_items
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('collar_cuff_save' in d) = 0 then
    if position($q$v_fid uuid;$q$ in d) = 0 or position($q$elsif r.category = 'Accessories' then$q$ in d) = 0 then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    d := replace(d, $q$v_fid uuid;$q$, $q$v_fid uuid; v_cc json; v_kind text;$q$);
    d := replace(d, $q$elsif r.category = 'Accessories' then$q$, $q$elsif r.category = 'Collar & Cuffs' or (r.category = 'Accessories' and p_inv->>'mode' = 'collar_cuff') then
    v_q := coalesce((p_inv->>'quantity')::numeric, 0);
    v_msg := '';
    foreach v_kind in array (case when p_inv->>'kind' = 'both' then array['collar','cuff'] else array[coalesce(nullif(p_inv->>'kind',''),'collar')] end) loop
      v_cc := collar_cuff_save(v_kind, nullif(p_inv->>'size','')::int, p_inv->>'color', coalesce(nullif(p_inv->>'tipping_type',''),'none'), p_inv->>'tip1', p_inv->>'tip2', v_q::int,
              case when v_q > 0 and v_amt > 0 then round(v_amt / v_q / (case when p_inv->>'kind' = 'both' then 2 else 1 end), 2) end, r.vendor, 'Received via purchase request');
      if not coalesce((v_cc->>'ok')::boolean, false) then raise exception '%', coalesce(v_cc->>'error', 'Could not add to Collar & Cuffs'); end if;
      v_msg := v_msg || case when v_msg = '' then '' else ', ' end || 'Collar & Cuffs: ' || v_kind || ' +' || v_q;
    end loop;
  elsif r.category = 'Accessories' then$q$);
    execute d;
  end if;
end $$;

-- migration_94.sql — v138: (1) short, scannable size barcodes (old printed ones keep working), (2) dispatch/OUT scans never blocked by an empty store. Run after migration_93.sql. Safe to run twice.


-- ---------- 1. size barcodes: shorter codes (long ones printed as hair-thin bars that scanners cannot read) ----------
alter table item_size_barcodes add column if not exists legacy_codes text[] not null default '{}';

create or replace function ensure_item_size_barcodes(p_order uuid, p_item_index int, p_sizes text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; sz text; c text; base text; desc_ text; tok text; ex item_size_barcodes%rowtype;
begin
  if not stock_user() then return '[]'::jsonb; end if;
  select * into o from orders where id = p_order;
  if not found then return '[]'::jsonb; end if;
  desc_ := coalesce(o.items -> (p_item_index - 1) ->> 'description', 'Item ' || p_item_index);
  -- ORD-0037 -> O0037-1 (short: a long code prints with bars too thin to scan on a small label)
  base := 'O' || coalesce(nullif(regexp_replace(coalesce(o.order_number, ''), '\D', '', 'g'), ''), regexp_replace(coalesce(o.order_number, ''), '[^0-9A-Za-z]', '', 'g')) || '-' || p_item_index;
  foreach sz in array coalesce(p_sizes, '{}') loop
    sz := btrim(coalesce(sz, ''));
    if sz = '' then continue; end if;
    -- size token: last word containing a digit ("Pant / Trouser 32" -> 32, "T-shirt 24" -> 24), else the last word ("XL")
    select t into tok from regexp_split_to_table(sz, '\s+') with ordinality as x(t, n) where t ~ '\d' order by n desc limit 1;
    if tok is null then select t into tok from regexp_split_to_table(sz, '\s+') with ordinality as x(t, n) order by n desc limit 1; end if;
    tok := left(upper(regexp_replace(coalesce(tok, ''), '[^0-9A-Za-z]', '', 'g')), 6);
    if tok = '' then tok := left(upper(regexp_replace(sz, '[^0-9A-Za-z]', '', 'g')), 6); end if;
    if tok = '' then tok := 'X'; end if;
    c := base || '-' || tok;
    select * into ex from item_size_barcodes where order_id = p_order and item_index = p_item_index and size = sz;
    if found then
      if ex.code = c then continue; end if;
      -- keep the existing code if it is already short enough; otherwise switch to the short code and keep the old one working
      if length(ex.code) <= length(c) then continue; end if;
      if exists (select 1 from item_size_barcodes b where b.code = c) then c := c || 'X' || substr(md5(p_order::text || sz), 1, 2); end if;
      if exists (select 1 from item_size_barcodes b where b.code = c) then continue; end if;
      update item_size_barcodes set code = c, legacy_codes = array_append(legacy_codes, ex.code), item_description = desc_ where order_id = p_order and item_index = p_item_index and size = sz;
    else
      if exists (select 1 from item_size_barcodes b where b.code = c) then c := c || 'X' || substr(md5(p_order::text || sz), 1, 2); end if;
      insert into item_size_barcodes (code, order_id, item_index, item_description, size) values (c, p_order, p_item_index, desc_, sz)
      on conflict (order_id, item_index, size) do nothing;
    end if;
  end loop;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.size) from item_size_barcodes b where b.order_id = p_order and b.item_index = p_item_index and b.size = any(p_sizes)), '[]'::jsonb);
end $$;
grant execute on function ensure_item_size_barcodes(uuid, int, text[]) to authenticated;

-- scan_code: also recognises the codes printed earlier (before a size code was shortened), and ignores stray spaces / lower case
create or replace function scan_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := upper(btrim(coalesce(p_code, ''))); b item_barcodes%rowtype; sb item_size_barcodes%rowtype; pr own_products%rowtype; it jsonb;
begin
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;
  select * into pr from own_products where upper(barcode) = c;
  if found then return jsonb_build_object('kind', 'product', 'product', to_jsonb(pr)); end if;
  select * into sb from item_size_barcodes where upper(code) = c or c = any (select upper(x) from unnest(legacy_codes) x);
  if found then
    select e into it from jsonb_array_elements(fg_items(sb.order_id)) e where (e->>'item_index')::int = sb.item_index;
    if it is not null then return jsonb_build_object('kind', 'order_item', 'item', it, 'size', sb.size); end if;
  end if;
  select * into b from item_barcodes where upper(code) = c;
  if found then
    select e into it from jsonb_array_elements(fg_items(b.order_id)) e where (e->>'item_index')::int = b.item_index;
    if it is not null then return jsonb_build_object('kind', 'order_item', 'item', it); end if;
  end if;
  return jsonb_build_object('kind', 'unknown');
end $$;
grant execute on function scan_code(text) to authenticated;

-- ---------- 2. dispatch (OUT) scan: never refused because the store shows 0 ----------
-- Made is already "never below what has gone out", so dispatching an item that was not logged as made simply counts it as made.
drop function if exists fg_add(uuid, text, text, numeric, text, text, text);
create or replace function fg_add(p_order uuid, p_item text, p_kind text, p_qty numeric, p_note text default null, p_source text default 'manual', p_size text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; bal numeric; over_ boolean := false;
begin
  if not stock_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if p_kind not in ('in','out') or coalesce(p_qty, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Enter a quantity above zero.'); end if;
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  if cur is null then return jsonb_build_object('ok', false, 'error', 'Item not on this order.'); end if;
  if p_source = 'scan' and exists (select 1 from finished_goods_log l where l.order_id = p_order and l.item_description = p_item and l.kind = p_kind
       and l.source = 'scan' and l.created_by is not distinct from auth.uid() and l.note is null and l.size is not distinct from p_size and l.created_at > now() - interval '1.5 seconds') then
    return jsonb_build_object('ok', true, 'duplicate', true, 'item', cur);
  end if;
  bal := (cur->>'balance')::numeric;
  if p_kind = 'out' and p_qty > bal then over_ := true; end if;
  insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
  values (p_order, p_item, p_kind, p_qty, case when p_source in ('scan','manual','production') then p_source else 'manual' end, p_note, nullif(btrim(coalesce(p_size, '')), ''), auth.uid());
  select e into cur from jsonb_array_elements(fg_items(p_order)) e where e->>'item_description' = p_item limit 1;
  return jsonb_build_object('ok', true, 'item', cur, 'over', over_);
end $$;
grant execute on function fg_add(uuid, text, text, numeric, text, text, text) to authenticated;

-- migration_95.sql — v139: discount % on Retail invoices (order invoices have none). Run after migration_94.sql. Safe to run twice.
alter table retail_invoices add column if not exists discount_percent numeric not null default 0;
alter table retail_invoices add column if not exists discount_amount numeric not null default 0;

drop function if exists retail_create_invoice(text, text, jsonb, text);
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null, p_discount numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid;
        dp numeric := least(100, greatest(0, coalesce(p_discount, 0))); disc numeric; gst_net numeric; tot numeric;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'Scan or add at least one item.'); end if;
  select name into who from profiles where id = auth.uid();
  num := 'RINV/' || to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY') || '/' || lpad(nextval('retail_inv_seq')::text, 5, '0');
  insert into retail_invoices (number, customer_name, customer_phone, notes, created_by, created_by_name)
  values (num, nullif(btrim(coalesce(p_customer, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), p_notes, auth.uid(), who) returning * into inv;
  for l in select * from jsonb_array_elements(p_lines) loop
    q := coalesce(nullif(l->>'qty', '')::numeric, 0); pr := coalesce(nullif(l->>'unit_price', '')::numeric, 0); g := coalesce(nullif(l->>'gst_rate', '')::numeric, 0);
    if q <= 0 then continue; end if;
    lt := round(q * pr, 2); sub := sub + lt; gst := gst + round(lt * g / 100, 2); n := n + 1;
    pid := nullif(l->>'product_id', '')::uuid;
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
    if coalesce(l->>'kind', '') = 'order_item' and nullif(l->>'order_id', '') is not null and coalesce(l->>'item_description', '') <> '' then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
      values ((l->>'order_id')::uuid, l->>'item_description', 'out', q, 'scan', 'retail:' || inv.id::text, nullif(l->>'size', ''), auth.uid());
    elsif pid is not null then
      select stock_qty into cur from own_products where id = pid for update;
      if cur is not null then
        update own_products set stock_qty = greatest(0, stock_qty - q) where id = pid;
        insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (pid, -q, 'sale', null, 'retail:' || inv.id::text, auth.uid());
      end if;
    end if;
  end loop;
  if n = 0 then raise exception 'No valid items.'; end if;
  -- discount comes off the items total first; GST is then charged on the discounted value
  disc := round(sub * dp / 100, 2);
  gst_net := round(gst * (1 - dp / 100), 2);
  tot := sub - disc + gst_net;
  update retail_invoices set subtotal = sub, discount_percent = dp, discount_amount = disc, gst_amount = gst_net, total = tot where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', tot);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text, numeric) to authenticated;

-- migration_96.sql — v140: goods received from a purchase request now record the vendor and the price in Inventory.
-- Run after migration_95.sql. Safe to run twice.
alter table inventory_items add column if not exists supplier text;
alter table inventory_items add column if not exists last_purchase_amount numeric;
alter table inventory_items add column if not exists last_purchase_date date;
alter table inventory_machines add column if not exists supplier text;
alter table inventory_machines add column if not exists purchase_amount numeric;   -- total paid for the machines received
alter table inventory_machines add column if not exists unit_price numeric;        -- per machine

do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('last_purchase_amount' in d) = 0 then
    if position($q$update inventory_items set quantity = coalesce(quantity,0) + v_q,$q$ in d) = 0
       or position($q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)$q$ in d) = 0
       or position($q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)$q$ in d) = 0
    then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    -- accessories already in stock: keep the vendor and the amount of this purchase
    d := replace(d, $q$update inventory_items set quantity = coalesce(quantity,0) + v_q,$q$,
      $q$update inventory_items set supplier = coalesce(nullif(r.vendor,''), supplier), last_purchase_amount = case when v_amt > 0 then v_amt else last_purchase_amount end, last_purchase_date = v_today, quantity = coalesce(quantity,0) + v_q,$q$);
    -- new accessory item
    d := replace(d, $q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price)$q$,
      $q$insert into inventory_items (category, name, size, quantity, unit, notes, unit_price, supplier, last_purchase_amount, last_purchase_date)$q$);
    d := replace(d, $q$'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end);$q$,
      $q$'Received via purchase request', case when v_q > 0 and v_amt > 0 then round(v_amt / v_q, 4) end, nullif(r.vendor,''), case when v_amt > 0 then v_amt end, v_today);$q$);
    -- machines
    d := replace(d, $q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes)$q$,
      $q$insert into inventory_machines (model, model_other, machine_type, quantity, working_condition, purchase_date, notes, supplier, purchase_amount, unit_price)$q$);
    d := replace(d, $q$'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request');$q$,
      $q$'Working', coalesce(r.invoice_date, v_today), 'Received via purchase request', nullif(r.vendor,''), case when v_amt > 0 then v_amt end,
            case when v_amt > 0 then round(v_amt / greatest(coalesce((p_inv->>'quantity')::integer,1),1), 2) end);$q$);
    execute d;
  end if;
end $$;

-- fabric topped up from an existing line: show the latest vendor too (every receipt is still kept in fabric_receipts)
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position($q$update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$ in d) > 0 then
    d := replace(d, $q$update inventory_fabric set
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$, $q$update inventory_fabric set
        supplier = coalesce(nullif(r.vendor,''), supplier),
        stock_kg = coalesce(stock_kg,0) + v_kg,$q$);
    execute d;
  end if;
end $$;

-- migration_97.sql — v141: fabric cost showing ₹0 in Actual cost ("no price").
-- Cause: a fabric line was priced per kg only (or not at all) while cutting used it in metres (or the reverse). Using the fabric up never removes its price.
-- Run after migration_96.sql. Safe to run twice.

-- 1. receiving fabric: price BOTH per kg and per metre whenever both quantities are received (cost is the same either way)
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('v_m > 0 and v_kg = 0 and v_amt > 0' in d) > 0 then
    d := replace(d, 'v_m > 0 and v_kg = 0 and v_amt > 0', 'v_m > 0 and v_amt > 0');
    execute d;
  end if;
end $$;

-- 2. fill the gaps for fabric that was already received: price from the purchase receipts (total paid ÷ total received)
update inventory_fabric f set price_per_meter = x.p
from (select fabric_id, round(sum(amount) / sum(meters), 2) as p from fabric_receipts where coalesce(meters, 0) > 0 and coalesce(amount, 0) > 0 group by fabric_id) x
where x.fabric_id = f.id and f.price_per_meter is null;
update inventory_fabric f set price_per_kg = x.p
from (select fabric_id, round(sum(amount) / sum(kg), 2) as p from fabric_receipts where coalesce(kg, 0) > 0 and coalesce(amount, 0) > 0 group by fabric_id) x
where x.fabric_id = f.id and f.price_per_kg is null;

-- 3. set the price of a fabric line (also after it has been used up) and apply it to the cutting that used it with no price
create or replace function set_fabric_price(p_fabric uuid, p_price_kg numeric default null, p_price_meter numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_gm_pm_or_admin() or is_finance_admin()) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if not exists (select 1 from inventory_fabric where id = p_fabric) then return jsonb_build_object('ok', false, 'error', 'Fabric not found.'); end if;
  if coalesce(p_price_kg, 0) < 0 or coalesce(p_price_meter, 0) < 0 then return jsonb_build_object('ok', false, 'error', 'Price cannot be negative.'); end if;
  if p_price_kg is null and p_price_meter is null then return jsonb_build_object('ok', false, 'error', 'Enter a price per kg or per metre.'); end if;
  update inventory_fabric set price_per_kg = coalesce(p_price_kg, price_per_kg), price_per_meter = coalesce(p_price_meter, price_per_meter) where id = p_fabric;
  -- cutting entries that used this fabric while it had no price now carry that price (their order's cost then stays fixed)
  if p_price_kg is not null then update fabric_usage set price_per_kg = p_price_kg where fabric_id = p_fabric and price_per_kg is null; end if;
  if p_price_meter is not null then update fabric_usage set price_per_meter = p_price_meter where fabric_id = p_fabric and price_per_meter is null; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_fabric_price(uuid, numeric, numeric) to authenticated;

-- 4. Actual cost: tell the screen which fabric line each row is (so the missing price can be set right there)
do $$ declare d text; begin
  select pg_get_functiondef('order_actual_cost_internal(uuid)'::regprocedure) into d;
  if position('select u.fabric_id, u.created_at::date as cut_date' in d) = 0 then
    if position('select u.created_at::date as cut_date, f.fabric_type' in d) = 0 then raise exception 'order_actual_cost_internal has an unexpected shape'; end if;
    d := replace(d, 'select u.created_at::date as cut_date, f.fabric_type', 'select u.fabric_id, u.created_at::date as cut_date, f.fabric_type');
    execute d;
  end if;
end $$;

-- migration_98.sql — v143: Order Profitability uses the cost of what was actually USED (same figures as "Actual cost").
-- Run after migration_97.sql. Safe to run twice.
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', coalesce((c->'totals'->>'other')::numeric, 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;
grant execute on function orders_cost_summary() to authenticated;

-- Leads: the person who created a lead may also edit its contact details / address / notes, even if it was assigned to someone else.
drop policy if exists "leads_update" on sales_leads;
create policy "leads_update" on sales_leads for update
  using (is_sales_manager() or salesperson_id = my_employee_id() or created_by = auth.uid())
  with check (is_sales_manager() or salesperson_id = my_employee_id() or created_by = auth.uid());
-- migration_99.sql — v144: (1) commission funding source (order profit / company money / investor), (2) monthly machine service (25th → 1st) with a red alert.
-- Run after migration_98.sql. Safe to run twice.

-- ============ 1. Commission: where did the money come from? ============
alter table sales_commissions add column if not exists paid_from text;
alter table sales_commissions drop constraint if exists sales_commissions_paid_from_check;
alter table sales_commissions add constraint sales_commissions_paid_from_check check (paid_from is null or paid_from in ('profit','company','investor'));
-- commissions paid before this version: investor-funded ones are 'investor', the rest were paid from company funds
update sales_commissions c set paid_from = case when exists (select 1 from expenditures e where e.commission_id = c.id and e.investor_id is not null) then 'investor' else 'company' end
 where c.status = 'Paid' and c.paid_from is null;

drop function if exists commission_set_status(uuid[], text, text, uuid);
create or replace function commission_set_status(p_ids uuid[], p_status text, p_note text default null, p_investor uuid default null, p_source text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; who text; paid_on date := (now() at time zone 'Asia/Kolkata')::date; sp_name text; inv_name text; src text;
begin
  if not is_finance_admin() then return jsonb_build_object('ok', false, 'error', 'Only the admin can approve or pay commission.'); end if;
  if p_status not in ('Pending','Approved','Paid') then return jsonb_build_object('ok', false, 'error', 'Unknown status.'); end if;
  select name into who from profiles where id = auth.uid();
  src := case when p_investor is not null then 'investor' when p_source in ('profit','company') then p_source else 'company' end;
  if p_investor is not null then
    select name into inv_name from investors where id = p_investor;
    if inv_name is null then return jsonb_build_object('ok', false, 'error', 'Investor not found.'); end if;
  end if;
  for r in select * from sales_commissions where id = any(p_ids) for update loop
    if r.status = 'Paid' then continue; end if;                       -- never pay twice / never undo a payment
    if p_status = 'Approved' and r.status <> 'Pending' then continue; end if;
    if p_status = 'Pending' and r.status <> 'Approved' then continue; end if;
    if p_status = 'Approved' then
      update sales_commissions set status = 'Approved', approved_by = who, approved_at = now(), note = coalesce(p_note, note) where id = r.id;
    elsif p_status = 'Paid' then
      update sales_commissions set status = 'Paid', paid_by = who, paid_at = now(), paid_from = src, note = coalesce(p_note, note),
             approved_by = coalesce(approved_by, who), approved_at = coalesce(approved_at, now()) where id = r.id;
      select name into sp_name from employees where id = r.salesperson_id;
      insert into expenditures (category, item, vendor, amount, expense_date, notes, linked_order_id, commission_id, investor_id, created_by)
      values ('Commission', 'Sales commission ' || coalesce(r.order_number, '') || ' - ' || coalesce(sp_name, 'salesperson'),
              sp_name, r.amount, paid_on,
              'Auto-posted when commission was marked paid (' || r.period_key || ') — ' ||
                case src when 'investor' then 'paid by investor ' || inv_name when 'profit' then 'paid from the order profit' else 'paid from company money' end,
              r.order_id, r.id, p_investor, auth.uid())
      on conflict (commission_id) where commission_id is not null do nothing;
    else
      update sales_commissions set status = 'Pending', approved_by = null, approved_at = null where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
grant execute on function commission_set_status(uuid[], text, text, uuid, text) to authenticated;

-- Order Profitability: commission is shown on its own line, so keep it out of the "raw material / used" figure
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', greatest(coalesce((c->'totals'->>'other')::numeric, 0)
                 - coalesce((select sum(e.amount) from expenditures e where e.linked_order_id = o.id and e.category = 'Commission'), 0), 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;

-- ============ 2. Monthly machine service ============
create table if not exists machine_service_settings (id int primary key default 1 check (id = 1), since date not null default ((now() at time zone 'Asia/Kolkata')::date));
insert into machine_service_settings (id) values (1) on conflict do nothing;
alter table machine_service_settings enable row level security;
drop policy if exists mss_read on machine_service_settings;
create policy mss_read on machine_service_settings for select to authenticated using (true);

create table if not exists machine_services (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references inventory_machines(id) on delete cascade,
  service_month text not null,                 -- 'YYYY-MM' the service is for
  serviced_count int not null default 0,       -- how many machines of this entry have been serviced
  note text,
  completed_by text,
  completed_at timestamptz not null default now(),
  unique (machine_id, service_month)
);
alter table machine_services enable row level security;
drop policy if exists machine_services_read on machine_services;
create policy machine_services_read on machine_services for select to authenticated using (true);

-- where are we in the monthly cycle? window = 25th → 1st; overdue = last month not finished; upcoming = the rest of the month
create or replace function machine_service_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Kolkata')::date; d int := extract(day from (now() at time zone 'Asia/Kolkata'));
        due text; dl date; st text; v_since date; tot int; done int; pend int; prev text; prev_pend int; prev_end date;
begin
  select ms.since into v_since from machine_service_settings ms where ms.id = 1;
  select coalesce(sum(quantity), 0) into tot from inventory_machines;
  if d >= 25 then
    due := to_char(t, 'YYYY-MM'); dl := (date_trunc('month', t) + interval '1 month')::date; st := 'window';
  elsif d = 1 then
    due := to_char(t - 1, 'YYYY-MM'); dl := t; st := 'window';
  else
    prev := to_char((date_trunc('month', t) - interval '1 day')::date, 'YYYY-MM');
    prev_end := (date_trunc('month', t) - interval '1 day')::date;
    select coalesce(sum(m.quantity - least(m.quantity, coalesce(s.serviced_count, 0))), 0) into prev_pend
      from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = prev;
    if prev_pend > 0 and prev_end >= v_since then
      due := prev; dl := date_trunc('month', t)::date; st := 'overdue';
    else
      due := to_char(t, 'YYYY-MM'); dl := (date_trunc('month', t) + interval '1 month')::date; st := 'upcoming';
    end if;
  end if;
  select coalesce(sum(least(m.quantity, coalesce(s.serviced_count, 0))), 0) into done
    from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = due;
  pend := tot - done;
  return jsonb_build_object('state', st, 'due_month', due, 'deadline', dl, 'days_left', (dl - t), 'days_to_window', greatest(25 - d, 0),
    'total', tot, 'done', done, 'pending', pend, 'month_label', to_char(to_date(due || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY'));
end $$;
grant execute on function machine_service_info() to authenticated;

create or replace function machine_service_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare info jsonb := machine_service_info(); due text := info->>'due_month';
begin
  return info || jsonb_build_object('machines', coalesce((
    select jsonb_agg(jsonb_build_object('machine_id', m.id, 'model', case when m.model = 'OTHER' then coalesce(nullif(m.model_other, ''), 'Other') else m.model end,
             'machine_type', m.machine_type, 'quantity', m.quantity, 'condition', m.working_condition,
             'serviced', least(m.quantity, coalesce(s.serviced_count, 0)), 'note', s.note, 'by', s.completed_by, 'at', s.completed_at)
           order by (m.quantity - least(m.quantity, coalesce(s.serviced_count, 0))) desc, m.machine_type)
      from inventory_machines m left join machine_services s on s.machine_id = m.id and s.service_month = due), '[]'::jsonb));
end $$;
grant execute on function machine_service_status() to authenticated;

-- the mechanic (or anyone with Inventory access) marks a machine entry as serviced for the month being shown
create or replace function machine_service_mark(p_machine uuid, p_count int default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ok boolean; who text; due text := machine_service_info()->>'due_month'; q int; c int;
begin
  select (p.role in ('admin','hr','gm','pm','tl','cutting_master','finance')
          or exists (select 1 from user_module_access a where a.user_id = p.id and 'inventory' = any(a.modules))
          or exists (select 1 from employees e where e.id = p.employee_id and lower(e.role) = 'mechanic')), p.name
    into ok, who from profiles p where p.id = uid;
  if not coalesce(ok, false) then return jsonb_build_object('ok', false, 'error', 'Only the mechanic or Inventory users can mark a service.'); end if;
  select quantity into q from inventory_machines where id = p_machine;
  if q is null then return jsonb_build_object('ok', false, 'error', 'Machine not found.'); end if;
  c := greatest(0, least(q, coalesce(p_count, q)));
  if c = 0 then
    delete from machine_services where machine_id = p_machine and service_month = due;
  else
    insert into machine_services (machine_id, service_month, serviced_count, note, completed_by)
    values (p_machine, due, c, nullif(trim(coalesce(p_note, '')), ''), who)
    on conflict (machine_id, service_month) do update set serviced_count = excluded.serviced_count, note = coalesce(excluded.note, machine_services.note), completed_by = excluded.completed_by, completed_at = now();
    if c >= q then update inventory_machines set last_service_date = (now() at time zone 'Asia/Kolkata')::date where id = p_machine; end if;
  end if;
  return jsonb_build_object('ok', true, 'month', due);
end $$;
grant execute on function machine_service_mark(uuid, int, text) to authenticated;

-- red alert on the Dashboard ticker (Admin / GM / PM): from the 25th until the 1st, and afterwards while last month's service is unfinished
do $$
declare d text;
begin
  select pg_get_functiondef('factory_alerts()'::regprocedure) into d;
  if position('machine-service:' in d) = 0 then
    if position('where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)' in d) = 0 then raise exception 'factory_alerts has an unexpected shape'; end if;
    d := replace(d, 'where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)',
$q$where c.actual > f.approved_estimate * (1 + s.cost_overrun_pct / 100.0)

    -- 7. monthly machine service (25th -> 1st), red until every machine is serviced
    union all
    select 'machine-service:' || (x.i->>'due_month'), 'machine', 'critical', null,
           case when x.i->>'state' = 'overdue'
                then 'Machine service OVERDUE for ' || (x.i->>'month_label') || ': ' || (x.i->>'pending') || ' of ' || (x.i->>'total') || ' machine(s) still not serviced.'
                else 'Machine service for ' || (x.i->>'month_label') || ': ' || (x.i->>'pending') || ' of ' || (x.i->>'total') || ' machine(s) not serviced yet — '
                     || case when (x.i->>'days_left')::int <= 0 then 'LAST DAY (1st).' else (x.i->>'days_left') || ' day(s) left (deadline 1st).' end end
    from (select machine_service_info() as i) x
    where x.i->>'state' in ('window','overdue') and (x.i->>'pending')::int > 0$q$);
    execute d;
  end if;
end $$;
-- migration_100.sql — v145: T&P Kids — own kids-wear catalogue (images, sizes, counts, prices), per-size barcodes, stock in Inventory, sold through Retail.
-- Run after migration_99.sql. Safe to run twice.

create or replace function kids_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales','cutting_master','tl'))
$$;
create or replace function kids_manager() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager'))
$$;

create sequence if not exists kids_dress_seq;
create table if not exists kids_dresses (
  id uuid primary key default gen_random_uuid(),
  dress_no int not null unique default nextval('kids_dress_seq'),
  name text not null,
  description text,
  price numeric not null default 0,            -- selling price before GST (a size can override it)
  gst_rate numeric,                            -- null = use the Retail default GST %
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists kids_dress_images (
  id uuid primary key default gen_random_uuid(),
  dress_id uuid not null references kids_dresses(id) on delete cascade,
  url text not null,                           -- shown on the page (a /kids/... file or a public storage URL)
  storage_path text,                           -- set when the file was uploaded to storage (so Delete removes it)
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists kids_dress_images_dress on kids_dress_images(dress_id, sort_order);
create table if not exists kids_dress_sizes (
  id uuid primary key default gen_random_uuid(),
  dress_id uuid not null references kids_dresses(id) on delete cascade,
  size text not null,
  size_no int,
  qty int not null default 0 check (qty >= 0),
  price numeric,                               -- null = same as the dress price
  barcode text unique,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (dress_id, size)
);
create table if not exists kids_stock_log (
  id uuid primary key default gen_random_uuid(),
  size_id uuid references kids_dress_sizes(id) on delete set null,
  dress_name text, size text,
  change int not null,
  balance int,
  reason text not null default 'edit',         -- initial | edit | sale | cancel
  invoice_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table retail_invoice_lines add column if not exists kids_size_id uuid references kids_dress_sizes(id) on delete set null;
alter table retail_invoice_lines drop constraint if exists retail_invoice_lines_kind_check;
alter table retail_invoice_lines add constraint retail_invoice_lines_kind_check check (kind in ('order_item','product','manual','kids'));

-- barcode: KD + dress number + - + size number, e.g. KD005-3 (short, so it prints big enough to scan)
create or replace function trg_kids_size_barcode() returns trigger
language plpgsql security definer set search_path = public as $$
declare dn int;
begin
  if new.size_no is null then new.size_no := coalesce((select max(size_no) from kids_dress_sizes where dress_id = new.dress_id), 0) + 1; end if;
  if new.barcode is null or btrim(new.barcode) = '' then
    select dress_no into dn from kids_dresses where id = new.dress_id;
    new.barcode := 'KD' || lpad(dn::text, 3, '0') || '-' || new.size_no;
  end if;
  new.barcode := upper(btrim(new.barcode));
  return new;
end $$;
drop trigger if exists kids_size_barcode on kids_dress_sizes;
create trigger kids_size_barcode before insert or update of barcode on kids_dress_sizes for each row execute function trg_kids_size_barcode();

-- every change of a count is written to the stock log (reason comes from the caller, default 'edit')
create or replace function trg_kids_size_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text; why text := coalesce(nullif(current_setting('app.kids_reason', true), ''), 'edit'); inv uuid := nullif(current_setting('app.kids_invoice', true), '')::uuid;
begin
  select name into nm from kids_dresses where id = new.dress_id;
  if tg_op = 'INSERT' then
    if new.qty <> 0 then insert into kids_stock_log (size_id, dress_name, size, change, balance, reason, created_by) values (new.id, nm, new.size, new.qty, new.qty, case when why = 'edit' then 'initial' else why end, auth.uid()); end if;
  elsif new.qty <> old.qty then
    insert into kids_stock_log (size_id, dress_name, size, change, balance, reason, invoice_id, created_by) values (new.id, nm, new.size, new.qty - old.qty, new.qty, why, inv, auth.uid());
  end if;
  return null;
end $$;
drop trigger if exists kids_size_log on kids_dress_sizes;
create trigger kids_size_log after insert or update of qty on kids_dress_sizes for each row execute function trg_kids_size_log();

alter table kids_dresses enable row level security;
alter table kids_dress_images enable row level security;
alter table kids_dress_sizes enable row level security;
alter table kids_stock_log enable row level security;
do $$ declare t text; begin
  foreach t in array array['kids_dresses','kids_dress_images','kids_dress_sizes'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using (kids_user())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('create policy %I on %I for all to authenticated using (kids_manager()) with check (kids_manager())', t || '_write', t);
  end loop;
end $$;
drop policy if exists kids_stock_log_read on kids_stock_log;
create policy kids_stock_log_read on kids_stock_log for select to authenticated using (kids_user());
do $$ begin alter publication supabase_realtime add table kids_dresses; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table kids_dress_images; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table kids_dress_sizes; exception when others then null; end $$;

-- storage bucket for uploaded dress photos (public read so the page and Retail can show them)
do $$ begin
  insert into storage.buckets (id, name, public) values ('kids', 'kids', true) on conflict (id) do update set public = true;
exception when others then raise notice 'storage bucket kids not created: %', sqlerrm; end $$;
do $$ begin
  drop policy if exists kids_obj_insert on storage.objects;
  create policy kids_obj_insert on storage.objects for insert to authenticated with check (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_update on storage.objects;
  create policy kids_obj_update on storage.objects for update to authenticated using (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_delete on storage.objects;
  create policy kids_obj_delete on storage.objects for delete to authenticated using (bucket_id = 'kids' and kids_manager());
  drop policy if exists kids_obj_select on storage.objects;
  create policy kids_obj_select on storage.objects for select using (bucket_id = 'kids');
exception when others then raise notice 'storage policies for kids not created: %', sqlerrm; end $$;

-- ===== selling from Retail =====
-- takes qty off a size (never below 0) and logs it against the invoice
create or replace function kids_sell(p_size uuid, p_qty numeric, p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cur int;
begin
  select qty into cur from kids_dress_sizes where id = p_size for update;
  if cur is null then return; end if;
  perform set_config('app.kids_reason', 'sale', true); perform set_config('app.kids_invoice', p_invoice::text, true);
  update kids_dress_sizes set qty = greatest(0, qty - p_qty::int) where id = p_size;
  perform set_config('app.kids_reason', '', true); perform set_config('app.kids_invoice', '', true);
end $$;

create or replace function kids_restore_invoice(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  perform set_config('app.kids_reason', 'cancel', true); perform set_config('app.kids_invoice', p_invoice::text, true);
  for l in select kids_size_id, qty from retail_invoice_lines where invoice_id = p_invoice and kids_size_id is not null loop
    update kids_dress_sizes set qty = qty + l.qty::int where id = l.kids_size_id;
  end loop;
  perform set_config('app.kids_reason', '', true); perform set_config('app.kids_invoice', '', true);
end $$;

-- scan_code: a T&P Kids barcode returns the dress, size, price, stock and photo
do $$
declare d text;
begin
  select pg_get_functiondef('scan_code(text)'::regprocedure) into d;
  if position('kids_dress_sizes' in d) = 0 then
    if position($m$  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$m$ in d) = 0 then raise exception 'scan_code has an unexpected shape'; end if;
    d := replace(d, $m$  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$m$,
$q$  if kids_user() or retail_user() or stock_user() or is_finance_admin() then
    select jsonb_build_object('size_id', s.id, 'dress_id', k.id, 'name', k.name, 'size', s.size, 'barcode', s.barcode, 'qty', s.qty,
             'price', coalesce(s.price, k.price), 'gst_rate', k.gst_rate,
             'image_url', (select i.url from kids_dress_images i where i.dress_id = k.id order by i.sort_order, i.created_at limit 1))
      into it from kids_dress_sizes s join kids_dresses k on k.id = s.dress_id where upper(s.barcode) = c;
    if it is not null then return jsonb_build_object('kind', 'kids', 'kids', it); end if;
  end if;
  if not (stock_user() or is_finance_admin()) then return jsonb_build_object('kind', 'denied'); end if;$q$);
    execute d;
  end if;
end $$;

-- retail_create_invoice: kind 'kids' lines remember their size and take the count off T&P Kids stock
drop function if exists retail_create_invoice(text, text, jsonb, text, numeric);
create or replace function retail_create_invoice(p_customer text, p_phone text, p_lines jsonb, p_notes text default null, p_discount numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; inv retail_invoices%rowtype; q numeric; pr numeric; g numeric; sub numeric := 0; gst numeric := 0; n int := 0; who text; num text; lt numeric; cur numeric; pid uuid; ksid uuid;
        dp numeric := least(100, greatest(0, coalesce(p_discount, 0))); disc numeric; gst_net numeric; tot numeric;
begin
  if not retail_user() then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'Scan or add at least one item.'); end if;
  select name into who from profiles where id = auth.uid();
  num := 'RINV/' || to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY') || '/' || lpad(nextval('retail_inv_seq')::text, 5, '0');
  insert into retail_invoices (number, customer_name, customer_phone, notes, created_by, created_by_name)
  values (num, nullif(btrim(coalesce(p_customer, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), p_notes, auth.uid(), who) returning * into inv;
  for l in select * from jsonb_array_elements(p_lines) loop
    q := coalesce(nullif(l->>'qty', '')::numeric, 0); pr := coalesce(nullif(l->>'unit_price', '')::numeric, 0); g := coalesce(nullif(l->>'gst_rate', '')::numeric, 0);
    if q <= 0 then continue; end if;
    lt := round(q * pr, 2); sub := sub + lt; gst := gst + round(lt * g / 100, 2); n := n + 1;
    pid := nullif(l->>'product_id', '')::uuid;
    ksid := case when coalesce(l->>'kind', '') = 'kids' then nullif(l->>'kids_size_id', '')::uuid else null end;
    insert into retail_invoice_lines (invoice_id, kind, order_id, item_description, size, product_id, kids_size_id, description, qty, unit_price, gst_rate, line_total)
    values (inv.id, coalesce(nullif(l->>'kind', ''), 'manual'), nullif(l->>'order_id', '')::uuid, l->>'item_description', nullif(l->>'size', ''), pid, ksid, coalesce(nullif(l->>'description', ''), 'Item'), q, pr, g, lt);
    if ksid is not null then
      perform kids_sell(ksid, q, inv.id);
    elsif coalesce(l->>'kind', '') = 'order_item' and nullif(l->>'order_id', '') is not null and coalesce(l->>'item_description', '') <> '' then
      insert into finished_goods_log (order_id, item_description, kind, qty, source, note, size, created_by)
      values ((l->>'order_id')::uuid, l->>'item_description', 'out', q, 'scan', 'retail:' || inv.id::text, nullif(l->>'size', ''), auth.uid());
    elsif pid is not null then
      select stock_qty into cur from own_products where id = pid for update;
      if cur is not null then
        update own_products set stock_qty = greatest(0, stock_qty - q) where id = pid;
        insert into product_moves (product_id, qty, reason, invoice_id, note, created_by) values (pid, -q, 'sale', null, 'retail:' || inv.id::text, auth.uid());
      end if;
    end if;
  end loop;
  if n = 0 then raise exception 'No valid items.'; end if;
  disc := round(sub * dp / 100, 2);
  gst_net := round(gst * (1 - dp / 100), 2);
  tot := sub - disc + gst_net;
  update retail_invoices set subtotal = sub, discount_percent = dp, discount_amount = disc, gst_amount = gst_net, total = tot where id = inv.id;
  return jsonb_build_object('ok', true, 'id', inv.id, 'number', num, 'total', tot);
end $$;
grant execute on function retail_create_invoice(text, text, jsonb, text, numeric) to authenticated;

-- cancelling a retail invoice puts the T&P Kids pieces back
do $$
declare d text;
begin
  select pg_get_functiondef('retail_cancel(uuid)'::regprocedure) into d;
  if position('kids_restore_invoice' in d) = 0 then
    if position($m$  update retail_invoices set status = 'Cancelled' where id = p_id;$m$ in d) = 0 then raise exception 'retail_cancel has an unexpected shape'; end if;
    d := replace(d, $m$  update retail_invoices set status = 'Cancelled' where id = p_id;$m$, $q$  perform kids_restore_invoice(p_id);
  update retail_invoices set status = 'Cancelled' where id = p_id;$q$);
    execute d;
  end if;
end $$;

-- ===== first load: the 20 dresses and counts from the T&P Kids stock sheet (only when the catalogue is empty) =====
do $$ begin
  if not exists (select 1 from pg_type where typname = 'kids_seed_size') then create type kids_seed_size as (size text, qty int); end if;
end $$;
create or replace function kids_seed_dress(p_name text, p_desc text, p_img text, p_sizes kids_seed_size[]) returns void
language plpgsql security definer set search_path = public as $$
declare did uuid; s kids_seed_size; i int := 0;
begin
  insert into kids_dresses (name, description, sort_order) values (p_name, nullif(p_desc, ''), (select coalesce(max(sort_order), 0) + 1 from kids_dresses)) returning id into did;
  insert into kids_dress_images (dress_id, url) values (did, p_img);
  foreach s in array p_sizes loop
    i := i + 1;
    insert into kids_dress_sizes (dress_id, size, qty, sort_order) values (did, s.size, s.qty, i);
  end loop;
end $$;
do $$ begin
  if not exists (select 1 from kids_dresses) then
    perform kids_seed_dress('Red Floral Puff-Sleeve Frock', '', '/kids/dress-01.jpg', array[('1-2Y',1),('2-3Y',3),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',1),('7-8Y',1),('8-9Y',2)]::kids_seed_size[]);
    perform kids_seed_dress('Lavender Paisley Pinafore Dress', '', '/kids/dress-02.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',6),('5-6Y',5),('6-7Y',4),('7-8Y',3),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Purple Paisley Top & Pant Set', '', '/kids/dress-03.jpg', array[('1-2Y',0),('2-3Y',6),('3-4Y',4),('4-5Y',4),('5-6Y',3),('6-7Y',12),('7-8Y',4),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Ruffle-Sleeve Frock', '', '/kids/dress-04.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Yellow Schiffli Dress', '', '/kids/dress-05.jpg', array[('1-2Y',7),('2-3Y',6),('3-4Y',7),('4-5Y',7),('5-6Y',4),('6-7Y',6),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Red Printed Top & Pant Set', '', '/kids/dress-06.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',1),('5-6Y',4),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Floral Full-Sleeve Dress', '', '/kids/dress-07.jpg', array[('1-2Y',0),('2-3Y',3),('3-4Y',4),('4-5Y',3),('5-6Y',2),('6-7Y',3),('7-8Y',1),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Pink Check Party Dress', '', '/kids/dress-08.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Blue Print Flutter-Sleeve Dress', '', '/kids/dress-09.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',1),('4-5Y',2),('5-6Y',0),('6-7Y',1),('7-8Y',3),('8-9Y',1)]::kids_seed_size[]);
    perform kids_seed_dress('Grey Floral Tassel Dress', '', '/kids/dress-10.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',2),('7-8Y',3),('8-9Y',3)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Twirl Dress with Back Bow', '', '/kids/dress-11.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Blue Print Ruffle Dress', '', '/kids/dress-12.jpg', array[('1-2Y',3),('2-3Y',4),('3-4Y',0),('4-5Y',5),('5-6Y',5),('6-7Y',5),('7-8Y',5),('8-9Y',5)]::kids_seed_size[]);
    perform kids_seed_dress('Navy Print Tiered Dress', '', '/kids/dress-13.jpg', array[('1-2Y',7),('2-3Y',10),('3-4Y',8),('4-5Y',10),('5-6Y',9),('6-7Y',10),('7-8Y',5),('8-9Y',9)]::kids_seed_size[]);
    perform kids_seed_dress('Red Tiered Ruffle Frock', '', '/kids/dress-14.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Green Print Co-ord Set', 'Stock sheet note: 3-4Y has 1 extra top; 5-6Y and 6-7Y are each 1 top short.', '/kids/dress-15.jpg', array[('1-2Y',0),('2-3Y',10),('3-4Y',6),('4-5Y',3),('5-6Y',7),('6-7Y',7),('7-8Y',7),('8-9Y',4)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Top & Maroon Shorts Set', '', '/kids/dress-16.jpg', array[('1-2Y',0),('2-3Y',1),('3-4Y',0),('4-5Y',1),('5-6Y',1),('6-7Y',5),('7-8Y',3),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Floral Top & Red Shorts Set', '', '/kids/dress-17.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Green Floral Pinafore Dress', '', '/kids/dress-18.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',1),('8-9Y',0)]::kids_seed_size[]);
    perform kids_seed_dress('Cream Floral Collar Dress', '', '/kids/dress-19.jpg', array[('1-2Y',0),('2-3Y',3),('3-4Y',6),('4-5Y',4),('5-6Y',4),('6-7Y',5),('7-8Y',6),('8-9Y',1)]::kids_seed_size[]);
    perform kids_seed_dress('Navy Floral Flutter Dress', '', '/kids/dress-20.jpg', array[('1-2Y',0),('2-3Y',0),('3-4Y',0),('4-5Y',0),('5-6Y',0),('6-7Y',0),('7-8Y',0),('8-9Y',0)]::kids_seed_size[]);
  end if;
end $$;
drop function if exists kids_seed_dress(text, text, text, kids_seed_size[]);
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
-- migration_102.sql — v147: an order marked Shipped now counts as dispatched on the customer tracking page.
-- The customer page / Deliveries only count rows in order_deliveries. Marking an order Shipped (then Completed) never created
-- those rows, so the page kept saying "442 yet to dispatch". Now: when an order becomes Shipped, every piece not yet logged is
-- logged as dispatched that day (customer then confirms it from the tracking link). Also fixes orders already Shipped/Completed
-- that have no dispatch entries at all. Run after migration_101.sql. Safe to run twice.

create or replace function log_remaining_dispatch(p_order uuid, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare it record; sent numeric; left_qty numeric; n int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for it in
    select x.it->>'description' as descr, coalesce(nullif(x.it->>'quantity', '')::numeric, 0) as qty
      from orders o cross join lateral jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as x(it) where o.id = p_order
  loop
    if coalesce(it.descr, '') = '' then continue; end if;
    select coalesce(sum(quantity), 0) into sent from order_deliveries where order_id = p_order and item_description = it.descr;
    left_qty := it.qty - sent;
    if left_qty > 0 then
      insert into order_deliveries (order_id, date, item_description, quantity, notes, updated_by)
      values (p_order, today, it.descr, left_qty, p_note, 'System');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function trg_orders_ship_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    perform log_remaining_dispatch(new.id, 'Logged automatically when the order was marked Shipped');
  end if;
  return null;
end $$;
drop trigger if exists orders_ship_log on orders;
create trigger orders_ship_log after update of status on orders for each row execute function trg_orders_ship_log();

-- orders already Shipped / Completed / Rejected-by-customer that never had any dispatch logged
do $$
declare r record;
begin
  alter table order_deliveries disable trigger deliveries_require_quality;
  for r in select o.id from orders o where o.status in ('Shipped', 'Completed')
            and not exists (select 1 from order_deliveries d where d.order_id = o.id) loop
    perform log_remaining_dispatch(r.id, 'Logged automatically: the order was already marked Shipped / Completed');
  end loop;
  alter table order_deliveries enable trigger deliveries_require_quality;
exception when others then
  alter table order_deliveries enable trigger deliveries_require_quality;
  raise;
end $$;
-- migration_103.sql — v148: orders are no longer auto-logged as dispatched when marked Shipped.
-- Instead the app reminds the user to log the dispatch in Orders → Deliveries (customer tracking counts only logged deliveries).
-- The one-time fix in migration_102 for orders that were already Shipped/Completed with no entries is left as it is.
-- Run after migration_102.sql. Safe to run twice.
drop trigger if exists orders_ship_log on orders;
drop function if exists trg_orders_ship_log();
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
-- migration_105.sql — v154: Order Profitability uses the same labour figure as the Actual cost window.
-- orders_cost_summary() now also returns 'manpower' (labour: monthly salary / days, split across orders a person worked on the same day).
-- Run after migration_104.sql. Safe to run twice.
create or replace function orders_cost_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_finance_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'fabric', coalesce((c->'totals'->>'fabric')::numeric, 0),
      'materials', coalesce((c->'totals'->>'materials')::numeric, 0),
      'other', greatest(coalesce((c->'totals'->>'other')::numeric, 0)
                 - coalesce((select sum(e.amount) from expenditures e where e.linked_order_id = o.id and e.category = 'Commission'), 0), 0),
      'manpower', coalesce((c->'totals'->>'manpower')::numeric, 0),
      'unpriced', coalesce((c->>'unpriced_lines')::int, 0)))
    from orders o cross join lateral (select order_actual_cost_internal(o.id)::jsonb as c) x(c)), '[]'::jsonb);
end $$;
grant execute on function orders_cost_summary() to authenticated;
-- migration_106.sql — v155: Admin / GM / PM can move an order's quality stage BACK, step by step, down to "before the first-piece check is requested".
-- Targets (earlier than the order's current stage only):
--   gate2         → Gate 2 waiting for the quality team again
--   pm_review     → Production Manager review pending again (Gate 2 not started)
--   tl_completion → team lead has to submit the finished quantity again
--   first_piece   → Gate 1 (first piece) waiting for the quality team again
--   request       → back to the start: first-piece check not yet requested
-- The old inspection records are kept as history; every move-back is logged in quality_flow_log with the reason.
-- Not allowed once the order is Shipped / Completed. Run after migration_105.sql. Safe to run twice.
create table if not exists quality_flow_log (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  from_stage text, to_stage text, reason text,
  by_name text, by_id uuid, created_at timestamptz not null default now()
);
alter table quality_flow_log enable row level security;
drop policy if exists "qfl_select" on quality_flow_log;
create policy "qfl_select" on quality_flow_log for select using (auth.role() = 'authenticated');

create or replace function flow_stage_rank(f order_flow) returns int language sql immutable as $$
  select case
    when f.gate2_status = 'Approved' then 5
    when f.pm_review_status = 'Approved' then 4
    when f.pm_review_status in ('Pending', 'Rejected') then 3
    when f.first_piece_status = 'Approved' then 2
    when f.first_piece_status in ('Pending', 'Rejected') then 1
    else 0 end;
$$;

create or replace function quality_move_back(p_order uuid, p_target text, p_reason text) returns json
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text; f order_flow%rowtype; o orders%rowtype; cur int; tgt int; names text[] := array['request','first_piece','tl_completion','pm_review','gate2','done'];
begin
  select role, name into v_role, v_name from profiles where id = auth.uid();
  if v_role not in ('admin', 'gm', 'pm') then return json_build_object('ok', false, 'error', 'Only admin, GM or the Production Manager can move a quality stage back'); end if;
  if coalesce(trim(p_reason), '') = '' then return json_build_object('ok', false, 'error', 'Write the reason for moving it back'); end if;
  tgt := case p_target when 'request' then 0 when 'first_piece' then 1 when 'tl_completion' then 2 when 'pm_review' then 3 when 'gate2' then 4 else null end;
  if tgt is null then return json_build_object('ok', false, 'error', 'Unknown stage'); end if;
  select * into o from orders where id = p_order;
  if not found then return json_build_object('ok', false, 'error', 'Order not found'); end if;
  if o.status in ('Shipped', 'Completed') then return json_build_object('ok', false, 'error', 'This order is already ' || o.status || ' — its quality stages can no longer be moved back'); end if;
  perform flow_row(p_order);
  select * into f from order_flow where order_id = p_order for update;
  cur := flow_stage_rank(f);
  if tgt >= cur then return json_build_object('ok', false, 'error', 'Choose a stage earlier than the current one'); end if;

  -- reset everything after the target stage
  if tgt <= 3 then
    update order_flow set gate2_status = 'Not started', gate2_by = null, gate2_at = null where order_id = p_order;
  end if;
  if tgt <= 2 then
    update order_flow set pm_review_status = 'Not submitted', pm_review_by = null, pm_review_at = null, pm_review_note = null,
      tl_completed = '{}'::jsonb, tl_note = null, tl_submitted_by = null, tl_submitted_at = null where order_id = p_order;
  end if;
  if tgt = 0 then
    update order_flow set first_piece_status = 'Not requested', first_piece_requested_by = null, first_piece_requested_at = null, first_piece_by = null, first_piece_at = null where order_id = p_order;
  elsif tgt = 1 then
    update order_flow set first_piece_status = 'Pending', first_piece_by = null, first_piece_at = null, first_piece_requested_at = coalesce(first_piece_requested_at, now()) where order_id = p_order;
  elsif tgt = 3 then
    update order_flow set pm_review_status = 'Pending', pm_review_by = null, pm_review_at = null, pm_review_note = null where order_id = p_order;
  elsif tgt = 4 then
    update order_flow set gate2_status = 'Pending', gate2_by = null, gate2_at = null where order_id = p_order;
  end if;
  update order_flow set updated_at = now() where order_id = p_order;
  -- the final inspection (Gate 3) result no longer stands once an earlier gate is reopened
  if tgt <= 4 and o.quality_status <> 'Not inspected' then
    update orders set quality_status = 'Not inspected', quality_approved_at = null, quality_approved_by = null where id = p_order;
  end if;
  insert into quality_flow_log (order_id, from_stage, to_stage, reason, by_name, by_id)
  values (p_order, names[cur + 1], p_target, trim(p_reason), v_name, auth.uid());
  return json_build_object('ok', true);
end $$;
grant execute on function flow_stage_rank(order_flow) to authenticated;
grant execute on function quality_move_back(uuid, text, text) to authenticated;
-- migration_107.sql — v157
-- 1. Actual cost now includes the cutting team (Cutting Master + cutters): each day's salary of the cutting team (everyone not marked
--    absent) is shared between the orders cut that day in proportion to pieces cut. It is part of "manpower" (labour) everywhere.
-- 2. Price estimate (CRM & Sales): fabric rates, cost settings (transport, electricity, elastic, collar & cuffs, design/sublimation, stitching,
--    profit %, bargain %), saved estimates, and estimate_data() which gives sales people the rates without exposing purchase records.
-- Run after migration_106.sql. Safe to run twice.

-- ============================================================ 1. actual cost incl. cutting team
create or replace function order_actual_cost_internal(p_order uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare fabric json; mats json; other json; crew json; stocked json; cutters json;
        t_fabric numeric; t_mats numeric; t_other numeric; t_transport numeric; t_crew numeric; t_cut numeric; unpriced int;
begin

  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into fabric, t_fabric from (
    select u.created_at::date as cut_date, f.fabric_type, f.color, u.kg_used, u.meters_used,
           coalesce(u.price_per_kg, f.price_per_kg) as price_per_kg, coalesce(u.price_per_meter, f.price_per_meter) as price_per_meter,
           coalesce(u.kg_used,0) * coalesce(u.price_per_kg, f.price_per_kg, 0)
             + coalesce(u.meters_used,0) * coalesce(u.price_per_meter, f.price_per_meter, 0) as cost
    from fabric_usage u left join inventory_fabric f on f.id = u.fabric_id
    where u.order_id = p_order and u.restored = false) x;

  select coalesce(json_agg(x order by x.used_on), '[]'::json), coalesce(sum(x.cost), 0) into mats, t_mats from (
    select m.used_on, m.item_name, m.category, m.unit, m.quantity, m.unit_price, m.quantity * coalesce(m.unit_price, 0) as cost
    from order_material_usage m where m.order_id = p_order and not m.returned) x;

  select coalesce(json_agg(x order by x.expense_date), '[]'::json), coalesce(sum(x.amount), 0),
         coalesce(sum(x.amount) filter (where x.category = 'Transport'), 0) into other, t_other, t_transport from (
    select e.expense_date, e.category, e.item, e.vendor, e.amount from expenditures e
    where e.linked_order_id = p_order and e.category <> 'Salary'
      and not exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x), '[]'::json) into stocked from (
    select e.expense_date, e.item, e.amount from expenditures e
    where e.linked_order_id = p_order
      and exists (select 1 from purchase_requests pr where pr.expenditure_id = e.id and pr.category in ('Fabric','Accessories'))) x;

  select coalesce(json_agg(x order by x.work_date, x.name), '[]'::json), coalesce(sum(x.cost), 0) into crew, t_crew from (
    select e.name, l.work_date,
           round((coalesce(e.base_salary,0) / extract(day from (date_trunc('month', l.work_date) + interval '1 month - 1 day')))
                 / (select count(distinct l2.order_id) from order_labor l2 where l2.employee_id = l.employee_id and l2.work_date = l.work_date), 2) as cost
    from order_labor l join employees e on e.id = l.employee_id where l.order_id = p_order) x;

  -- cutting team (Cutting Master + cutters): the day's salary of everyone not marked absent, shared between the orders cut that day by pieces cut
  select coalesce(json_agg(x order by x.cut_date), '[]'::json), coalesce(sum(x.cost), 0) into cutters, t_cut from (
    select d.cut_date, d.pieces as pieces_cut, d.day_pieces, t.team_cost as team_day_cost, t.members,
           round(t.team_cost * d.pieces / nullif(d.day_pieces, 0), 2) as cost
    from (
      select ce.cut_date,
             sum(case when ce.order_id = p_order then ce.pcs else 0 end) as pieces,
             sum(ce.pcs) as day_pieces
        from (select e2.order_id, e2.cut_date, (select coalesce(sum(nullif(v.value, '')::numeric), 0) from jsonb_each_text(e2.sizes) v) as pcs
                from cutting_entries e2 where e2.status <> 'Rejected') ce
       where ce.cut_date in (select e3.cut_date from cutting_entries e3 where e3.order_id = p_order and e3.status <> 'Rejected')
       group by ce.cut_date) d
    cross join lateral (
      select coalesce(sum(coalesce(m.base_salary, 0) / extract(day from (date_trunc('month', d.cut_date) + interval '1 month - 1 day'))), 0) as team_cost,
             count(*) as members
        from employees m
       where m.role in ('Cutting Master', 'Cutter') and coalesce(m.status, 'Active') = 'Active'
         and not exists (select 1 from attendance a where a.employee_id = m.id and a.date = d.cut_date and a.status ilike 'absent%')) t
    where d.pieces > 0) x;
  t_crew := t_crew + t_cut;

  select (select count(*) from json_array_elements(fabric) r where coalesce((r->>'cost')::numeric,0) = 0)
       + (select count(*) from json_array_elements(mats) r where coalesce((r->>'unit_price')::numeric,0) = 0) into unpriced;

  return json_build_object('fabric', fabric, 'materials', mats, 'other', other, 'stock_purchases', stocked, 'crew', crew, 'cutting_team', cutters,
    'totals', json_build_object('fabric', t_fabric, 'materials', t_mats, 'other', t_other, 'transport', t_transport, 'manpower', t_crew, 'cutting', t_cut,
                                'total', t_fabric + t_mats + t_other + t_crew),
    'unpriced_lines', unpriced);
end $$;
grant execute on function order_actual_cost_internal(uuid) to service_role;
revoke execute on function order_actual_cost_internal(uuid) from public, anon, authenticated;
grant execute on function order_actual_cost_internal(uuid) to service_role;

-- ============================================================ 2. price estimate
create table if not exists estimate_settings (
  id int primary key default 1 check (id = 1),
  transport numeric not null default 0,        -- Rs per piece
  electricity numeric not null default 0,      -- Rs per piece
  elastic numeric not null default 0,          -- Rs per pant / skirt
  collar_cuff numeric not null default 0,      -- Rs per T-shirt
  design_extra numeric not null default 70,    -- Rs per piece for a design
  sublimation_extra numeric not null default 70,
  labour_tshirt numeric not null default 0,    -- stitching & finishing, Rs per piece
  labour_pant numeric not null default 0,
  labour_skirt numeric not null default 0,
  kg_tshirt numeric not null default 0.2, kg_pant numeric not null default 0.3, kg_skirt numeric not null default 0.25,   -- fabric per piece (kg)
  m_tshirt numeric not null default 0.75, m_pant numeric not null default 1.1, m_skirt numeric not null default 0.9,        -- fabric per piece (metres)
  profit_pct numeric not null default 30,
  bargain_pct numeric not null default 20,
  updated_at timestamptz default now(), updated_by text
);
insert into estimate_settings (id) values (1) on conflict do nothing;
alter table estimate_settings enable row level security;
drop policy if exists estimate_settings_manage on estimate_settings;
create policy estimate_settings_manage on estimate_settings for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm')) with check (my_role() in ('admin', 'finance', 'gm', 'pm'));

-- fabric types with a cost, typed in by hand (rate per kg or per metre); overrides the inventory / purchase rate when fabric_id is set
create table if not exists fabric_rates (
  id uuid primary key default gen_random_uuid(),
  fabric_id uuid references inventory_fabric(id) on delete cascade,
  name text not null,
  unit text not null default 'kg' check (unit in ('kg', 'm')),
  rate numeric not null default 0,
  note text,
  updated_at timestamptz default now(), updated_by text
);
alter table fabric_rates enable row level security;
drop policy if exists fabric_rates_manage on fabric_rates;
create policy fabric_rates_manage on fabric_rates for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm')) with check (my_role() in ('admin', 'finance', 'gm', 'pm'));

create table if not exists price_estimates (
  id uuid primary key default gen_random_uuid(),
  customer text, note text,
  lines jsonb not null default '[]',
  totals jsonb not null default '{}',
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now()
);
alter table price_estimates enable row level security;
drop policy if exists price_estimates_select on price_estimates;
create policy price_estimates_select on price_estimates for select
  using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales_manager') or (my_role() = 'sales' and created_by = auth.uid()));
drop policy if exists price_estimates_insert on price_estimates;
create policy price_estimates_insert on price_estimates for insert
  with check (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));
drop policy if exists price_estimates_delete on price_estimates;
create policy price_estimates_delete on price_estimates for delete
  using (my_role() in ('admin', 'sales_manager') or created_by = auth.uid());

-- rates + settings for the estimator. Fabric rate = hand-typed rate, else the price on the fabric in Inventory, else the latest purchase rate.
create or replace function estimate_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from estimate_settings s where id = 1),
    'fabrics', coalesce((
      select jsonb_agg(r order by r->>'label') from (
        select jsonb_build_object(
          'key', 'inv-' || f.id, 'fabric_id', f.id, 'rate_id', fr.id,
          'label', f.fabric_type || coalesce(' - ' || nullif(f.color, ''), '') || coalesce(' (' || f.weight_gsm::text || ' GSM)', ''),
          'unit', case when fr.id is not null then fr.unit when coalesce(f.price_per_kg, 0) > 0 then 'kg' when coalesce(f.price_per_meter, 0) > 0 then 'm'
                       when coalesce(pr.kg_rate, 0) > 0 then 'kg' when coalesce(pr.m_rate, 0) > 0 then 'm' else 'kg' end,
          'rate', coalesce(case when fr.id is not null then fr.rate end,
                           nullif(f.price_per_kg, 0), nullif(f.price_per_meter, 0), nullif(pr.kg_rate, 0), nullif(pr.m_rate, 0), 0),
          'source', case when fr.id is not null then 'typed' when coalesce(f.price_per_kg, f.price_per_meter, 0) > 0 then 'inventory'
                         when coalesce(pr.kg_rate, pr.m_rate, 0) > 0 then 'purchase' else 'none' end,
          'stock_kg', f.stock_kg, 'stock_m', f.stock_meters) as r
          from inventory_fabric f
          left join lateral (select * from fabric_rates x where x.fabric_id = f.id order by x.updated_at desc limit 1) fr on true
          left join lateral (select round(r1.amount / nullif(r1.kg, 0), 2) as kg_rate, round(r1.amount / nullif(r1.meters, 0), 2) as m_rate
                               from fabric_receipts r1 where r1.fabric_id = f.id and coalesce(r1.amount, 0) > 0 order by r1.received_on desc nulls last, r1.created_at desc limit 1) pr on true
        union all
        select jsonb_build_object('key', 'rate-' || x.id, 'fabric_id', null, 'rate_id', x.id, 'label', x.name, 'unit', x.unit, 'rate', x.rate, 'source', 'typed', 'stock_kg', null, 'stock_m', null)
          from fabric_rates x where x.fabric_id is null) t), '[]'::jsonb));
end $$;
grant execute on function estimate_data() to authenticated;
-- v158: merge small leftover fabric entries (same fabric type + colour, each under 10 kg and under 10 m) into one entry,
-- after Admin / HR / GM / PM approval. Safe to re-run. Run after migration_107.sql.

create table if not exists fabric_merge_requests (
  id uuid primary key default gen_random_uuid(),
  fabric_ids uuid[] not null,
  entries jsonb not null default '[]',        -- snapshot when requested: [{id, fabric_type, color, supplier, stock_kg, stock_meters}]
  fabric_type text, color text,
  total_kg numeric default 0, total_meters numeric default 0,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  requested_by uuid, requested_by_name text, requested_at timestamptz default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text,
  merged_into uuid,
  merged_kg numeric, merged_meters numeric
);
alter table fabric_merge_requests enable row level security;
drop policy if exists fabric_merge_select on fabric_merge_requests;
create policy fabric_merge_select on fabric_merge_requests for select
  using (my_role() in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl'));
do $$ begin alter publication supabase_realtime add table fabric_merge_requests; exception when others then null; end $$;

-- groups of active entries that qualify: same type + colour, each below 10 kg and below 10 m, at least two of them
create or replace function fabric_merge_suggestions() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl') then raise exception 'Not allowed'; end if;
  return coalesce((
    select json_agg(g order by g.fabric_type, g.color) from (
      select min(f.fabric_type) as fabric_type, coalesce(min(f.color), '') as color,
             sum(coalesce(f.stock_kg, 0)) as total_kg, sum(coalesce(f.stock_meters, 0)) as total_meters,
             count(distinct f.weight_gsm) filter (where f.weight_gsm is not null) > 1 as gsm_differs,
             exists (select 1 from fabric_merge_requests r where r.status = 'Pending' and r.fabric_ids && array_agg(f.id)) as pending,
             json_agg(json_build_object('id', f.id, 'supplier', f.supplier, 'weight_gsm', f.weight_gsm,
                      'stock_kg', coalesce(f.stock_kg, 0), 'stock_meters', coalesce(f.stock_meters, 0)) order by f.created_at) as entries,
             json_agg(f.id order by f.created_at) as ids
        from inventory_fabric f
       where f.exhausted_at is null
         and coalesce(f.stock_kg, 0) < 10 and coalesce(f.stock_meters, 0) < 10
         and (coalesce(f.stock_kg, 0) > 0 or coalesce(f.stock_meters, 0) > 0)
       group by lower(trim(f.fabric_type)), lower(trim(coalesce(f.color, '')))
      having count(*) >= 2
    ) g), '[]'::json);
end $$;
grant execute on function fabric_merge_suggestions() to authenticated;

create or replace function fabric_merge_request(p_ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_n int; v_groups int; v_low int; v_id uuid; v_ent jsonb; v_type text; v_color text;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance', 'cutting_master', 'tl') then raise exception 'Not allowed'; end if;
  select count(*), count(distinct (lower(trim(fabric_type)) || '|' || lower(trim(coalesce(color, ''))))),
         count(*) filter (where exhausted_at is null and coalesce(stock_kg, 0) < 10 and coalesce(stock_meters, 0) < 10)
    into v_n, v_groups, v_low from inventory_fabric where id = any(p_ids);
  if coalesce(array_length(p_ids, 1), 0) < 2 or v_n <> array_length(p_ids, 1) then raise exception 'Pick at least two fabric entries'; end if;
  if v_groups <> 1 then raise exception 'Only entries of the same fabric type and colour can be merged'; end if;
  if v_low <> v_n then raise exception 'Every entry must have less than 10 kg and less than 10 m left'; end if;
  if exists (select 1 from fabric_merge_requests r where r.status = 'Pending' and r.fabric_ids && p_ids) then
    raise exception 'A merge request for these entries is already waiting for approval';
  end if;
  select jsonb_agg(jsonb_build_object('id', id, 'fabric_type', fabric_type, 'color', color, 'supplier', supplier,
                   'stock_kg', coalesce(stock_kg, 0), 'stock_meters', coalesce(stock_meters, 0)) order by created_at),
         min(fabric_type), min(color) into v_ent, v_type, v_color from inventory_fabric where id = any(p_ids);
  insert into fabric_merge_requests (fabric_ids, entries, fabric_type, color, total_kg, total_meters, requested_by, requested_by_name)
  select p_ids, v_ent, v_type, v_color, sum(coalesce(stock_kg, 0)), sum(coalesce(stock_meters, 0)), auth.uid(),
         (select name from profiles where id = auth.uid())
    from inventory_fabric where id = any(p_ids)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function fabric_merge_request(uuid[]) to authenticated;

create or replace function fabric_merge_decide(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  r fabric_merge_requests%rowtype; v_keep uuid; v_kg numeric; v_m numeric; v_pk numeric; v_pm numeric;
  v_sup text; v_notes text; v_name text; c record; v_cnt int; v_low int; v_groups int;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm') then raise exception 'Only Admin, HR, GM or PM can decide a merge'; end if;
  select * into r from fabric_merge_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already %', lower(r.status); end if;
  select name into v_name from profiles where id = auth.uid();

  if not p_approve then
    update fabric_merge_requests set status = 'Rejected', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note where id = p_id;
    return json_build_object('status', 'Rejected');
  end if;

  -- stock may have moved since the request was raised: check again on today's numbers
  select count(*), count(*) filter (where exhausted_at is null and coalesce(stock_kg, 0) < 10 and coalesce(stock_meters, 0) < 10),
         count(distinct (lower(trim(fabric_type)) || '|' || lower(trim(coalesce(color, '')))))
    into v_cnt, v_low, v_groups from inventory_fabric where id = any(r.fabric_ids);
  if v_cnt < 2 or v_groups <> 1 or v_low <> v_cnt then
    raise exception 'The stock changed since this was requested (an entry was used up, removed, or is now 10 kg / 10 m or more). Reject this request and raise a new one.';
  end if;

  select id into v_keep from inventory_fabric where id = any(r.fabric_ids) order by created_at, id limit 1;
  select sum(coalesce(stock_kg, 0)), sum(coalesce(stock_meters, 0)),
         case when sum(coalesce(stock_kg, 0)) > 0 and bool_or(price_per_kg is not null) then sum(coalesce(price_per_kg, 0) * coalesce(stock_kg, 0)) / nullif(sum(case when price_per_kg is not null then coalesce(stock_kg, 0) end), 0) end,
         case when sum(coalesce(stock_meters, 0)) > 0 and bool_or(price_per_meter is not null) then sum(coalesce(price_per_meter, 0) * coalesce(stock_meters, 0)) / nullif(sum(case when price_per_meter is not null then coalesce(stock_meters, 0) end), 0) end,
         string_agg(distinct nullif(trim(supplier), ''), ' / ')
    into v_kg, v_m, v_pk, v_pm, v_sup from inventory_fabric where id = any(r.fabric_ids);
  select notes into v_notes from inventory_fabric where id = v_keep;

  -- point everything that referenced the other entries (orders' fabric usage, cutting, receipts, rates…) at the surviving one
  for c in
    select cl.relname as tbl, a.attname as col
      from pg_constraint k
      join pg_class cl on cl.oid = k.conrelid
      join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
     where k.contype = 'f' and k.confrelid = 'public.inventory_fabric'::regclass and array_length(k.conkey, 1) = 1
  loop
    execute format('update public.%I set %I = $1 where %I = any($2)', c.tbl, c.col, c.col) using v_keep, array_remove(r.fabric_ids, v_keep);
  end loop;

  delete from inventory_fabric where id = any(r.fabric_ids) and id <> v_keep;
  update inventory_fabric set stock_kg = v_kg, stock_meters = v_m,
         price_per_kg = coalesce(round(v_pk, 2), price_per_kg), price_per_meter = coalesce(round(v_pm, 2), price_per_meter),
         supplier = coalesce(v_sup, supplier),
         notes = trim(both E'\n ' from coalesce(v_notes, '') || E'\nMerged on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD-MM-YYYY') || ' from ' || array_length(r.fabric_ids, 1) || ' entries (' || coalesce(v_sup, '') || ')')
   where id = v_keep;
  update fabric_merge_requests set status = 'Approved', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note,
         merged_into = v_keep, merged_kg = v_kg, merged_meters = v_m where id = p_id;
  return json_build_object('status', 'Approved', 'fabric_id', v_keep, 'stock_kg', v_kg, 'stock_meters', v_m);
end $$;
grant execute on function fabric_merge_decide(uuid, boolean, text) to authenticated;
-- v160: price estimate — accessories cost, new default cost items, fabric per piece taken from past cutting.
-- Run after migration_108.sql. Safe to re-run.

alter table estimate_settings add column if not exists accessories numeric not null default 0;

-- starting values asked for: stitching 80, electricity 10, transport 10, accessories 10 (only fills items that are still 0)
update estimate_settings set
  transport = case when coalesce(transport, 0) = 0 then 10 else transport end,
  electricity = case when coalesce(electricity, 0) = 0 then 10 else electricity end,
  accessories = case when coalesce(accessories, 0) = 0 then 10 else accessories end,
  labour_tshirt = case when coalesce(labour_tshirt, 0) = 0 then 80 else labour_tshirt end,
  labour_pant = case when coalesce(labour_pant, 0) = 0 then 80 else labour_pant end,
  labour_skirt = case when coalesce(labour_skirt, 0) = 0 then 80 else labour_skirt end
 where id = 1;

-- what past cutting really used: per fabric and item, the kg / metres used and the pieces cut with it
-- (a cutting entry that used several fabrics shares its pieces between them in proportion to what each used; rejected entries are left out)
create or replace function estimate_history() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('fabric_id', fabric_id, 'item', item, 'kg', kg, 'meters', m, 'pieces', pcs))
    from (
      select u.fabric_id, c.item_description as item,
             sum(coalesce(u.kg_used, 0)) as kg, sum(coalesce(u.meters_used, 0)) as m,
             sum(p.pieces * case when t.tot > 0 then (coalesce(u.kg_used, 0) + coalesce(u.meters_used, 0)) / t.tot else 1.0 / t.n end) as pcs
        from fabric_usage u
        join cutting_entries c on c.id = u.cutting_entry_id and c.status <> 'Rejected'
        join lateral (select coalesce(sum((e.value)::numeric), 0) as pieces
                        from jsonb_each_text(coalesce(c.sizes, '{}'::jsonb)) e where e.value ~ '^[0-9]+(\.[0-9]+)?$') p on true
        join lateral (select sum(coalesce(x.kg_used, 0) + coalesce(x.meters_used, 0)) as tot, count(*) as n
                        from fabric_usage x where x.cutting_entry_id = c.id and not coalesce(x.restored, false)) t on true
       where not coalesce(u.restored, false) and u.fabric_id is not null
       group by u.fabric_id, c.item_description
      having sum(p.pieces * case when t.tot > 0 then (coalesce(u.kg_used, 0) + coalesce(u.meters_used, 0)) / t.tot else 1.0 / t.n end) > 0
    ) z), '[]'::jsonb);
end $$;
grant execute on function estimate_history() to authenticated;
-- v161: price estimate — costs per garment (from the cost sheets), swatch-book fabrics with colours, shorts, edit / delete estimates.
-- Run after migration_109.sql. Safe to re-run.

alter table estimate_settings add column if not exists garment_costs jsonb;
alter table estimate_settings add column if not exists kg_short numeric not null default 0.25;
alter table estimate_settings add column if not exists m_short numeric not null default 0.8;

-- Rs per piece, per garment (T-shirt, pant, short, skirt). Values from the Mars / Locosto T-shirt and Superpoly pant cost sheets;
-- short and skirt start from the pant values — edit them in Inventory & Procurement -> Estimate Rates.
update estimate_settings set garment_costs = jsonb_build_object(
  'tshirt', jsonb_build_object('stitching', 60, 'printing', 9, 'elastic', 0, 'drawcord', 0, 'collar_cuff', 20, 'accessories', 0, 'electricity', 3, 'transport', 2),
  'pant',   jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 2, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3),
  'short',  jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 2, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3),
  'skirt',  jsonb_build_object('stitching', 80, 'printing', 0, 'elastic', 6, 'drawcord', 0, 'collar_cuff', 0, 'accessories', 0, 'electricity', 3, 'transport', 3))
 where id = 1 and garment_costs is null;

-- fabrics from the vendors' swatch books: name, colours available, and either a rate per kg / m or a fixed fabric cost per piece for a garment
create table if not exists estimate_fabrics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vendor text,
  unit text not null default 'kg' check (unit in ('kg', 'm')),
  rate numeric not null default 0,
  colors text[] not null default '{}',
  piece_cost jsonb not null default '{}',          -- fixed fabric cost per piece, e.g. {"tshirt": 53, "pant": 63}
  note text,
  created_at timestamptz default now(), updated_at timestamptz default now(), updated_by text
);
alter table estimate_fabrics enable row level security;
drop policy if exists estimate_fabrics_select on estimate_fabrics;
create policy estimate_fabrics_select on estimate_fabrics for select using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));
drop policy if exists estimate_fabrics_write on estimate_fabrics;
create policy estimate_fabrics_write on estimate_fabrics for all
  using (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager')) with check (my_role() in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager'));

insert into estimate_fabrics (name, unit, piece_cost, note)
select v.name, 'kg', v.pc, 'from the cost sheet' from (values
  ('Mars', '{"tshirt": 53}'::jsonb), ('Locosto', '{"tshirt": 46}'::jsonb), ('Superpoly', '{"pant": 63}'::jsonb)) as v(name, pc)
where not exists (select 1 from estimate_fabrics);

-- estimates: the person who saves it owns it; owner or managers can edit / delete
alter table price_estimates alter column created_by set default auth.uid();
drop policy if exists price_estimates_update on price_estimates;
create policy price_estimates_update on price_estimates for update
  using (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid())
  with check (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid());
drop policy if exists price_estimates_delete on price_estimates;
create policy price_estimates_delete on price_estimates for delete
  using (my_role() in ('admin', 'sales_manager', 'gm', 'pm') or created_by = auth.uid());
alter table price_estimates add column if not exists updated_at timestamptz;

-- estimate_data now also lists the swatch-book fabrics (with colours and fixed per-piece costs)
create or replace function estimate_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_old jsonb;
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from estimate_settings s where id = 1),
    'fabrics', coalesce((
      select jsonb_agg(r order by r->>'label') from (
        select jsonb_build_object('key', 'sw-' || x.id, 'fabric_id', null, 'rate_id', null, 'sw_id', x.id,
                 'label', x.name || coalesce(' (' || nullif(x.vendor, '') || ')', ''), 'name', x.name, 'vendor', x.vendor,
                 'unit', x.unit, 'rate', x.rate, 'source', 'swatch', 'colors', to_jsonb(x.colors), 'piece_cost', x.piece_cost,
                 'stock_kg', null, 'stock_m', null) as r
          from estimate_fabrics x
        union all
        select jsonb_build_object(
          'key', 'inv-' || f.id, 'fabric_id', f.id, 'rate_id', fr.id,
          'label', f.fabric_type || coalesce(' - ' || nullif(f.color, ''), '') || coalesce(' (' || f.weight_gsm::text || ' GSM)', ''),
          'unit', case when fr.id is not null then fr.unit when coalesce(f.price_per_kg, 0) > 0 then 'kg' when coalesce(f.price_per_meter, 0) > 0 then 'm'
                       when coalesce(pr.kg_rate, 0) > 0 then 'kg' when coalesce(pr.m_rate, 0) > 0 then 'm' else 'kg' end,
          'rate', coalesce(case when fr.id is not null then fr.rate end,
                           nullif(f.price_per_kg, 0), nullif(f.price_per_meter, 0), nullif(pr.kg_rate, 0), nullif(pr.m_rate, 0), 0),
          'source', case when fr.id is not null then 'typed' when coalesce(f.price_per_kg, f.price_per_meter, 0) > 0 then 'inventory'
                         when coalesce(pr.kg_rate, pr.m_rate, 0) > 0 then 'purchase' else 'none' end,
          'stock_kg', f.stock_kg, 'stock_m', f.stock_meters) as r
          from inventory_fabric f
          left join lateral (select * from fabric_rates x where x.fabric_id = f.id order by x.updated_at desc limit 1) fr on true
          left join lateral (select round(r1.amount / nullif(r1.kg, 0), 2) as kg_rate, round(r1.amount / nullif(r1.meters, 0), 2) as m_rate
                               from fabric_receipts r1 where r1.fabric_id = f.id and coalesce(r1.amount, 0) > 0 order by r1.received_on desc nulls last, r1.created_at desc limit 1) pr on true
        union all
        select jsonb_build_object('key', 'rate-' || x.id, 'fabric_id', null, 'rate_id', x.id, 'label', x.name, 'unit', x.unit, 'rate', x.rate, 'source', 'typed', 'stock_kg', null, 'stock_m', null)
          from fabric_rates x where x.fabric_id is null) t), '[]'::jsonb));
end $$;
grant execute on function estimate_data() to authenticated;
-- v162: record fabric received without a purchase request (e.g. fabric brought by a customer for job work).
-- Shows in Reports -> Fabric Yield & Forecast statements as fabric received / purchased. Records only: it does not change stock.
-- Run after migration_110.sql. Safe to re-run.

alter table fabric_receipts add column if not exists manual boolean not null default false;

create or replace function fabric_receipt_add(p_fabric uuid, p_order uuid, p_kg numeric, p_meters numeric, p_source text, p_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_label text; v_name text;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  if p_fabric is null then raise exception 'Choose the fabric'; end if;
  if coalesce(p_kg, 0) <= 0 and coalesce(p_meters, 0) <= 0 then raise exception 'Enter the kg or metres received'; end if;
  select fabric_type || coalesce(' - ' || nullif(color, ''), '') into v_label from inventory_fabric where id = p_fabric;
  if not found then raise exception 'Fabric not found'; end if;
  select name into v_name from profiles where id = auth.uid();
  insert into fabric_receipts (fabric_id, order_id, vendor, kg, meters, received_on, received_by, fabric_label, manual)
  values (p_fabric, p_order, coalesce(nullif(trim(p_source), ''), 'Received'), greatest(coalesce(p_kg, 0), 0), greatest(coalesce(p_meters, 0), 0),
          coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date), v_name, v_label, true)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function fabric_receipt_add(uuid, uuid, numeric, numeric, text, date) to authenticated;

-- only entries added by hand can be removed this way (purchase receipts are the purchase record)
create or replace function fabric_receipt_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  delete from fabric_receipts where id = p_id and manual;
  if not found then raise exception 'Only a quantity added by hand can be removed'; end if;
end $$;
grant execute on function fabric_receipt_delete(uuid) to authenticated;
-- v163: Action tracker for leads. Every lead's follow-ups become actions with a due date, an owner and Open / Done status;
-- CRM & Sales -> Action Tracker lists them across all leads. Run after migration_111.sql. Safe to re-run.

create table if not exists lead_actions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references sales_leads(id) on delete cascade,
  action text not null,
  due_date date,
  assigned_to uuid references employees(id) on delete set null,
  status text not null default 'Open' check (status in ('Open', 'Done', 'Cancelled')),
  source_activity_id uuid references lead_activities(id) on delete set null,   -- set when it was created from a logged visit / follow-up
  outcome text,
  done_at timestamptz, done_by_name text,
  created_by_name text,
  created_at timestamptz default now()
);
create index if not exists lead_actions_lead_idx on lead_actions (lead_id, status);
create index if not exists lead_actions_due_idx on lead_actions (status, due_date);
alter table lead_actions enable row level security;

drop policy if exists lead_actions_select on lead_actions;
drop policy if exists lead_actions_insert on lead_actions;
drop policy if exists lead_actions_update on lead_actions;
drop policy if exists lead_actions_delete on lead_actions;
create policy lead_actions_select on lead_actions for select using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_insert on lead_actions for insert with check (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_update on lead_actions for update using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())))
  with check (exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_actions_delete on lead_actions for delete using (
  exists (select 1 from sales_leads l where l.id = lead_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
do $$ begin alter publication supabase_realtime add table lead_actions; exception when others then null; end $$;

-- a logged visit / call with a next follow-up date puts that follow-up on the tracker;
-- the earlier follow-ups that were created automatically for the lead are closed (this activity is the follow-up)
create or replace function lead_activity_to_action() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sp uuid; v_text text;
begin
  update lead_actions set status = 'Done', done_at = now(), done_by_name = new.logged_by,
         outcome = coalesce(outcome, 'Followed up on ' || to_char(new.activity_date, 'DD-MM-YYYY') || ' (' || new.kind || ')')
   where lead_id = new.lead_id and status = 'Open' and source_activity_id is not null and source_activity_id <> new.id and new.kind <> 'Note';
  if new.next_followup_date is not null and new.kind <> 'Note' then
    select salesperson_id into v_sp from sales_leads where id = new.lead_id;
    v_text := left(coalesce(nullif(trim(new.notes), ''), nullif(trim(new.requirements), ''), nullif(trim(new.customer_response), ''), 'Follow up'), 160);
    insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name)
    values (new.lead_id, 'Follow up: ' || v_text, new.next_followup_date, v_sp, new.id, new.logged_by);
  end if;
  return null;
end $$;
drop trigger if exists lead_activity_to_action_trg on lead_activities;
create trigger lead_activity_to_action_trg after insert on lead_activities for each row execute function lead_activity_to_action();

-- leads that already have a follow-up date get it on the tracker now (once)
insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name)
select l.id,
       'Follow up: ' || left(coalesce(nullif(trim(a.notes), ''), nullif(trim(a.requirements), ''), nullif(trim(l.notes), ''), 'Follow up'), 160),
       l.next_followup_date, l.salesperson_id, a.id, a.logged_by
  from sales_leads l
  left join lateral (select * from lead_activities x where x.lead_id = l.id order by x.activity_date desc, x.created_at desc limit 1) a on true
 where l.next_followup_date is not null and l.status not in ('Won', 'Lost')
   and not exists (select 1 from lead_actions z where z.lead_id = l.id);
-- v164: lead actions with progress updates. Actions pulled from lead notes, "In Progress" state, a log of regular updates per action,
-- completed actions move to Completed. Run after migration_112.sql. Safe to re-run.

alter table lead_actions add column if not exists progress int not null default 0;
alter table lead_actions add column if not exists kind text not null default 'manual';     -- 'followup' (from a next follow-up date), 'note' (taken from notes), 'manual'
alter table lead_actions add column if not exists source_text text;                       -- the note wording it came from (used to avoid adding it twice)
alter table lead_actions add column if not exists last_update_at timestamptz;
alter table lead_actions drop constraint if exists lead_actions_progress_check;
alter table lead_actions add constraint lead_actions_progress_check check (progress between 0 and 100);
alter table lead_actions drop constraint if exists lead_actions_status_check;
alter table lead_actions add constraint lead_actions_status_check check (status in ('Open', 'In Progress', 'Done', 'Cancelled'));
update lead_actions set kind = 'followup' where kind = 'manual' and source_activity_id is not null and action like 'Follow up:%';
update lead_actions set progress = 100 where status = 'Done' and progress < 100;

create table if not exists lead_action_updates (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references lead_actions(id) on delete cascade,
  note text not null,
  progress int check (progress between 0 and 100),
  created_by_name text,
  created_at timestamptz default now()
);
create index if not exists lead_action_updates_idx on lead_action_updates (action_id, created_at desc);
alter table lead_action_updates enable row level security;
drop policy if exists lead_action_updates_select on lead_action_updates;
drop policy if exists lead_action_updates_insert on lead_action_updates;
drop policy if exists lead_action_updates_delete on lead_action_updates;
create policy lead_action_updates_select on lead_action_updates for select using (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_action_updates_insert on lead_action_updates for insert with check (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
create policy lead_action_updates_delete on lead_action_updates for delete using (
  exists (select 1 from lead_actions a join sales_leads l on l.id = a.lead_id where a.id = action_id and (is_sales_manager() or l.salesperson_id = my_employee_id())));
do $$ begin alter publication supabase_realtime add table lead_action_updates; exception when others then null; end $$;

-- an update moves the action forward: Open -> In Progress, and keeps the latest progress %
create or replace function lead_action_update_roll_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lead_actions set
    progress = case when status = 'Done' then 100 else coalesce(new.progress, progress) end,
    status = case when status = 'Open' then 'In Progress' else status end,
    last_update_at = now()
  where id = new.action_id;
  return null;
end $$;
drop trigger if exists lead_action_update_roll_up_trg on lead_action_updates;
create trigger lead_action_update_roll_up_trg after insert on lead_action_updates for each row execute function lead_action_update_roll_up();

-- completing an action sets it to 100%
create or replace function lead_action_complete() returns trigger
language plpgsql as $$
begin
  if new.status = 'Done' then new.progress := 100; if new.done_at is null then new.done_at := now(); end if;
  elsif old.status = 'Done' and new.status <> 'Done' then new.done_at := null; new.done_by_name := null; end if;
  return new;
end $$;
drop trigger if exists lead_action_complete_trg on lead_actions;
create trigger lead_action_complete_trg before update on lead_actions for each row execute function lead_action_complete();

-- a newly logged visit / call closes only the earlier automatic *follow-up* actions (not actions taken from notes)
create or replace function lead_activity_to_action() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sp uuid; v_text text;
begin
  if new.kind <> 'Note' then
    update lead_actions set status = 'Done', done_at = now(), done_by_name = new.logged_by,
           outcome = coalesce(outcome, 'Followed up on ' || to_char(new.activity_date, 'DD-MM-YYYY') || ' (' || new.kind || ')')
     where lead_id = new.lead_id and status in ('Open', 'In Progress') and kind = 'followup' and source_activity_id is not null and source_activity_id <> new.id;
  end if;
  if new.next_followup_date is not null and new.kind <> 'Note' then
    select salesperson_id into v_sp from sales_leads where id = new.lead_id;
    v_text := left(coalesce(nullif(trim(new.notes), ''), nullif(trim(new.requirements), ''), nullif(trim(new.customer_response), ''), 'Follow up'), 160);
    insert into lead_actions (lead_id, action, due_date, assigned_to, source_activity_id, created_by_name, kind)
    values (new.lead_id, 'Follow up: ' || v_text, new.next_followup_date, v_sp, new.id, new.logged_by, 'followup');
  end if;
  return null;
end $$;
-- v165: approval process for deletes. Anyone except the Admin who deletes an entry does not delete it: a delete request goes to the
-- approvers and the entry stays until the Admin approves. When the Admin deletes, it is written to the operational log
-- ("Admin <name> deleted <entry> made by <x>"). Run after migration_113.sql. Safe to re-run.

create table if not exists operational_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid, actor_name text, actor_role text,
  action text not null,                 -- delete, delete_requested, delete_approved, delete_rejected, delete_cancelled
  table_name text, entry_id text, entry_label text, entry_made_by text,
  message text not null,
  details jsonb
);
create index if not exists operational_log_at on operational_log (at desc);
alter table operational_log enable row level security;
drop policy if exists operational_log_select on operational_log;
create policy operational_log_select on operational_log for select using (my_role() in ('admin', 'gm', 'pm', 'hr'));
do $$ begin alter publication supabase_realtime add table operational_log; exception when others then null; end $$;

create table if not exists delete_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'row' check (kind in ('row', 'rpc')),
  table_name text not null,
  entry_id text not null,
  entry_label text, entry_made_by text,
  entry_data jsonb,
  rpc_name text, rpc_param text,         -- for deletes that run a function (stock reversals etc.): the internal function to run on approval
  requested_by uuid, requested_by_name text, requested_by_role text,
  required_roles text[] not null default '{admin}',   -- who is asked; the Admin's approval is always mandatory
  approvals jsonb not null default '[]',               -- [{role, name, decision, note, at}]
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  requested_at timestamptz default now(),
  decided_by_name text, decided_at timestamptz, decision_note text
);
create index if not exists delete_requests_status on delete_requests (status, requested_at desc);
alter table delete_requests enable row level security;
drop policy if exists delete_requests_select on delete_requests;
create policy delete_requests_select on delete_requests for select
  using (requested_by = auth.uid() or my_role() = any (required_roles) or my_role() = 'admin');
do $$ begin alter publication supabase_realtime add table delete_requests; exception when others then null; end $$;

-- ---------- helpers
create or replace function tp_row_label(j jsonb, tbl text) returns text language plpgsql immutable as $$
declare k text; v text;
begin
  foreach k in array array['order_number','invoice_number','quote_number','lead_number','claim_number','number','name','company_name','customer_name','title','item_description','action','description','fabric_type','part_name','vendor','model','garment_type','reason','label','email','student_name','size','purpose'] loop
    v := nullif(trim(j->>k), '');
    if v is not null then return left(v, 120); end if;
  end loop;
  return replace(tbl, '_', ' ') || ' ' || left(coalesce(j->>'id', ''), 8);
end $$;

create or replace function tp_row_made_by(j jsonb) returns text language plpgsql stable security definer set search_path = public as $$
declare k text; v text;
begin
  foreach k in array array['created_by_name','logged_by','submitted_by','requested_by_name','added_by','entered_by','recorded_by','received_by','updated_by','created_by','requested_by','salesperson_name'] loop
    v := nullif(trim(j->>k), '');
    if v is not null then
      if v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select name into v from profiles where id = v::uuid;
        if v is not null then return v; end if;
      else return left(v, 80); end if;
    end if;
  end loop;
  return null;
end $$;

create or replace function tp_oplog(p_action text, p_table text, p_id text, p_label text, p_made_by text, p_msg text, p_details jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into operational_log (actor_id, actor_name, actor_role, action, table_name, entry_id, entry_label, entry_made_by, message, details)
  values (auth.uid(), (select name from profiles where id = auth.uid()), my_role(), p_action, p_table, p_id, p_label, p_made_by, p_msg, p_details);
end $$;

-- who is asked to approve a delete, by the role of the person deleting (the Admin is always included and always mandatory)
create or replace function tp_delete_approvers(p_role text) returns text[] language sql immutable as $$
  select case p_role when 'pm' then array['gm', 'admin', 'hr'] when 'gm' then array['admin', 'hr'] when 'hr' then array['admin', 'gm']
                     else array['admin', 'gm', 'hr'] end
$$;

create or replace function tp_delete_request_create(p_kind text, p_table text, p_id text, p_row jsonb, p_rpc text, p_param text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := my_role(); v_name text; v_label text; v_by text;
begin
  select id into v_id from delete_requests where status = 'Pending' and table_name = p_table and entry_id = p_id;
  if v_id is not null then return v_id; end if;
  select name into v_name from profiles where id = auth.uid();
  v_label := tp_row_label(coalesce(p_row, '{}'::jsonb), p_table); v_by := tp_row_made_by(coalesce(p_row, '{}'::jsonb));
  insert into delete_requests (kind, table_name, entry_id, entry_label, entry_made_by, entry_data, rpc_name, rpc_param, requested_by, requested_by_name, requested_by_role, required_roles)
  values (p_kind, p_table, p_id, v_label, v_by, p_row, p_rpc, p_param, auth.uid(), v_name, v_role, tp_delete_approvers(v_role)) returning id into v_id;
  perform tp_oplog('delete_requested', p_table, p_id, v_label, v_by,
    coalesce(v_name, 'Someone') || ' (' || coalesce(v_role, '?') || ') asked to delete ' || replace(p_table, '_', ' ') || ' "' || v_label || '"' || coalesce(' made by ' || v_by, '') || ' — waiting for approval');
  return v_id;
end $$;

-- ---------- the guard on tables (row deletes sent straight from the app)
create or replace function trg_guard_delete() returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text; v_row jsonb; v_label text; v_by text; v_name text;
begin
  -- cascades, deletes made inside other triggers, the SQL editor / service role (no signed-in user) and approved deletes pass
  if pg_trigger_depth() > 1 or auth.uid() is null or coalesce(current_setting('tp.delete_bypass', true), '') = 'on' then return old; end if;
  v_role := my_role();
  if v_role is null then return old; end if;
  v_row := to_jsonb(old);
  if v_role = 'admin' then
    v_label := tp_row_label(v_row, tg_table_name); v_by := tp_row_made_by(v_row);
    select name into v_name from profiles where id = auth.uid();
    perform tp_oplog('delete', tg_table_name, v_row->>'id', v_label, v_by,
      'Admin ' || coalesce(v_name, '') || ' deleted ' || replace(tg_table_name, '_', ' ') || ' "' || v_label || '"' || case when v_by is not null then ' — entry made by ' || v_by else '' end, v_row);
    return old;
  end if;
  perform tp_delete_request_create('row', tg_table_name, v_row->>'id', v_row, null, null);
  return null;   -- the entry stays until the Admin approves
end $$;

do $$
declare t text;
begin
  foreach t in array array['purchase_requests','order_labor','vendors','user_module_access','stage_crew','size_systems','size_chart_ref','sales_leads','sales_customers','role_invitations','price_estimates','orders','order_payments','order_deliveries','operation_output','measurement_students','measurement_records','loans','loan_payments','lead_actions','kids_dresses','kids_dress_sizes','kids_dress_images','invoices','investors','investments','inventory_spare_parts','inventory_machines','inventory_fabric','inventory_items','holidays','garment_types','garment_rates','fabric_rates','expense_claims','expenditures','estimate_fabrics','employees','employee_advances','device_sync_keys','customer_visits','customer_reminders','customer_contacts','ai_whatsapp_users'] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'id') then
      execute format('drop trigger if exists guard_delete on public.%I', t);
      execute format('create trigger guard_delete before delete on public.%I for each row execute function trg_guard_delete()', t);
    end if;
  end loop;
end $$;

-- ---------- deletes that run a function (they also reverse stock, totals…): the function itself is wrapped
-- name, parameter, return type, table the entry lives in
do $w$
declare r record; v_arg text;
begin
  for r in select * from (values
    ('delete_cutting_entry', 'p_id', 'json', 'cutting_entries'), ('delete_stitch_log', 'p_id', 'json', 'cutting_stitch_log'),
    ('delete_damage', 'p_id', 'json', 'cutting_damage'), ('delete_dispatch_lot', 'p_lot', 'json', 'dispatch_lots'),
    ('delete_user_account', 'p_user_id', 'json', 'profiles'), ('collar_cuff_delete', 'p_id', 'json', 'collar_cuff_items'),
    ('cutting_handover_remove', 'p_id', 'jsonb', 'cutting_handovers'), ('delete_assignment', 'p_id', 'json', 'order_assignments')
  ) as x(fn, prm, ret, tbl) loop
    if to_regprocedure('public.' || r.fn || '(uuid)') is not null and to_regprocedure('public.' || r.fn || '__run(uuid)') is null then
      execute format('alter function public.%I(uuid) rename to %I', r.fn, r.fn || '__run');
      execute format('revoke all on function public.%I(uuid) from public, anon, authenticated', r.fn || '__run');
      execute format($f$
        create function public.%1$I(%2$I uuid) returns %3$s language plpgsql security definer set search_path = public as $b$
        declare g text; res %3$s;
        begin
          g := tp_delete_gate('rpc', %4$L, %2$I::text, %5$L, %2$L);
          if g = 'pending' then return json_build_object('ok', true, 'pending', true, 'message', 'Delete request sent for approval')::%3$s; end if;
          res := public.%5$I(%2$I);
          if coalesce((to_jsonb(res)->>'ok'), 'true') <> 'false' and g = 'admin' then perform tp_delete_log_admin(%4$L, %2$I::text); end if;
          return res;
        end $b$$f$, r.fn, r.prm, r.ret, r.tbl, r.fn || '__run');
      execute format('grant execute on function public.%I(uuid) to authenticated', r.fn);
    end if;
  end loop;
end $w$;

-- decides for a function-based delete: 'go' (service / no user), 'admin' (go, then log), 'pending' (request created)
create or replace function tp_delete_gate(p_kind text, p_table text, p_id text, p_rpc text, p_param text) returns text
language plpgsql security definer set search_path = public as $$
declare v_role text; v_row jsonb;
begin
  if auth.uid() is null or coalesce(current_setting('tp.delete_bypass', true), '') = 'on' then return 'go'; end if;
  v_role := my_role();
  if v_role is null then return 'go'; end if;
  if v_role = 'admin' then
    begin
      execute format('select to_jsonb(t) from public.%I t where id::text = $1', p_table) into v_row using p_id;
      perform set_config('tp.delete_snapshot', jsonb_build_object('label', tp_row_label(coalesce(v_row, '{}'::jsonb), p_table), 'by', tp_row_made_by(coalesce(v_row, '{}'::jsonb)), 'data', v_row)::text, true);
    exception when others then null; end;
    return 'admin';
  end if;
  begin
    execute format('select to_jsonb(t) from public.%I t where id::text = $1', p_table) into v_row using p_id;
  exception when others then v_row := null; end;
  if v_row is null then return 'go'; end if;   -- nothing there: let the function answer
  perform tp_delete_request_create('rpc', p_table, p_id, v_row, p_rpc, p_param);
  return 'pending';
end $$;

create or replace function tp_delete_log_admin(p_table text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text; v_snap jsonb; v_label text; v_by text;
begin
  begin v_snap := nullif(current_setting('tp.delete_snapshot', true), '')::jsonb; exception when others then v_snap := null; end;
  v_label := coalesce(v_snap->>'label', left(p_id, 8)); v_by := v_snap->>'by';
  select name into v_name from profiles where id = auth.uid();
  perform tp_oplog('delete', p_table, p_id, v_label, v_by,
    'Admin ' || coalesce(v_name, '') || ' deleted ' || replace(p_table, '_', ' ') || ' "' || v_label || '"' || case when v_by is not null then ' — entry made by ' || v_by else '' end, v_snap->'data');
end $$;

-- ---------- decisions
create or replace function delete_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare r delete_requests%rowtype; v_role text := my_role(); v_name text; v_res json; v_msg text;
begin
  select * into r from delete_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already %', lower(r.status); end if;
  if v_role <> 'admin' and not (v_role = any (r.required_roles)) then raise exception 'You are not one of the approvers for this request'; end if;
  select name into v_name from profiles where id = auth.uid();

  if not p_approve then
    update delete_requests set status = 'Rejected', decided_by_name = v_name, decided_at = now(), decision_note = p_note,
           approvals = approvals || jsonb_build_array(jsonb_build_object('role', v_role, 'name', v_name, 'decision', 'Rejected', 'note', p_note, 'at', now())) where id = p_id;
    perform tp_oplog('delete_rejected', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
      coalesce(v_role, '') || ' ' || coalesce(v_name, '') || ' rejected the request by ' || coalesce(r.requested_by_name, '?') || ' to delete ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '"');
    return json_build_object('status', 'Rejected');
  end if;

  if v_role <> 'admin' then
    -- GM / HR agree, but the entry is only deleted once the Admin approves
    if exists (select 1 from jsonb_array_elements(r.approvals) a where a->>'role' = v_role and a->>'decision' = 'Approved') then raise exception 'You have already approved this; it is waiting for the Admin'; end if;
    update delete_requests set approvals = approvals || jsonb_build_array(jsonb_build_object('role', v_role, 'name', v_name, 'decision', 'Approved', 'note', p_note, 'at', now())) where id = p_id;
    perform tp_oplog('delete_endorsed', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
      coalesce(v_role, '') || ' ' || coalesce(v_name, '') || ' agreed to delete ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '" — Admin approval still needed');
    return json_build_object('status', 'Pending', 'waiting_for', 'admin');
  end if;

  -- Admin approves: do the delete
  perform set_config('tp.delete_bypass', 'on', true);
  if r.kind = 'rpc' then
    execute format('select to_json(public.%I($1::uuid))', r.rpc_name) into v_res using r.entry_id;
    if coalesce(v_res->>'ok', 'true') = 'false' then raise exception 'Could not delete: %', coalesce(v_res->>'error', 'the delete was refused'); end if;
  else
    execute format('delete from public.%I where id::text = $1', r.table_name) using r.entry_id;
  end if;
  perform set_config('tp.delete_bypass', 'off', true);
  update delete_requests set status = 'Approved', decided_by_name = v_name, decided_at = now(), decision_note = p_note,
         approvals = approvals || jsonb_build_array(jsonb_build_object('role', 'admin', 'name', v_name, 'decision', 'Approved', 'note', p_note, 'at', now())) where id = p_id;
  perform tp_oplog('delete_approved', r.table_name, r.entry_id, r.entry_label, r.entry_made_by,
    'Admin ' || coalesce(v_name, '') || ' approved and deleted ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '"' || coalesce(' — entry made by ' || r.entry_made_by, '') || ' — requested by ' || coalesce(r.requested_by_name, '?') || ' (' || coalesce(r.requested_by_role, '?') || ')', r.entry_data);
  return json_build_object('status', 'Approved');
end $$;
grant execute on function delete_request_decide(uuid, boolean, text) to authenticated;

create or replace function delete_request_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r delete_requests%rowtype;
begin
  select * into r from delete_requests where id = p_id for update;
  if not found or r.status <> 'Pending' then raise exception 'No pending request'; end if;
  if r.requested_by is distinct from auth.uid() and my_role() <> 'admin' then raise exception 'Only the person who asked (or the Admin) can withdraw it'; end if;
  update delete_requests set status = 'Cancelled', decided_at = now(), decided_by_name = (select name from profiles where id = auth.uid()) where id = p_id;
  perform tp_oplog('delete_cancelled', r.table_name, r.entry_id, r.entry_label, r.entry_made_by, 'Delete request for ' || replace(r.table_name, '_', ' ') || ' "' || coalesce(r.entry_label, '') || '" was withdrawn');
end $$;
grant execute on function delete_request_cancel(uuid) to authenticated;

-- lets the app tell the person their delete went for approval (the entry is still there)
create or replace function delete_request_recent(p_table text default null) returns json
language sql stable security definer set search_path = public as $$
  select to_json(r) from (select id, table_name, entry_label, required_roles from delete_requests
    where requested_by = auth.uid() and status = 'Pending' and requested_at > now() - interval '20 seconds' and (p_table is null or table_name = p_table)
    order by requested_at desc limit 1) r
$$;
grant execute on function delete_request_recent(text) to authenticated;

-- the manual received-fabric remove (v162) now returns json so it can report "sent for approval"
drop function if exists fabric_receipt_delete(uuid);
create or replace function fabric_receipt_delete__run(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm', 'finance') then raise exception 'Not allowed'; end if;
  delete from fabric_receipts where id = p_id and manual;
  if not found then raise exception 'Only a quantity added by hand can be removed'; end if;
  return json_build_object('ok', true);
end $$;
revoke all on function fabric_receipt_delete__run(uuid) from public, anon, authenticated;
create or replace function fabric_receipt_delete(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare g text; res json;
begin
  g := tp_delete_gate('rpc', 'fabric_receipts', p_id::text, 'fabric_receipt_delete__run', 'p_id');
  if g = 'pending' then return json_build_object('ok', true, 'pending', true, 'message', 'Delete request sent for approval'); end if;
  res := fabric_receipt_delete__run(p_id);
  if g = 'admin' then perform tp_delete_log_admin('fabric_receipts', p_id::text); end if;
  return res;
end $$;
grant execute on function fabric_receipt_delete(uuid) to authenticated;

-- the fabric merge removes the small entries as part of an approved merge: not a delete that needs its own approval
create or replace function fabric_merge_decide(p_id uuid, p_approve boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  r fabric_merge_requests%rowtype; v_keep uuid; v_kg numeric; v_m numeric; v_pk numeric; v_pm numeric;
  v_sup text; v_notes text; v_name text; c record; v_cnt int; v_low int; v_groups int;
begin
  if my_role() not in ('admin', 'hr', 'gm', 'pm') then raise exception 'Only Admin, HR, GM or PM can decide a merge'; end if;
  select * into r from fabric_merge_requests where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'This request was already %', lower(r.status); end if;
  select name into v_name from profiles where id = auth.uid();

  if not p_approve then
    update fabric_merge_requests set status = 'Rejected', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note where id = p_id;
    return json_build_object('status', 'Rejected');
  end if;

  -- stock may have moved since the request was raised: check again on today's numbers
  select count(*), count(*) filter (where exhausted_at is null and coalesce(stock_kg, 0) < 10 and coalesce(stock_meters, 0) < 10),
         count(distinct (lower(trim(fabric_type)) || '|' || lower(trim(coalesce(color, '')))))
    into v_cnt, v_low, v_groups from inventory_fabric where id = any(r.fabric_ids);
  if v_cnt < 2 or v_groups <> 1 or v_low <> v_cnt then
    raise exception 'The stock changed since this was requested (an entry was used up, removed, or is now 10 kg / 10 m or more). Reject this request and raise a new one.';
  end if;

  select id into v_keep from inventory_fabric where id = any(r.fabric_ids) order by created_at, id limit 1;
  select sum(coalesce(stock_kg, 0)), sum(coalesce(stock_meters, 0)),
         case when sum(coalesce(stock_kg, 0)) > 0 and bool_or(price_per_kg is not null) then sum(coalesce(price_per_kg, 0) * coalesce(stock_kg, 0)) / nullif(sum(case when price_per_kg is not null then coalesce(stock_kg, 0) end), 0) end,
         case when sum(coalesce(stock_meters, 0)) > 0 and bool_or(price_per_meter is not null) then sum(coalesce(price_per_meter, 0) * coalesce(stock_meters, 0)) / nullif(sum(case when price_per_meter is not null then coalesce(stock_meters, 0) end), 0) end,
         string_agg(distinct nullif(trim(supplier), ''), ' / ')
    into v_kg, v_m, v_pk, v_pm, v_sup from inventory_fabric where id = any(r.fabric_ids);
  select notes into v_notes from inventory_fabric where id = v_keep;

  -- point everything that referenced the other entries (orders' fabric usage, cutting, receipts, rates…) at the surviving one
  for c in
    select cl.relname as tbl, a.attname as col
      from pg_constraint k
      join pg_class cl on cl.oid = k.conrelid
      join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
     where k.contype = 'f' and k.confrelid = 'public.inventory_fabric'::regclass and array_length(k.conkey, 1) = 1
  loop
    execute format('update public.%I set %I = $1 where %I = any($2)', c.tbl, c.col, c.col) using v_keep, array_remove(r.fabric_ids, v_keep);
  end loop;

  perform set_config('tp.delete_bypass', 'on', true);   -- part of an approved merge, not a delete that needs its own approval
  delete from inventory_fabric where id = any(r.fabric_ids) and id <> v_keep;
  update inventory_fabric set stock_kg = v_kg, stock_meters = v_m,
         price_per_kg = coalesce(round(v_pk, 2), price_per_kg), price_per_meter = coalesce(round(v_pm, 2), price_per_meter),
         supplier = coalesce(v_sup, supplier),
         notes = trim(both E'\n ' from coalesce(v_notes, '') || E'\nMerged on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD-MM-YYYY') || ' from ' || array_length(r.fabric_ids, 1) || ' entries (' || coalesce(v_sup, '') || ')')
   where id = v_keep;
  update fabric_merge_requests set status = 'Approved', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), decision_note = p_note,
         merged_into = v_keep, merged_kg = v_kg, merged_meters = v_m where id = p_id;
  return json_build_object('status', 'Approved', 'fabric_id', v_keep, 'stock_kg', v_kg, 'stock_meters', v_m);
end $$;
grant execute on function fabric_merge_decide(uuid, boolean, text) to authenticated;
-- v167: purchase request numbers + custom dress types for the Material module
create sequence if not exists purchase_request_no_seq;
alter table purchase_requests add column if not exists request_no integer;
-- number the existing requests in the order they were made
with ordered as (
  select id, row_number() over (order by created_at, id) + coalesce((select max(request_no) from purchase_requests), 0) as rn
  from purchase_requests where request_no is null
)
update purchase_requests p set request_no = o.rn from ordered o where p.id = o.id;
select setval('purchase_request_no_seq', coalesce((select max(request_no) from purchase_requests), 0) + 1, false);
alter table purchase_requests alter column request_no set default nextval('purchase_request_no_seq');
create unique index if not exists purchase_requests_request_no_key on purchase_requests (request_no);

-- dress types added by hand in CRM & Sales → Material: [{ "key": "d-frock", "label": "Frock", "like": "skirt" }]
-- "like" = the built-in garment its picture and default fabric use are based on (tshirt, pant, short, skirt)
alter table estimate_settings add column if not exists dress_types jsonb not null default '[]'::jsonb;
-- migration_116.sql — v173: Admin-only "Force close" for orders created before the software was used
-- (already dispatched earlier, so no QC / dispatch approval / delay RCA exists). Remarks are mandatory.
-- Run after migration_115.sql. Safe to run twice.
alter table orders add column if not exists force_closed boolean not null default false;
alter table orders add column if not exists force_close_remarks text;
alter table orders add column if not exists force_closed_by text;
alter table orders add column if not exists force_closed_at timestamptz;

-- the late-order RCA gate lets a force close through (only the RPC below sets this flag)
create or replace function block_late_completion_without_rca() returns trigger
language plpgsql security definer set search_path = public as $$
declare today_ist date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if coalesce(current_setting('app.force_close', true), '') = 'on' then
    return new;
  end if;
  if new.status in ('Completed','Shipped') and old.status is distinct from new.status
     and old.status not in ('Completed','Shipped')
     and new.due_date is not null and new.due_date < today_ist
     and not exists (select 1 from order_delay_rca r where r.order_id = new.id) then
    raise exception 'This order is past its due date. Submit the delay RCA and lessons learned before completing it.';
  end if;
  return new;
end $$;

-- ADMIN ONLY (role = 'admin' exactly; HR and GM are refused): close an order without QC and dispatch
create or replace function force_close_order(p_order_id uuid, p_remarks text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; who text;
begin
  if coalesce(my_role(), '') <> 'admin' then
    return jsonb_build_object('ok', false, 'error', 'Only the Admin can force close an order.');
  end if;
  if length(trim(coalesce(p_remarks, ''))) < 5 then
    return jsonb_build_object('ok', false, 'error', 'Remarks are required: say why this order is being force closed.');
  end if;
  select * into o from orders where id = p_order_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if o.status = 'Completed' then return jsonb_build_object('ok', false, 'error', 'This order is already Completed.'); end if;
  select coalesce(name, email, 'Admin') into who from profiles where id = auth.uid();
  perform set_config('app.force_close', 'on', true);
  update orders set status = 'Completed', force_closed = true, force_close_remarks = trim(p_remarks),
         force_closed_by = who, force_closed_at = now()
   where id = p_order_id;
  perform set_config('app.force_close', 'off', true);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function force_close_order(uuid, text) from public;
grant execute on function force_close_order(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- the ship/complete gate also lets a force close through (flag is set only inside force_close_order)
create or replace function block_ship_without_quality()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.force_close', true), '') = 'on' then
    return new;
  end if;
  if new.status = 'Shipped' and old.status is distinct from 'Shipped' then
    if new.quality_status <> 'Approved' then
      raise exception 'Quality approval is required before this order can be shipped';
    end if;
    if new.dispatch_status <> 'Approved' then
      raise exception 'Dispatch approval (Production Manager, then General Manager) is required before this order can be shipped';
    end if;
  end if;
  if new.status = 'Rejected by Customer' and old.status is distinct from 'Rejected by Customer' then
    if old.status <> 'Shipped' then
      raise exception 'Only a Shipped order can be marked Rejected by Customer';
    end if;
    if auth.uid() is not null and my_role() not in ('admin','gm','pm') then
      raise exception 'Only the Admin, Production Manager or General Manager can mark an order Rejected by Customer';
    end if;
  end if;
  if new.status = 'Completed' and old.status is distinct from 'Completed' and old.status not in ('Shipped','Rejected by Customer') then
    raise exception 'The order must be Shipped before it can be marked Completed (delivered to the customer)';
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
-- migration_117.sql — v174: orders the customer never confirmed can be sent back to the lead (follow up again)
-- or closed as a Lost lead. The order is removed from Production; a copy is kept in orders_returned.
-- Run after migration_116.sql. Safe to run twice.
create table if not exists orders_returned (
  id uuid primary key default gen_random_uuid(),
  order_id uuid, order_number text, lead_id uuid references sales_leads(id) on delete set null,
  outcome text not null check (outcome in ('back','lost')),
  reason text not null, order_snapshot jsonb,
  done_by text, done_at timestamptz not null default now()
);
alter table orders_returned enable row level security;
drop policy if exists orders_returned_select on orders_returned;
create policy orders_returned_select on orders_returned for select using (
  is_admin() or my_role() in ('pm','gm') or is_sales_manager()
  or exists (select 1 from sales_leads l where l.id = lead_id and l.salesperson_id = my_employee_id()));

create or replace function return_order_to_lead(p_order uuid, p_outcome text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; l sales_leads%rowtype; who text; today date := (now() at time zone 'Asia/Kolkata')::date; newstat text; note text; t text; has_work boolean;
begin
  if p_outcome not in ('back','lost') then return jsonb_build_object('ok', false, 'error', 'Choose: send back to lead, or mark the lead Lost.'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return jsonb_build_object('ok', false, 'error', 'Write the reason (for example: customer not responding).'); end if;
  select * into o from orders where id = p_order for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Order not found.'); end if;
  if o.lead_id is null then return jsonb_build_object('ok', false, 'error', 'This order has no lead behind it, so it cannot be sent back to a lead.'); end if;
  select * into l from sales_leads where id = o.lead_id for update;
  if not (coalesce(is_admin(), false) or coalesce(my_role() in ('pm','gm'), false) or coalesce(is_sales_manager(), false) or coalesce(l.salesperson_id = my_employee_id(), false)) then
    return jsonb_build_object('ok', false, 'error', 'Not allowed.');
  end if;
  if o.status <> 'Not Started' then return jsonb_build_object('ok', false, 'error', 'Only an order that has not started production can be sent back.'); end if;
  if o.agreement_status = 'Agreed' then return jsonb_build_object('ok', false, 'error', 'The customer has already agreed to this order.'); end if;
  foreach t in array array['cutting_entries','order_progress','order_deliveries','order_assignments','dispatch_lots'] loop
    if to_regclass(t) is not null then
      execute format('select exists (select 1 from %I where order_id = $1)', t) into has_work using o.id;
      if has_work then
        return jsonb_build_object('ok', false, 'error', 'Work has already been recorded on this order (cutting, progress, assignment or delivery), so it cannot be sent back.');
      end if;
    end if;
  end loop;
  select coalesce(name, email, 'User') into who from profiles where id = auth.uid();

  insert into orders_returned (order_id, order_number, lead_id, outcome, reason, order_snapshot, done_by)
  values (o.id, o.order_number, o.lead_id, p_outcome, trim(p_reason), to_jsonb(o), who);
  delete from orders where id = o.id;

  if p_outcome = 'back' then
    newstat := case when coalesce(l.quotation_value, 0) > 0 then 'Quotation Sent' else 'Interested' end;
    update sales_leads set status = newstat, lost_reason = null, next_followup_date = today + 3, last_activity_at = now() where id = l.id;
    note := 'Order ' || o.order_number || ' sent back to the lead by ' || who || ': ' || trim(p_reason) || '. Follow up with the customer again.';
    insert into lead_actions (lead_id, action, due_date, assigned_to, status, created_by_name)
    values (l.id, 'Follow up: order ' || o.order_number || ' was sent back to the lead (' || trim(p_reason) || ')', today + 3, l.salesperson_id, 'Open', who);
  else
    update lead_actions set status = 'Cancelled', outcome = 'Lead closed as lost', done_at = now(), done_by_name = who
     where lead_id = l.id and status in ('Open', 'In Progress');
    update sales_leads set status = 'Lost', lost_reason = trim(p_reason), next_followup_date = null, last_activity_at = now() where id = l.id;
    note := 'Order ' || o.order_number || ' removed and the lead marked Lost by ' || who || ': ' || trim(p_reason) || '.';
  end if;
  insert into lead_activities (lead_id, kind, activity_date, notes, logged_by) values (l.id, 'Note', today, note, who);
  return jsonb_build_object('ok', true, 'lead', l.lead_number);
end $$;
revoke all on function return_order_to_lead(uuid, text, text) from public;
grant execute on function return_order_to_lead(uuid, text, text) to authenticated;
notify pgrst, 'reload schema';
-- migration_118.sql — v176: Digital stamp card for the retail shop (customer scans the table QR; 5 stamps = 1 free dress)
-- Run after migration_117.sql. Safe to run twice.
create table if not exists stamp_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  shop_token text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  stamps_needed int not null default 5 check (stamps_needed between 2 and 20),
  reward_text text not null default 'a FREE dress',
  miss_after_days int not null default 90 check (miss_after_days between 7 and 730),
  miss_title text not null default 'We miss you!',
  miss_body text not null default 'New arrivals are in at T&P. Visit us and collect your stamp.',
  near_meters int not null default 100,
  shop_lat numeric, shop_lng numeric
);
insert into stamp_settings (id) values (1) on conflict (id) do nothing;

create table if not exists stamp_cards (
  id bigserial primary key,
  card_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
  name text not null,
  phone text not null unique,
  stamps int not null default 0,
  rewards_ready int not null default 0,
  rewards_used int not null default 0,
  total_visits int not null default 0,
  last_visit_at timestamptz,
  push_endpoint text, push_p256dh text, push_auth text,
  miss_sent_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists stamp_visits (
  id bigserial primary key,
  card_id bigint not null references stamp_cards(id) on delete cascade,
  kind text not null check (kind in ('stamp', 'reward', 'redeem')),
  note text, by_name text,
  created_at timestamptz not null default now()
);
create index if not exists stamp_visits_card_idx on stamp_visits (card_id, created_at desc);

alter table stamp_settings enable row level security;
alter table stamp_cards enable row level security;
alter table stamp_visits enable row level security;
drop policy if exists stamp_settings_read on stamp_settings;
create policy stamp_settings_read on stamp_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists stamp_settings_write on stamp_settings;
create policy stamp_settings_write on stamp_settings for update to authenticated using (is_finance_admin()) with check (is_finance_admin());
drop policy if exists stamp_cards_read on stamp_cards;
create policy stamp_cards_read on stamp_cards for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists stamp_visits_read on stamp_visits;
create policy stamp_visits_read on stamp_visits for select to authenticated using (retail_user() or is_finance_admin());
-- customers never touch these tables directly; everything below is security-definer

create or replace function stamp_card_json(c stamp_cards) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', c.card_code, 'name', c.name, 'phone', c.phone, 'stamps', c.stamps, 'rewards_ready', c.rewards_ready,
    'rewards_used', c.rewards_used, 'total_visits', c.total_visits, 'last_visit_at', c.last_visit_at, 'push', c.push_endpoint is not null)
$$;

create or replace function stamp_public_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enabled', enabled, 'stamps_needed', stamps_needed, 'reward_text', reward_text) from stamp_settings where id = 1
$$;

create or replace function stamp_norm_phone(p text) returns text language sql immutable as $$
  select right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10)
$$;

-- first visit: create the card (or find it by phone) and give the first stamp
create or replace function stamp_join(p_token text, p_name text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; ph text := stamp_norm_phone(p_phone);
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if p_token is distinct from s.shop_token then return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter a 10-digit mobile number.'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'Please enter your name.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    insert into stamp_cards (name, phone) values (trim(p_name), ph) returning * into c;
  end if;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c));
end $$;

-- the table QR was scanned: one stamp per card per day (India time)
create or replace function stamp_scan(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; today date := (now() at time zone 'Asia/Kolkata')::date; earned boolean := false; away int;
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if p_token is distinct from s.shop_token then return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.'); end if;
  select * into c from stamp_cards where card_code = p_code for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'We could not find your card. Please register again.', 'unknown', true); end if;
  if c.last_visit_at is not null and (c.last_visit_at at time zone 'Asia/Kolkata')::date = today and exists (select 1 from stamp_visits v where v.card_id = c.id and v.kind = 'stamp' and (v.created_at at time zone 'Asia/Kolkata')::date = today) then
    return jsonb_build_object('ok', true, 'added', false, 'already', true, 'card', stamp_card_json(c));
  end if;
  away := case when c.last_visit_at is null then 0 else (now()::date - c.last_visit_at::date) end;
  update stamp_cards set stamps = stamps + 1, total_visits = total_visits + 1, last_visit_at = now() where id = c.id returning * into c;
  insert into stamp_visits (card_id, kind, note) values (c.id, 'stamp', 'Scanned the table QR');
  if c.stamps >= s.stamps_needed then
    update stamp_cards set stamps = stamps - s.stamps_needed, rewards_ready = rewards_ready + 1 where id = c.id returning * into c;
    insert into stamp_visits (card_id, kind, note) values (c.id, 'reward', 'Card complete — ' || s.reward_text);
    earned := true;
  end if;
  return jsonb_build_object('ok', true, 'added', true, 'already', false, 'reward_earned', earned, 'away_days', away, 'card', stamp_card_json(c));
end $$;

create or replace function stamp_card(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c stamp_cards%rowtype; s stamp_settings%rowtype;
begin
  select * into c from stamp_cards where card_code = p_code;
  if not found then return jsonb_build_object('ok', false, 'unknown', true); end if;
  select * into s from stamp_settings where id = 1;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c), 'info', jsonb_build_object('enabled', s.enabled, 'stamps_needed', s.stamps_needed, 'reward_text', s.reward_text),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('kind', v.kind, 'at', v.created_at) order by v.created_at desc) from (select * from stamp_visits where card_id = c.id order by created_at desc limit 12) v), '[]'::jsonb));
end $$;

create or replace function stamp_save_push(p_code text, p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update stamp_cards set push_endpoint = p_endpoint, push_p256dh = p_p256dh, push_auth = p_auth where card_code = p_code;
  return found;
end $$;

-- staff (retail users): hand over the free dress / add a stamp by hand
create or replace function stamp_redeem(p_card bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update stamp_cards set rewards_ready = rewards_ready - 1, rewards_used = rewards_used + 1 where id = p_card and rewards_ready > 0 returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'This customer has no free dress waiting.'); end if;
  insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'redeem', 'Free dress handed over', who);
  return jsonb_build_object('ok', true);
end $$;

create or replace function stamp_staff_add(p_card bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; s stamp_settings%rowtype; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into s from stamp_settings where id = 1;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update stamp_cards set stamps = stamps + 1, total_visits = total_visits + 1, last_visit_at = now() where id = p_card returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'Customer not found.'); end if;
  insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'stamp', 'Stamp added by staff', who);
  if c.stamps >= s.stamps_needed then
    update stamp_cards set stamps = stamps - s.stamps_needed, rewards_ready = rewards_ready + 1 where id = c.id;
    insert into stamp_visits (card_id, kind, note, by_name) values (c.id, 'reward', 'Card complete — ' || s.reward_text, who);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- admin / finance: print a fresh QR (old printed QR codes stop working)
create or replace function stamp_reset_token() returns text
language plpgsql security definer set search_path = public as $$
declare t text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
begin
  if not coalesce(is_finance_admin(), false) then raise exception 'Only Admin or Finance can change the QR code.'; end if;
  update stamp_settings set shop_token = t where id = 1;
  return t;
end $$;

revoke all on function stamp_join(text, text, text), stamp_scan(text, text), stamp_card(text), stamp_save_push(text, text, text, text), stamp_public_info() from public;
grant execute on function stamp_join(text, text, text), stamp_scan(text, text), stamp_card(text), stamp_save_push(text, text, text, text), stamp_public_info() to anon, authenticated;
revoke all on function stamp_redeem(bigint), stamp_staff_add(bigint), stamp_reset_token() from public;
grant execute on function stamp_redeem(bigint), stamp_staff_add(bigint), stamp_reset_token() to authenticated;
notify pgrst, 'reload schema';
-- migration_119.sql — v177: Retail referral & reward module
-- Every customer who visits gets a personal referral code. A friend who uses it gets 10% off their first purchase;
-- the customer who referred them earns Rs 100 once the friend's bill is paid. Safe to run twice. Run after migration_118.sql.
create table if not exists referral_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  friend_discount_pct numeric not null default 10 check (friend_discount_pct between 0 and 100),
  reward_amount numeric not null default 100 check (reward_amount >= 0)
);
insert into referral_settings (id) values (1) on conflict (id) do nothing;

create table if not exists referral_members (
  id bigserial primary key,
  phone text not null unique,
  name text,
  code text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists referrals (
  id bigserial primary key,
  referrer_id bigint not null references referral_members(id) on delete cascade,
  code text not null,
  friend_name text, friend_phone text not null,
  invoice_id uuid references retail_invoices(id) on delete set null,
  invoice_number text,
  discount_pct numeric not null default 0,
  reward_amount numeric not null default 0,
  status text not null default 'Pending' check (status in ('Pending', 'Earned', 'Redeemed', 'Cancelled')),
  earned_at timestamptz, redeemed_at timestamptz, redeemed_by text, redeemed_note text, redeemed_invoice text,
  created_at timestamptz not null default now()
);
create unique index if not exists referrals_one_per_friend on referrals (friend_phone) where status <> 'Cancelled';
create unique index if not exists referrals_one_per_invoice on referrals (invoice_id) where invoice_id is not null;

alter table referral_settings enable row level security;
alter table referral_members enable row level security;
alter table referrals enable row level security;
drop policy if exists referral_settings_read on referral_settings;
create policy referral_settings_read on referral_settings for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists referral_settings_write on referral_settings;
create policy referral_settings_write on referral_settings for update to authenticated using (is_finance_admin()) with check (is_finance_admin());
drop policy if exists referral_members_read on referral_members;
create policy referral_members_read on referral_members for select to authenticated using (retail_user() or is_finance_admin());
drop policy if exists referrals_read on referrals;
create policy referrals_read on referrals for select to authenticated using (retail_user() or is_finance_admin());

create or replace function referral_new_code() returns text
language plpgsql volatile set search_path = public as $$
declare alpha text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := 'TP';
    for i in 1..5 loop c := c || substr(alpha, 1 + floor(random() * length(alpha))::int, 1); end loop;
    exit when not exists (select 1 from referral_members where code = c);
  end loop;
  return c;
end $$;

-- one member (and one code) per mobile number
create or replace function referral_ensure_member(p_phone text, p_name text) returns bigint
language plpgsql security definer set search_path = public as $$
declare ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); mid bigint;
begin
  if length(ph) <> 10 then return null; end if;
  select id into mid from referral_members where phone = ph;
  if mid is null then
    insert into referral_members (phone, name, code) values (ph, nullif(btrim(coalesce(p_name, '')), ''), referral_new_code())
    on conflict (phone) do nothing returning id into mid;
    if mid is null then select id into mid from referral_members where phone = ph; end if;
  elsif nullif(btrim(coalesce(p_name, '')), '') is not null then
    update referral_members set name = btrim(p_name) where id = mid and name is null;
  end if;
  return mid;
end $$;

create or replace function trg_referral_member_from_card() returns trigger language plpgsql security definer set search_path = public as $$
begin perform referral_ensure_member(new.phone, new.name); return new; end $$;
drop trigger if exists stamp_cards_referral on stamp_cards;
create trigger stamp_cards_referral after insert on stamp_cards for each row execute function trg_referral_member_from_card();

create or replace function trg_referral_member_from_invoice() returns trigger language plpgsql security definer set search_path = public as $$
begin perform referral_ensure_member(new.customer_phone, new.customer_name); return new; end $$;
drop trigger if exists retail_invoices_referral on retail_invoices;
create trigger retail_invoices_referral after insert on retail_invoices for each row execute function trg_referral_member_from_invoice();

-- codes for everyone who has already visited
do $$ declare r record; begin
  for r in select phone, name from stamp_cards loop perform referral_ensure_member(r.phone, r.name); end loop;
  for r in select distinct on (right(regexp_replace(customer_phone, '\D', '', 'g'), 10)) customer_phone, customer_name from retail_invoices where coalesce(customer_phone, '') <> '' loop perform referral_ensure_member(r.customer_phone, r.customer_name); end loop;
end $$;

-- the till asks: is this a valid code for this friend?
create or replace function referral_check(p_code text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s referral_settings%rowtype; m referral_members%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into s from referral_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The referral offer is switched off.'); end if;
  select * into m from referral_members where code = upper(btrim(coalesce(p_code, '')));
  if not found then return jsonb_build_object('ok', false, 'error', 'This referral code does not exist.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Enter the friend''s 10-digit mobile number first.'); end if;
  if ph = m.phone then return jsonb_build_object('ok', false, 'error', 'A customer cannot use their own referral code.'); end if;
  if exists (select 1 from referrals where friend_phone = ph and status <> 'Cancelled') then return jsonb_build_object('ok', false, 'error', 'This mobile number has already used a referral code.'); end if;
  if exists (select 1 from retail_invoices where right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10) = ph and status <> 'Cancelled') then
    return jsonb_build_object('ok', false, 'error', 'A referral code is only for a new customer''s first purchase. This mobile number has bought before.');
  end if;
  return jsonb_build_object('ok', true, 'referrer', coalesce(m.name, m.phone), 'pct', s.friend_discount_pct, 'reward', s.reward_amount);
end $$;

-- after the bill is created with the discount: link it to the referrer
create or replace function referral_record(p_invoice uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s referral_settings%rowtype; m referral_members%rowtype; inv retail_invoices%rowtype; ph text; chk jsonb;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_invoice;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  select * into s from referral_settings where id = 1;
  select * into m from referral_members where code = upper(btrim(coalesce(p_code, '')));
  if not found or not s.enabled then return jsonb_build_object('ok', false, 'error', 'This referral code is not valid.'); end if;
  ph := right(regexp_replace(coalesce(inv.customer_phone, ''), '\D', '', 'g'), 10);
  if length(ph) <> 10 or ph = m.phone then return jsonb_build_object('ok', false, 'error', 'The bill needs the friend''s own mobile number.'); end if;
  if exists (select 1 from referrals where friend_phone = ph and status <> 'Cancelled') then return jsonb_build_object('ok', false, 'error', 'This mobile number has already used a referral code.'); end if;
  if exists (select 1 from retail_invoices where id <> inv.id and created_at < inv.created_at and right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10) = ph and status <> 'Cancelled') then
    return jsonb_build_object('ok', false, 'error', 'This is not the friend''s first purchase.');
  end if;
  if coalesce(inv.discount_percent, 0) + 0.01 < s.friend_discount_pct then return jsonb_build_object('ok', false, 'error', 'The referral discount was not applied on the bill.'); end if;
  insert into referrals (referrer_id, code, friend_name, friend_phone, invoice_id, invoice_number, discount_pct, reward_amount, status, earned_at)
  values (m.id, m.code, inv.customer_name, ph, inv.id, inv.number, s.friend_discount_pct, s.reward_amount, case when inv.status = 'Paid' then 'Earned' else 'Pending' end, case when inv.status = 'Paid' then now() end);
  return jsonb_build_object('ok', true, 'referrer', coalesce(m.name, m.phone));
end $$;

-- reward becomes Earned when the friend's bill is paid; a cancelled bill cancels the reward
create or replace function trg_referral_invoice_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Paid' and old.status is distinct from 'Paid' then
    update referrals set status = 'Earned', earned_at = now() where invoice_id = new.id and status = 'Pending';
  elsif new.status = 'Cancelled' and old.status is distinct from 'Cancelled' then
    update referrals set status = 'Cancelled' where invoice_id = new.id and status in ('Pending', 'Earned');
  end if;
  return new;
end $$;
drop trigger if exists retail_invoices_referral_status on retail_invoices;
create trigger retail_invoices_referral_status after update of status on retail_invoices for each row execute function trg_referral_invoice_status();

-- reward balance of a customer (by mobile)
create or replace function referral_credit(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); n int; amt numeric; s referral_settings%rowtype;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false); end if;
  select * into s from referral_settings where id = 1;
  select count(*), coalesce(sum(r.reward_amount), 0) into n, amt from referrals r join referral_members m on m.id = r.referrer_id where m.phone = ph and r.status = 'Earned';
  return jsonb_build_object('ok', true, 'count', n, 'amount', amt, 'unit', s.reward_amount);
end $$;

-- use k earned rewards as a discount on a bill (the bill already carries the matching discount)
create or replace function referral_use_credit(p_invoice uuid, p_phone text, p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv retail_invoices%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); ids bigint[]; amt numeric; who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select * into inv from retail_invoices where id = p_invoice;
  if not found then return jsonb_build_object('ok', false, 'error', 'Invoice not found.'); end if;
  select array_agg(x.id), coalesce(sum(x.reward_amount), 0) into ids, amt from (
    select r.id, r.reward_amount from referrals r join referral_members m on m.id = r.referrer_id
     where m.phone = ph and r.status = 'Earned' order by r.earned_at limit greatest(coalesce(p_count, 0), 0)) x;
  if ids is null or array_length(ids, 1) is distinct from p_count then return jsonb_build_object('ok', false, 'error', 'Not enough reward credit for this customer.'); end if;
  if coalesce(inv.discount_amount, 0) + 0.5 < amt then return jsonb_build_object('ok', false, 'error', 'The reward discount was not applied on the bill.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update referrals set status = 'Redeemed', redeemed_at = now(), redeemed_by = who, redeemed_note = 'Used as discount on the bill', redeemed_invoice = inv.number where id = any(ids);
  return jsonb_build_object('ok', true, 'amount', amt);
end $$;

-- hand the reward over in cash / by other means
create or replace function referral_mark_given(p_referral bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if not (coalesce(retail_user(), false) or coalesce(is_finance_admin(), false)) then return jsonb_build_object('ok', false, 'error', 'Not allowed.'); end if;
  select coalesce(name, email, 'Staff') into who from profiles where id = auth.uid();
  update referrals set status = 'Redeemed', redeemed_at = now(), redeemed_by = who, redeemed_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Given to the customer') where id = p_referral and status = 'Earned';
  if not found then return jsonb_build_object('ok', false, 'error', 'This reward is not waiting to be given.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- the customer's stamp-card page: code + how many friends joined
create or replace function stamp_referral(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c stamp_cards%rowtype; m referral_members%rowtype; s referral_settings%rowtype;
begin
  select * into c from stamp_cards where card_code = p_code;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into s from referral_settings where id = 1;
  select * into m from referral_members where phone = c.phone;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', s.enabled, 'code', m.code, 'pct', s.friend_discount_pct, 'reward', s.reward_amount,
    'friends', (select count(*) from referrals where referrer_id = m.id and status <> 'Cancelled'),
    'earned', (select coalesce(sum(reward_amount), 0) from referrals where referrer_id = m.id and status in ('Earned', 'Redeemed')),
    'available', (select coalesce(sum(reward_amount), 0) from referrals where referrer_id = m.id and status = 'Earned'));
end $$;

revoke all on function stamp_referral(text) from public;
grant execute on function stamp_referral(text) to anon, authenticated;
revoke all on function referral_check(text, text), referral_record(uuid, text), referral_credit(text), referral_use_credit(uuid, text, int), referral_mark_given(bigint, text) from public;
grant execute on function referral_check(text, text), referral_record(uuid, text), referral_credit(text), referral_use_credit(uuid, text, int), referral_mark_given(bigint, text) to authenticated;
notify pgrst, 'reload schema';
-- migration_120.sql — v178: stamp-card login with the registered mobile number only (for the card opened from the Home Screen).
-- Safe to run twice. Run after migration_119.sql.
create or replace function stamp_login(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter your 10-digit mobile number.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then return jsonb_build_object('ok', false, 'notfound', true, 'error', 'No card found for this mobile number. Scan the QR code at our shop to get your card.'); end if;
  return jsonb_build_object('ok', true, 'code', c.card_code);
end $$;
revoke all on function stamp_login(text) from public;
grant execute on function stamp_login(text) to anon, authenticated;
notify pgrst, 'reload schema';
-- migration_121.sql — v181: security hardening
--  1. Sign-up is by invitation only (a customer / stranger can no longer create an ERP account with the public key).
--  2. Anonymous (not signed in) users can call ONLY the public customer functions; every other function and table is closed to them.
--  3. Throttle for the customer stamp-card login / join (guessing mobile numbers).
-- Safe to run twice. Run after migration_120.sql.

-- ---------- 1. invitation-only sign-up ----------
create table if not exists app_security (
  id int primary key default 1 check (id = 1),
  invite_only boolean not null default true
);
insert into app_security (id) values (1) on conflict (id) do nothing;
alter table app_security enable row level security;
drop policy if exists app_security_read on app_security;
create policy app_security_read on app_security for select to authenticated using (is_admin());

create or replace function handle_new_user()
returns trigger as $$
declare
  matched_role text;
  must_invite boolean := false;
begin
  begin
    select intended_role into matched_role from role_invitations where lower(email) = lower(new.email) limit 1;
  exception when others then
    matched_role := null;
  end;

  -- after the very first account (the Admin), only people the Admin invited can sign up
  begin
    select invite_only and exists (select 1 from public.profiles) into must_invite from app_security where id = 1;
  exception when others then
    must_invite := false;
  end;
  if matched_role is null and coalesce(must_invite, false) then
    raise exception 'Sign-up is by invitation only. Ask the Admin to invite your email address first.';
  end if;

  insert into public.profiles (id, name, role, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', new.email), coalesce(matched_role, 'user'), new.email);

  begin
    delete from role_invitations where lower(email) = lower(new.email);
  exception when others then
    null;
  end;

  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 2. close everything to anonymous callers except the customer-facing functions ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to authenticated, service_role;
do $$ declare f record; begin
  -- customer-facing pages (public_*), the attendance punch, and the stamp card
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'
              and (p.proname like 'public\_%' or p.proname in ('sync_attendance_punch', 'stamp_join', 'stamp_scan', 'stamp_card', 'stamp_save_push', 'stamp_public_info', 'stamp_referral', 'stamp_login'))
  loop execute format('grant execute on function %s to anon', f.sig); end loop;
end $$;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- anonymous users have no direct table access at all (everything they need goes through the functions above)
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- ---------- 3. throttle the stamp-card login / join ----------
create table if not exists stamp_attempts (
  id bigserial primary key,
  ip text not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists stamp_attempts_ip on stamp_attempts (ip, kind, at desc);
alter table stamp_attempts enable row level security;   -- no policies: only the functions below can touch it

create or replace function stamp_client_ip() returns text
language plpgsql stable security definer set search_path = public as $$
declare h text;
begin
  begin
    h := coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', '');
  exception when others then h := '';
  end;
  return coalesce(nullif(btrim(split_part(h, ',', 1)), ''), 'unknown');
end $$;

-- true when this client has made too many attempts of that kind lately
create or replace function stamp_blocked(p_kind text, p_max int, p_minutes int) returns boolean
language sql stable security definer set search_path = public as $$
  select count(*) >= p_max from stamp_attempts where ip = stamp_client_ip() and kind = p_kind and at > now() - make_interval(mins => p_minutes)
$$;
create or replace function stamp_note(p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into stamp_attempts (ip, kind) values (stamp_client_ip(), p_kind);
  delete from stamp_attempts where at < now() - interval '2 days';
end $$;

create or replace function stamp_login(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c stamp_cards%rowtype; ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if stamp_blocked('login_fail', 8, 15) then return jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait 15 minutes and try again.'); end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter your 10-digit mobile number.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    perform stamp_note('login_fail');
    return jsonb_build_object('ok', false, 'notfound', true, 'error', 'No card found for this mobile number. Scan the QR code at our shop to get your card.');
  end if;
  return jsonb_build_object('ok', true, 'code', c.card_code);
end $$;

create or replace function stamp_join(p_token text, p_name text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stamp_settings%rowtype; c stamp_cards%rowtype; ph text := stamp_norm_phone(p_phone);
begin
  select * into s from stamp_settings where id = 1;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'The stamp card is not running right now.'); end if;
  if stamp_blocked('join_fail', 8, 15) then return jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait 15 minutes and try again.'); end if;
  if p_token is distinct from s.shop_token then
    perform stamp_note('join_fail');
    return jsonb_build_object('ok', false, 'error', 'This QR code is not valid. Please scan the QR code at the shop.');
  end if;
  if length(ph) <> 10 then return jsonb_build_object('ok', false, 'error', 'Please enter a 10-digit mobile number.'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'Please enter your name.'); end if;
  select * into c from stamp_cards where phone = ph;
  if not found then
    if stamp_blocked('join_new', 6, 60) then return jsonb_build_object('ok', false, 'error', 'Too many new cards from this phone. Please ask at the counter.'); end if;
    insert into stamp_cards (name, phone) values (trim(p_name), ph) returning * into c;
    perform stamp_note('join_new');
  end if;
  return jsonb_build_object('ok', true, 'card', stamp_card_json(c));
end $$;

-- the throttle helpers are internal
revoke execute on function stamp_client_ip(), stamp_blocked(text, int, int), stamp_note(text) from anon, authenticated;
grant execute on function stamp_login(text), stamp_join(text, text, text) to anon, authenticated;

-- ---------- audit helper (Admin only): run  select * from security_audit();  in the SQL editor or from User Management ----------
create or replace function security_audit() returns table (check_name text, detail text)
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(is_admin(), false) then raise exception 'Admin only.'; end if;
  return query select 'Table without row-level security'::text, c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  return query select 'Function callable without signing in'::text, p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute');
  return query select 'Sign-up by invitation only'::text, case when (select invite_only from app_security where id = 1) then 'ON' else 'OFF — anyone can create an account' end;
  return query select 'Staff accounts with the plain "user" role'::text, coalesce(p.email, p.name) from profiles p where p.role = 'user';
end $$;
revoke execute on function security_audit() from anon;
notify pgrst, 'reload schema';
-- migration_122.sql — v182: T&P Compass (yearly product plan, progress, deviation and RCA).
-- Safe to run twice. Run after migration_121.sql.

create table if not exists compass_lines (
  name text primary key,
  color text not null default 'blue',
  sort int not null default 100
);
create table if not exists compass_plans (
  id uuid primary key default gen_random_uuid(),
  year int not null default 2027,
  line text not null references compass_lines(name) on update cascade,
  title text not null,
  start_date date not null,
  end_date date not null,
  progress numeric not null default 0 check (progress between 0 and 100),
  status text not null default 'Open',            -- Open | Done | Cancelled
  owner text,
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists compass_plans_year_idx on compass_plans(year, line);
create table if not exists compass_progress_log (
  id bigint generated always as identity primary key,
  plan_id uuid not null references compass_plans(id) on delete cascade,
  progress numeric not null,
  note text,
  by_name text,
  at timestamptz not null default now()
);
create table if not exists compass_rca (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references compass_plans(id) on delete cascade,
  cause text not null,
  why text not null,
  prevention text,
  owner text,
  new_target date,
  progress_at_time numeric,
  expected_at_time numeric,
  by_name text,
  at timestamptz not null default now()
);
create table if not exists compass_settings (
  id int primary key default 1 check (id = 1),
  risk_gap numeric not null default 10,       -- behind plan by this many points = At risk
  deviate_gap numeric not null default 25     -- behind plan by this many points = Deviating
);
insert into compass_settings(id) values (1) on conflict do nothing;

alter table compass_lines enable row level security;
alter table compass_plans enable row level security;
alter table compass_progress_log enable row level security;
alter table compass_rca enable row level security;
alter table compass_settings enable row level security;

create or replace function compass_can_view() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','gm','pm','finance','hr'), false)
$$;
create or replace function compass_can_update() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','gm','pm'), false)
$$;
create or replace function compass_can_manage() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;

do $$ declare t text; begin
  foreach t in array array['compass_lines','compass_plans','compass_progress_log','compass_rca','compass_settings'] loop
    execute format('drop policy if exists %I on %I', t||'_view', t);
    execute format('create policy %I on %I for select to authenticated using (compass_can_view())', t||'_view', t);
  end loop;
end $$;
-- Admin manages lines, plans and settings; Admin, GM and PM record progress and RCA
drop policy if exists compass_lines_manage on compass_lines;
create policy compass_lines_manage on compass_lines for all to authenticated using (compass_can_manage()) with check (compass_can_manage());
drop policy if exists compass_settings_manage on compass_settings;
create policy compass_settings_manage on compass_settings for all to authenticated using (compass_can_manage()) with check (compass_can_manage());
drop policy if exists compass_plans_insert on compass_plans;
create policy compass_plans_insert on compass_plans for insert to authenticated with check (compass_can_manage());
drop policy if exists compass_plans_delete on compass_plans;
create policy compass_plans_delete on compass_plans for delete to authenticated using (compass_can_manage());
drop policy if exists compass_plans_update on compass_plans;
create policy compass_plans_update on compass_plans for update to authenticated using (compass_can_update()) with check (compass_can_update());
drop policy if exists compass_log_insert on compass_progress_log;
create policy compass_log_insert on compass_progress_log for insert to authenticated with check (compass_can_update());
drop policy if exists compass_rca_insert on compass_rca;
create policy compass_rca_insert on compass_rca for insert to authenticated with check (compass_can_update());

-- GM and PM may only change progress, status and notes; the Admin changes everything
create or replace function compass_guard_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if not compass_can_manage() then
    if new.line is distinct from old.line or new.title is distinct from old.title or new.start_date is distinct from old.start_date
       or new.end_date is distinct from old.end_date or new.year is distinct from old.year or new.owner is distinct from old.owner then
      raise exception 'Only the Admin can change the title, dates, owner or line of a plan. You can update progress, status and notes.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists compass_plans_guard on compass_plans;
create trigger compass_plans_guard before update on compass_plans for each row execute function compass_guard_update();

-- ---------- 2027 plan (only when no 2027 plan exists yet) ----------
insert into compass_lines(name, color, sort) values
  ('Women''s wear','purple',10), ('Kids wear','teal',20), ('Festive collection','green',30),
  ('Women''s sports (own brand)','purple',40), ('Kids sports (own brand)','teal',50),
  ('School uniforms','blue',60), ('VSEM uniforms','blue',70), ('Export','coral',80),
  ('Job work','amber',90), ('Own brand','pink',100), ('Night wear','gray',110)
on conflict (name) do nothing;

do $$
begin
  if exists (select 1 from compass_plans where year = 2027) then return; end if;
  insert into compass_plans(year, line, title, start_date, end_date)
  select 2027, v.line, v.title, make_date(2027, v.m, 1), (make_date(2027, v.m, 1) + interval '1 month - 1 day')::date
  from (values
    ('Women''s wear','Women''s wear introduction',1), ('Women''s wear','Continue women''s wear',2), ('Women''s wear','Summer collection',3),
    ('Kids wear','Continue kids wear',2), ('Kids wear','Summer collection',3),
    ('Festive collection','Festive collection',8), ('Festive collection','Festive collection',9), ('Festive collection','Festive collection',11),
    ('Women''s sports (own brand)','Women''s sports wear',7), ('Women''s sports (own brand)','Women''s sports wear',8), ('Women''s sports (own brand)','Women''s sports wear',9),
    ('Women''s sports (own brand)','Women''s sports wear',10), ('Women''s sports (own brand)','Women''s sports wear',11), ('Women''s sports (own brand)','Women''s sports wear',12),
    ('Kids sports (own brand)','Kids sports wear',7), ('Kids sports (own brand)','Kids sports wear',8), ('Kids sports (own brand)','Kids sports wear',9),
    ('Kids sports (own brand)','Kids sports wear',10), ('Kids sports (own brand)','Kids sports wear',11), ('Kids sports (own brand)','Kids sports wear',12),
    ('School uniforms','Uniform marketing',2), ('School uniforms','Uniform marketing and stocking',3),
    ('School uniforms','School uniforms',4), ('School uniforms','School uniforms',5), ('School uniforms','School uniforms',6),
    ('VSEM uniforms','VSEM uniform stitching, barcode generation and packing',1),
    ('Export','Export planning',7), ('Export','Export planning',8), ('Export','Try export',9), ('Export','Export planning',10), ('Export','Export orders',11), ('Export','Export orders',12),
    ('Job work','Uniform job work',7), ('Job work','Uniform job work',8), ('Job work','Uniform job work',9),
    ('Own brand','Own brand products',1), ('Own brand','Own brand products',2), ('Own brand','Own brand products',3), ('Own brand','Own brand products',4),
    ('Own brand','Own brand products',5), ('Own brand','Own brand products',6), ('Own brand','Own brand products',7), ('Own brand','Own brand products',8),
    ('Own brand','Own brand products',9), ('Own brand','Own brand products',10), ('Own brand','Own brand products',11), ('Own brand','Own brand products',12),
    ('Night wear','Women''s night wear',7), ('Night wear','Women''s night wear',8), ('Night wear','Women''s night wear',9),
    ('Night wear','Women''s night wear',10), ('Night wear','Women''s night wear',11), ('Night wear','Women''s night wear',12)
  ) as v(line, title, m);
end $$;

grant execute on function compass_can_view(), compass_can_update(), compass_can_manage() to authenticated;
notify pgrst, 'reload schema';
-- migration_123.sql — v183: reminders (attendance not marked, no work assigned, hourly output missing).
-- Safe to run twice. Run after migration_122.sql.

create table if not exists reminder_settings (
  id int primary key default 1 check (id = 1),
  attendance_on boolean not null default true,
  attendance_time time not null default '10:00',
  work_on boolean not null default true,
  work_time time not null default '10:30',
  hourly_on boolean not null default true,
  hourly_start int not null default 9 check (hourly_start between 0 and 23),
  hourly_end int not null default 18 check (hourly_end between 1 and 24),
  hourly_grace_min int not null default 10 check (hourly_grace_min between 0 and 59),
  repeat_min int not null default 60 check (repeat_min between 15 and 480),
  skip_sundays boolean not null default true,
  skip_holidays boolean not null default true,
  attendance_roles text[] not null default array['admin','hr'],
  work_roles text[] not null default array['admin','gm','pm'],
  hourly_roles text[] not null default array['admin','gm','pm','tl']
);
insert into reminder_settings(id) values (1) on conflict do nothing;
create table if not exists reminder_log (
  kind text not null,
  day date not null,
  last_sent_at timestamptz not null default now(),
  sent_count int not null default 1,
  primary key (kind, day)
);
alter table reminder_settings enable row level security;
alter table reminder_log enable row level security;
drop policy if exists reminder_settings_view on reminder_settings;
create policy reminder_settings_view on reminder_settings for select to authenticated using (coalesce(my_role() in ('admin','hr','gm','pm','tl'), false));
drop policy if exists reminder_settings_manage on reminder_settings;
create policy reminder_settings_manage on reminder_settings for all to authenticated using (coalesce(my_role() = 'admin', false)) with check (coalesce(my_role() = 'admin', false));

-- the checks themselves. Internal: the website calls reminder_status(), the scheduler calls this with the service key.
create or replace function reminder_compute(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s reminder_settings%rowtype;
  ist timestamp := p_now at time zone 'Asia/Kolkata';
  d date := (p_now at time zone 'Asia/Kolkata')::date;
  t time := (p_now at time zone 'Asia/Kolkata')::time;
  off boolean := false; off_reason text;
  total int := 0; pending int := 0; pending_names jsonb := '[]'::jsonb;
  open_orders int := 0; assigned_today int := 0; no_lead int := 0;
  hourly jsonb := '[]'::jsonb; k int; slot text; slot_label text; r record; missing text[];
begin
  select * into s from reminder_settings where id = 1;
  if not found then s.attendance_on := true; s.attendance_time := '10:00'; s.work_on := true; s.work_time := '10:30'; s.hourly_on := true; s.hourly_start := 9; s.hourly_end := 18; s.hourly_grace_min := 10; s.skip_sundays := true; s.skip_holidays := true; end if;
  if s.skip_sundays and extract(dow from d) = 0 then off := true; off_reason := 'Sunday'; end if;
  if not off and s.skip_holidays and exists (select 1 from holidays where date = d and kind = 'public') then off := true; off_reason := 'Holiday'; end if;

  -- 1. attendance: active staff with no attendance row today
  select count(*) into total from employees e where coalesce(e.status, 'Active') <> 'Inactive' and (e.join_date is null or e.join_date <= d);
  select count(*), coalesce(jsonb_agg(n order by n) filter (where rn <= 8), '[]'::jsonb) into pending, pending_names
  from (select e.name n, row_number() over (order by e.name) rn from employees e
        where coalesce(e.status, 'Active') <> 'Inactive' and (e.join_date is null or e.join_date <= d)
          and not exists (select 1 from attendance a where a.employee_id = e.id and a.date = d and a.status is not null)) x;

  -- 2. work: open orders but nothing assigned for today, or assignments with no team lead yet
  select count(*) into open_orders from orders where status in ('Cutting', 'Stitching', 'Finishing', 'Ironing');
  select count(distinct order_id) into assigned_today from order_assignments where work_date = d and tl_status <> 'Declined';
  select count(*) into no_lead from order_assignments where work_date = d and pm_status = 'Accepted' and tl_status = 'Not assigned';

  -- 3. hourly output: every finished hour slot, for every order assigned today, that has no output row
  if s.hourly_on then
    for r in select distinct o.id, o.order_number, o.customer_name from order_assignments oa join orders o on o.id = oa.order_id where oa.work_date = d and oa.tl_status <> 'Declined' loop
      missing := '{}';
      for k in s.hourly_start .. s.hourly_end - 1 loop
        if k + 1 < 24 and t >= make_time(k + 1, 0, 0) + make_interval(mins => s.hourly_grace_min) then
          slot := lpad(k::text, 2, '0') || '-' || lpad((k + 1)::text, 2, '0');
          if not exists (select 1 from order_progress p where p.order_id = r.id and p.date = d and p.hour_slot = slot) then
            slot_label := (case when k % 12 = 0 then 12 else k % 12 end)::text || '–' || (case when (k + 1) % 12 = 0 then 12 else (k + 1) % 12 end)::text || case when k + 1 <= 12 then ' AM' else ' PM' end;
            missing := missing || slot_label;
          end if;
        end if;
      end loop;
      if array_length(missing, 1) > 0 then hourly := hourly || jsonb_build_array(jsonb_build_object('order_id', r.id, 'order_number', r.order_number, 'customer', r.customer_name, 'slots', to_jsonb(missing))); end if;
    end loop;
  end if;

  return jsonb_build_object(
    'date', d, 'time', to_char(t, 'HH24:MI'), 'off', off, 'off_reason', off_reason,
    'attendance', jsonb_build_object('due', s.attendance_on and not off and t >= s.attendance_time and pending > 0, 'pending', pending, 'total', total, 'names', pending_names, 'time', to_char(s.attendance_time, 'HH24:MI')),
    'work', jsonb_build_object('due', s.work_on and not off and t >= s.work_time and open_orders > 0 and (assigned_today = 0 or no_lead > 0), 'open_orders', open_orders, 'assigned_orders', assigned_today, 'no_lead', no_lead, 'nothing_assigned', open_orders > 0 and assigned_today = 0, 'time', to_char(s.work_time, 'HH24:MI')),
    'hourly', jsonb_build_object('due', s.hourly_on and not off and jsonb_array_length(hourly) > 0, 'orders', hourly)
  );
end $$;

-- for the website: Admin, HR, GM, PM and Team Leads
create or replace function reminder_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(my_role() in ('admin', 'hr', 'gm', 'pm', 'tl'), false) is not true then return null; end if;
  return reminder_compute(now());
end $$;

revoke all on function reminder_compute(timestamptz) from public, anon, authenticated;
grant execute on function reminder_compute(timestamptz) to service_role;
grant execute on function reminder_status() to authenticated;
notify pgrst, 'reload schema';

-- ===== migration_124 (v189) =====
-- migration_124.sql — v189: favourite modules / screens per person (shown on their Dashboard).
-- Safe to run twice. Run after migration_123.sql.
create table if not exists user_favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module text not null,
  sub text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, module, sub)
);
create index if not exists user_favorites_user_idx on user_favorites (user_id, created_at);
alter table user_favorites enable row level security;
drop policy if exists user_favorites_select on user_favorites;
drop policy if exists user_favorites_insert on user_favorites;
drop policy if exists user_favorites_delete on user_favorites;
create policy user_favorites_select on user_favorites for select to authenticated using (user_id = auth.uid());
create policy user_favorites_insert on user_favorites for insert to authenticated with check (user_id = auth.uid());
create policy user_favorites_delete on user_favorites for delete to authenticated using (user_id = auth.uid());
revoke all on user_favorites from anon;
grant select, insert, delete on user_favorites to authenticated;
notify pgrst, 'reload schema';

-- ===== migration_125 (v191) =====
-- migration_125.sql — v191: goods received now take every detail from the purchase request, and fabric that was
-- "received" but added nothing to Inventory can be fixed. Run after migration_124.sql. Safe to run twice.

-- 1. what is being bought, in full, on the request itself
--    Fabric: {fabric_type, color, weight_gsm}  ·  Accessories: {inv_category, name, size}  ·  Collar & Cuffs: {kind, size, color, tipping_type, tip1, tip2}
--    Machine: {model, model_other, machine_type}  ·  Spare Parts: {machine_id, part_name}
alter table purchase_requests add column if not exists spec jsonb;

-- 2. receiving fabric: when the request carries its fabric details, the stock line is found (or created) from them and the
--    quantity received (in the request's own unit, kg or metres) is what is added. Nothing is typed again at receiving.
do $$ declare d text; begin
  select pg_get_functiondef('receive_purchase_request(uuid,numeric,text,jsonb)'::regprocedure) into d;
  if position('v_fq numeric' in d) = 0 then
    if position($q$v_fid uuid;$q$ in d) = 0 or position($q$v_amt := coalesce(r.invoice_amount, r.amount);$q$ in d) = 0 then raise exception 'receive_purchase_request has an unexpected shape'; end if;
    d := replace(d, $q$v_fid uuid;$q$, $q$v_fid uuid; v_fq numeric; v_fm boolean;$q$);
    d := replace(d, $q$v_amt := coalesce(r.invoice_amount, r.amount);$q$, $q$v_amt := coalesce(r.invoice_amount, r.amount);
  if r.category = 'Fabric' and coalesce(r.spec->>'fabric_type','') <> '' then
    v_fq := coalesce(p_received_qty, r.quantity, 0);
    v_fm := lower(btrim(coalesce(r.unit, 'kg'))) in ('m','mtr','meter','meters','metre','metres');
    select * into f from inventory_fabric
      where lower(btrim(fabric_type)) = lower(btrim(r.spec->>'fabric_type'))
        and coalesce(lower(btrim(color)),'') = coalesce(lower(btrim(r.spec->>'color')),'')
        and coalesce(weight_gsm,-1) = coalesce(nullif(r.spec->>'weight_gsm','')::numeric,-1)
      order by created_at limit 1;
    p_inv := jsonb_build_object('mode', case when found then 'existing' else 'new' end, 'id', case when found then f.id::text end,
      'fabric_type', r.spec->>'fabric_type', 'color', coalesce(r.spec->>'color',''), 'weight_gsm', coalesce(r.spec->>'weight_gsm',''),
      'kg', case when v_fm then 0 else v_fq end, 'meters', case when v_fm then v_fq else 0 end);
  end if;$q$);
    execute d;
  end if;
end $$;

-- 3. fix a fabric purchase that was marked received but added nothing to Inventory (kg and metres both 0)
create or replace function repair_fabric_receipt(p_id uuid, p_kg numeric, p_meters numeric, p_fabric uuid default null, p_type text default null, p_color text default null, p_gsm numeric default null)
returns json language plpgsql security definer set search_path = public as $$
declare r purchase_requests%rowtype; f inventory_fabric%rowtype; v_fid uuid; v_amt numeric; v_kg numeric := coalesce(p_kg,0); v_m numeric := coalesce(p_meters,0); v_name text; v_msg text; v_rc uuid;
begin
  if not is_gm_pm_or_admin() then return json_build_object('ok', false, 'error', 'Not allowed'); end if;
  select * into r from purchase_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'Request not found'); end if;
  if r.category <> 'Fabric' or r.received_at is null then return json_build_object('ok', false, 'error', 'This is not a received fabric purchase'); end if;
  if exists (select 1 from fabric_receipts x where x.request_id = r.id and coalesce(x.kg,0) + coalesce(x.meters,0) > 0) then return json_build_object('ok', false, 'error', 'This purchase already added stock to Inventory'); end if;
  if v_kg <= 0 and v_m <= 0 then return json_build_object('ok', false, 'error', 'Enter the kg or metres received'); end if;
  select name into v_name from profiles where id = auth.uid();
  v_amt := coalesce(r.invoice_amount, r.amount);
  if p_fabric is not null then
    select * into f from inventory_fabric where id = p_fabric for update;
    if not found then return json_build_object('ok', false, 'error', 'Fabric not found'); end if;
    update inventory_fabric set supplier = coalesce(nullif(r.vendor,''), supplier),
      stock_kg = coalesce(stock_kg,0) + v_kg, stock_meters = coalesce(stock_meters,0) + v_m,
      price_per_kg = case when v_kg > 0 and v_amt > 0 then round((coalesce(f.stock_kg,0) * coalesce(f.price_per_kg,0) + v_amt) / (coalesce(f.stock_kg,0) + v_kg), 2) else price_per_kg end,
      price_per_meter = case when v_m > 0 and v_amt > 0 then round((coalesce(f.stock_meters,0) * coalesce(f.price_per_meter,0) + v_amt) / (coalesce(f.stock_meters,0) + v_m), 2) else price_per_meter end
    where id = f.id;
    v_fid := f.id;
  else
    if coalesce(btrim(p_type),'') = '' then return json_build_object('ok', false, 'error', 'Enter the fabric type'); end if;
    insert into inventory_fabric (fabric_type, color, weight_gsm, stock_kg, stock_meters, supplier, price_per_kg, price_per_meter)
    values (btrim(p_type), nullif(btrim(coalesce(p_color,'')),''), p_gsm, v_kg, v_m, r.vendor,
            case when v_kg > 0 and v_amt > 0 then round(v_amt / v_kg, 2) end, case when v_m > 0 and v_amt > 0 then round(v_amt / v_m, 2) end)
    returning id into v_fid;
  end if;
  select id into v_rc from fabric_receipts where request_id = r.id order by created_at limit 1;
  if v_rc is not null then
    update fabric_receipts set fabric_id = v_fid, kg = v_kg, meters = v_m, amount = v_amt where id = v_rc;
  else
    insert into fabric_receipts (fabric_id, request_id, vendor, kg, meters, amount, received_on, received_by, fabric_label, order_id)
    values (v_fid, r.id, r.vendor, v_kg, v_m, v_amt, coalesce(r.received_at, (now() at time zone 'Asia/Kolkata')::date), coalesce(r.received_by, v_name), r.item, r.order_id);
  end if;
  v_msg := 'Fabric +' || v_kg || ' kg / ' || v_m || ' m (corrected by ' || coalesce(v_name,'') || ')';
  update purchase_requests set inventory_posted = v_msg, received_qty = coalesce(nullif(received_qty,0), v_kg + v_m) where id = r.id;
  return json_build_object('ok', true, 'posted', v_msg);
end $$;
grant execute on function repair_fabric_receipt(uuid, numeric, numeric, uuid, text, text, numeric) to authenticated;
revoke execute on function repair_fabric_receipt(uuid, numeric, numeric, uuid, text, text, numeric) from anon;

notify pgrst, 'reload schema';

-- ===== migration_126 (v196) =====
-- (sizes written / replaced) instead of being added again.
create or replace function public_import_students(p_order_number text, p_tracking_code text, p_students jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r jsonb; rec jsonb; added int := 0; updated int := 0; skipped int := 0;
  n text; c text; s text; rl text; sid uuid; k text; seen text[] := '{}'; it text; sz text; mm jsonb; nrec int;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  if jsonb_typeof(p_students) <> 'array' then raise exception 'Invalid list'; end if;
  if jsonb_array_length(p_students) > 3000 then raise exception 'Too many students in one upload (max 3000)'; end if;
  for r in select * from jsonb_array_elements(p_students) loop
    n := left(regexp_replace(btrim(coalesce(r->>'name','')), '\s+', ' ', 'g'), 120);
    c := nullif(left(regexp_replace(btrim(coalesce(r->>'class_name','')), '\s+', ' ', 'g'), 20), '');
    s := nullif(upper(left(regexp_replace(btrim(coalesce(r->>'section','')), '\s+', ' ', 'g'), 20)), '');
    rl := nullif(left(btrim(coalesce(r->>'roll_no','')), 30), '');
    if n = '' then skipped := skipped + 1; continue; end if;
    k := lower(n) || '|' || coalesce(lower(c),'') || '|' || coalesce(lower(s),'') || '|' || coalesce(rl,'');
    if k = any(seen) then skipped := skipped + 1; continue; end if;
    seen := seen || k;
    select x.id into sid from measurement_students x
      where x.order_id = o.id
        and lower(regexp_replace(btrim(x.student_name), '\s+', ' ', 'g')) = lower(n)
        and coalesce(lower(btrim(x.class_name)),'') = coalesce(lower(c),'')
        and coalesce(lower(btrim(x.section)),'') = coalesce(lower(s),'')
        and (rl is null or nullif(btrim(coalesce(x.roll_no,'')),'') is null or x.roll_no = rl)
      order by (select count(*) from measurement_records q where q.student_id = x.id) desc, x.created_at limit 1;
    nrec := 0;
    if sid is null then
      insert into measurement_students(order_id, student_name, class_name, section, roll_no, created_by)
        values (o.id, n, c, s, rl, 'Customer upload') returning id into sid;
      added := added + 1;
    else
      if rl is not null then update measurement_students set roll_no = rl where id = sid and nullif(btrim(coalesce(roll_no,'')),'') is null; end if;
      updated := updated + 1;
    end if;
    if jsonb_typeof(r->'records') = 'array' then
      for rec in select * from jsonb_array_elements(r->'records') loop
        it := btrim(coalesce(rec->>'item',''));
        sz := nullif(left(btrim(coalesce(rec->>'size','')), 20), '');
        mm := case when jsonb_typeof(rec->'m') = 'object' then rec->'m' else '{}'::jsonb end;
        exit when nrec >= 40;
        if it = '' or (sz is null and mm = '{}'::jsonb) then continue; end if;
        if not exists (select 1 from measurement_items i where i.name = it) then continue; end if;
        insert into measurement_records(student_id, item, size, m, created_by, updated_at)
          values (sid, it, sz, mm, 'Customer upload', now())
        on conflict (student_id, item) do update set size = excluded.size, m = excluded.m, updated_at = now();
        nrec := nrec + 1;
      end loop;
    end if;
  end loop;
  return json_build_object('added', added, 'updated', updated, 'skipped', skipped);
end $$;
grant execute on function public_import_students(text, text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';

-- ===== migration_127 (v198) =====
-- migration_127.sql — v198: GST on purchase requests, and the figures behind the Production Manager / General Manager KPI dashboards.
-- Run after migration_126.sql. Safe to run twice.
--
-- 1. purchase_requests gets base_amount (before GST), gst_percent (null = no GST chosen), gst_amount and vendor_gstin.
--    "amount" stays the TOTAL payable (GST included), so approvals, expenditures, payments and reports keep working unchanged.
-- 2. role_kpi_cost(): cost sheet (approved estimate, else the recorded cost sheet) versus actual cost per order, for Admin / GM / PM.
--    The cost sheets and actual costs are Finance-only tables, so the dashboards read them through this function.
-- 3. gm_kpi_finance(): monthly revenue / collections / expenses and the outstanding balance per order, for Admin / GM only.

alter table purchase_requests add column if not exists base_amount numeric;
alter table purchase_requests add column if not exists gst_percent numeric check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100));
alter table purchase_requests add column if not exists gst_amount numeric not null default 0;
alter table purchase_requests add column if not exists vendor_gstin text;

-- ============================================================ 2. cost sheet vs actual (Admin / GM / PM)
create or replace function role_kpi_cost(p_limit int default 40) returns json
language plpgsql stable security definer set search_path = public as $$
declare res json;
begin
  if coalesce(my_role(), '') not in ('admin', 'gm', 'pm') then raise exception 'Not allowed'; end if;
  select coalesce(json_agg(x order by x.created_at desc), '[]'::json) into res from (
    select o.id as order_id, o.order_number, o.customer_name, o.status, o.created_at,
           case when coalesce(f.approved_estimate, 0) > 0 then f.approved_estimate
                else coalesce(f.raw_material_cost, 0) + coalesce(f.labor_cost, 0) + coalesce(f.overhead_cost, 0) end as estimate,
           coalesce(((order_actual_cost_internal(o.id)::jsonb) -> 'totals' ->> 'total')::numeric, 0) as actual
      from order_finance f join orders o on o.id = f.order_id
     where coalesce(f.approved_estimate, 0) + coalesce(f.raw_material_cost, 0) + coalesce(f.labor_cost, 0) + coalesce(f.overhead_cost, 0) > 0
     order by o.created_at desc nulls last
     limit greatest(1, least(coalesce(p_limit, 40), 100))) x;
  return res;
end $$;
revoke execute on function role_kpi_cost(int) from public, anon;
grant execute on function role_kpi_cost(int) to authenticated;

-- ============================================================ 3. money figures for the GM (Admin / GM)
create or replace function gm_kpi_finance(p_months int default 6) returns json
language plpgsql stable security definer set search_path = public as $$
declare v_from date; v_months json; v_out json; v_total numeric;
begin
  if coalesce(my_role(), '') not in ('admin', 'gm') then raise exception 'Not allowed'; end if;
  v_from := (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) - ((greatest(coalesce(p_months, 6), 1) - 1) || ' months')::interval)::date;
  select coalesce(json_agg(json_build_object(
      'month', m.mk,
      'revenue',   coalesce((select sum(i.amount) from invoices i where coalesce(i.invoice_type, 'invoice') <> 'proforma' and to_char(i.issue_date, 'YYYY-MM') = m.mk), 0),
      'collected', coalesce((select sum(p.amount) from order_payments p where to_char(p.payment_date, 'YYYY-MM') = m.mk), 0),
      'expenses',  coalesce((select sum(e.amount) from expenditures e where to_char(e.expense_date, 'YYYY-MM') = m.mk), 0)
    ) order by m.mk), '[]'::json) into v_months
    from (select to_char(d, 'YYYY-MM') as mk
            from generate_series(v_from::timestamp, date_trunc('month', (now() at time zone 'Asia/Kolkata'))::timestamp, interval '1 month') d) m;

  with inv as (select linked_order_id as oid, sum(amount) as invoiced from invoices
                where linked_order_id is not null and coalesce(invoice_type, 'invoice') <> 'proforma' group by 1),
       pay as (select order_id as oid, sum(amount) as paid from order_payments where order_id is not null group by 1),
       bal as (select o.id, o.order_number, o.customer_name, o.status, inv.invoiced, coalesce(pay.paid, 0) as paid,
                      inv.invoiced - coalesce(pay.paid, 0) as balance
                 from inv join orders o on o.id = inv.oid left join pay on pay.oid = inv.oid
                where inv.invoiced - coalesce(pay.paid, 0) > 0.5)
  select coalesce(sum(balance), 0),
         coalesce((select json_agg(t) from (select order_number, customer_name, status, invoiced, paid, balance from bal order by balance desc limit 8) t), '[]'::json)
    into v_total, v_out from bal;

  return json_build_object('months', v_months, 'outstanding_total', v_total, 'outstanding', v_out);
end $$;
revoke execute on function gm_kpi_finance(int) from public, anon;
grant execute on function gm_kpi_finance(int) to authenticated;

notify pgrst, 'reload schema';

-- ===== migration_128 (v203) =====
-- migration_128.sql — v203: Rate cards (standard + customer-specific), production cost sheet, agreement priced from measurements.
-- Run after migration_127.sql. Safe to run twice.

create table if not exists rate_cards (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'standard' check (kind in ('standard','customer')),
  customer_id uuid references sales_customers(id) on delete set null,
  customer_name text,
  valid_from date,
  valid_to date,
  gst_percent numeric check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  notes text,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz default now()
);

create table if not exists rate_card_items (
  id uuid primary key default gen_random_uuid(),
  rate_card_id uuid not null references rate_cards(id) on delete cascade,
  category text not null,
  description text not null default '',
  unit text not null default 'set',
  rate numeric not null default 0 check (rate >= 0),
  moq int,
  extra_charges numeric not null default 0,
  extra_note text,
  bulk_tiers jsonb not null default '[]'::jsonb,   -- [{min_qty, rate}]
  class_from int,                                   -- 0 = pre-primary (LKG/UKG/Nursery), 1..12 = class number
  class_to int,
  sort_no int not null default 0,
  created_at timestamptz default now()
);
create index if not exists rate_card_items_card on rate_card_items(rate_card_id);

-- cost sheet: only admin / finance / gm / pm can see or change it (sales never reads this table)
create table if not exists rate_card_item_costs (
  item_id uuid primary key references rate_card_items(id) on delete cascade,
  fabric numeric not null default 0,
  stitching numeric not null default 0,
  printing numeric not null default 0,
  labour numeric not null default 0,
  overhead numeric not null default 0,
  note text,
  updated_at timestamptz default now()
);

alter table rate_cards enable row level security;
alter table rate_card_items enable row level security;
alter table rate_card_item_costs enable row level security;

drop policy if exists rate_cards_select on rate_cards;
drop policy if exists rate_cards_write on rate_cards;
create policy rate_cards_select on rate_cards for select using (my_role() in ('admin','hr','gm','pm','sales_manager','sales','finance'));
create policy rate_cards_write on rate_cards for all using (is_sales_manager()) with check (is_sales_manager());

drop policy if exists rate_card_items_select on rate_card_items;
drop policy if exists rate_card_items_write on rate_card_items;
create policy rate_card_items_select on rate_card_items for select using (my_role() in ('admin','hr','gm','pm','sales_manager','sales','finance'));
create policy rate_card_items_write on rate_card_items for all using (is_sales_manager()) with check (is_sales_manager());

drop policy if exists rate_card_costs_all on rate_card_item_costs;
create policy rate_card_costs_all on rate_card_item_costs for all
  using (my_role() in ('admin','finance','gm','pm')) with check (my_role() in ('admin','finance','gm','pm'));

revoke all on rate_cards, rate_card_items, rate_card_item_costs from anon;
grant select, insert, update, delete on rate_cards, rate_card_items, rate_card_item_costs to authenticated;

-- agreement: priced lines built from the measurement counts x rate card
alter table order_agreements add column if not exists rate_card_id uuid references rate_cards(id) on delete set null;
alter table order_agreements add column if not exists rate_lines jsonb not null default '[]'::jsonb;  -- [{label, qty, rate, class_from, class_to, source}]
alter table order_agreements add column if not exists show_spec boolean not null default true;

create or replace function agreement_order_value(p_order uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o orders%rowtype; a order_agreements%rowtype; total numeric := 0; it jsonb; rate numeric;
begin
  select * into o from orders where id = p_order;
  if not found then return 0; end if;
  select * into a from order_agreements where order_id = p_order order by created_at desc limit 1;
  if not found then return 0; end if;
  if jsonb_array_length(coalesce(a.rate_lines, '[]'::jsonb)) > 0 then
    select coalesce(sum(coalesce(nullif(r->>'qty','')::numeric,0) * coalesce(nullif(r->>'rate','')::numeric,0)), 0)
      into total from jsonb_array_elements(a.rate_lines) r;
    return round(total, 2);
  end if;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    select coalesce(nullif(r->>'rate','')::numeric, 0) into rate
      from jsonb_array_elements(coalesce(a.item_rates, '[]'::jsonb)) r where r->>'description' = it->>'description' limit 1;
    total := total + coalesce(nullif(it->>'quantity','')::numeric, 0) * coalesce(rate, 0);
  end loop;
  return round(total, 2);
end $$;

-- customer agreement page: priced lines (when used) + the product design (spec only, no photos)
create or replace function public_agreement(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o record; a record; sp jsonb;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  select * into a from order_agreements where order_id = o.id order by created_at desc limit 1;
  select spec into sp from order_specs where order_id = o.id;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name, 'order_date', o.order_date,
    'due_date', o.due_date, 'agreement_status', o.agreement_status, 'responded_at', o.agreement_responded_at,
    'responder', o.agreement_responder,
    'items', case when a.id is not null and jsonb_array_length(coalesce(a.rate_lines,'[]'::jsonb)) > 0 then
      (select coalesce(json_agg(json_build_object(
          'description', r->>'label', 'quantity', nullif(r->>'qty','')::numeric, 'rate', nullif(r->>'rate','')::numeric
        )), '[]'::json) from jsonb_array_elements(a.rate_lines) r)
      else
      (select coalesce(json_agg(json_build_object(
        'description', it->>'description', 'quantity', (it->>'quantity')::numeric,
        'rate', (select (r->>'rate')::numeric from jsonb_array_elements(coalesce(a.item_rates,'[]'::jsonb)) r where r->>'description' = it->>'description' limit 1)
      )), '[]'::json) from jsonb_array_elements(o.items) it) end,
    'spec', case when a.id is not null and coalesce(a.show_spec, true) then sp else null end,
    'terms', case when a.id is null then null else json_build_object(
        'gst_percent', a.gst_percent, 'advance_pct', a.advance_pct, 'before_dispatch_pct', a.before_dispatch_pct,
        'balance_pct', a.balance_pct, 'balance_days', a.balance_days, 'transportation', a.transportation,
        'unclaimed_goods_days', a.unclaimed_goods_days) end
  );
end $$;
grant execute on function public_agreement(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ===== migration_129 (v204) =====
-- migration_129.sql — v204: a saved Price Estimate creates / updates the customer's own rate card. Run after migration_128.sql. Safe to run twice.

alter table rate_cards add column if not exists from_estimate boolean not null default false;
alter table rate_card_items add column if not exists source_estimate_id uuid;

-- p_items: [{category, description, unit, rate, class_from, class_to}]. Everyone who can save an estimate can call it
-- (sales cannot write rate_cards directly). Prices from this estimate replace the earlier prices of the same estimate and of the
-- same product; anything else on the card (including hand edits to other items) is left alone.
create or replace function save_estimate_rate_card(p_estimate uuid, p_customer text, p_items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; it jsonb; k int := 0; cname text := nullif(trim(coalesce(p_customer, '')), '');
begin
  if my_role() not in ('admin', 'finance', 'gm', 'pm', 'sales', 'sales_manager') then raise exception 'Not allowed'; end if;
  if cname is null then return null; end if;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then return null; end if;
  select id into cid from rate_cards where kind = 'customer' and from_estimate and lower(customer_name) = lower(cname) order by created_at limit 1;
  if cid is null then
    insert into rate_cards (name, kind, customer_name, valid_from, notes, from_estimate, created_by)
    values ('Estimate — ' || cname, 'customer', cname, current_date, 'Made from the saved Price Estimate. Edit any price here.', true,
            (select name from profiles where id = auth.uid()))
    returning id into cid;
  end if;
  delete from rate_card_items where rate_card_id = cid and source_estimate_id = p_estimate;
  delete from rate_card_items i where i.rate_card_id = cid and exists (
    select 1 from jsonb_array_elements(p_items) n
    where lower(trim(n->>'category')) = lower(trim(i.category)) and lower(trim(coalesce(n->>'description',''))) = lower(trim(i.description)));
  select coalesce(max(sort_no), 0) into k from rate_card_items where rate_card_id = cid;
  for it in select * from jsonb_array_elements(p_items) loop
    k := k + 1;
    insert into rate_card_items (rate_card_id, category, description, unit, rate, class_from, class_to, sort_no, source_estimate_id)
    values (cid, left(trim(it->>'category'), 120), left(trim(coalesce(it->>'description','')), 160), coalesce(nullif(it->>'unit',''), 'piece'),
            greatest(coalesce(nullif(it->>'rate','')::numeric, 0), 0), nullif(it->>'class_from','')::int, nullif(it->>'class_to','')::int, k, p_estimate);
  end loop;
  return cid;
end $$;
revoke execute on function save_estimate_rate_card(uuid, text, jsonb) from public, anon;
grant execute on function save_estimate_rate_card(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ===== migration_130 (v205) =====
-- migration_130.sql — v205: rate card products keep the list price and the discount % (rate = the final price). Run after migration_129.sql. Safe to run twice.
alter table rate_card_items add column if not exists list_rate numeric check (list_rate is null or list_rate >= 0);
alter table rate_card_items add column if not exists discount_pct numeric check (discount_pct is null or (discount_pct >= 0 and discount_pct <= 100));
notify pgrst, 'reload schema';

-- ===== migration_131 (v206) =====
-- migration_131.sql — v206: rate card products can carry a size range (e.g. 22,23,24,25) and the garment they are for. Run after migration_130.sql. Safe to run twice.
alter table rate_card_items add column if not exists sizes text;      -- normalised list, e.g. '22,23,24,25' (blank = all sizes)
alter table rate_card_items add column if not exists garment text;    -- tshirt | shirt | pant | short | skirt | '' (used to count sizes from the measurements)
notify pgrst, 'reload schema';

-- ===== migration_132 (v207) =====
-- migration_132.sql — v207: the customer's measurement sheet has a Remarks column (kept in measurement_students.notes). Run after migration_131.sql. Safe to run twice.

create or replace function public_import_students(p_order_number text, p_tracking_code text, p_students jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; r jsonb; rec jsonb; added int := 0; updated int := 0; skipped int := 0;
  n text; c text; s text; rl text; sid uuid; k text; seen text[] := '{}'; rm text; it text; sz text; mm jsonb; nrec int;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  if jsonb_typeof(p_students) <> 'array' then raise exception 'Invalid list'; end if;
  if jsonb_array_length(p_students) > 3000 then raise exception 'Too many students in one upload (max 3000)'; end if;
  for r in select * from jsonb_array_elements(p_students) loop
    n := left(regexp_replace(btrim(coalesce(r->>'name','')), '\s+', ' ', 'g'), 120);
    c := nullif(left(regexp_replace(btrim(coalesce(r->>'class_name','')), '\s+', ' ', 'g'), 20), '');
    s := nullif(upper(left(regexp_replace(btrim(coalesce(r->>'section','')), '\s+', ' ', 'g'), 20)), '');
    rl := nullif(left(btrim(coalesce(r->>'roll_no','')), 30), '');
    rm := nullif(left(regexp_replace(btrim(coalesce(r->>'remarks','')), '\s+', ' ', 'g'), 500), '');
    if n = '' then skipped := skipped + 1; continue; end if;
    k := lower(n) || '|' || coalesce(lower(c),'') || '|' || coalesce(lower(s),'') || '|' || coalesce(rl,'');
    if k = any(seen) then skipped := skipped + 1; continue; end if;
    seen := seen || k;
    select x.id into sid from measurement_students x
      where x.order_id = o.id
        and lower(regexp_replace(btrim(x.student_name), '\s+', ' ', 'g')) = lower(n)
        and coalesce(lower(btrim(x.class_name)),'') = coalesce(lower(c),'')
        and coalesce(lower(btrim(x.section)),'') = coalesce(lower(s),'')
        and (rl is null or nullif(btrim(coalesce(x.roll_no,'')),'') is null or x.roll_no = rl)
      order by (select count(*) from measurement_records q where q.student_id = x.id) desc, x.created_at limit 1;
    nrec := 0;
    if sid is null then
      insert into measurement_students(order_id, student_name, class_name, section, roll_no, notes, created_by)
        values (o.id, n, c, s, rl, rm, 'Customer upload') returning id into sid;
      added := added + 1;
    else
      if rl is not null then update measurement_students set roll_no = rl where id = sid and nullif(btrim(coalesce(roll_no,'')),'') is null; end if;
      if rm is not null then update measurement_students set notes = rm where id = sid; end if;
      updated := updated + 1;
    end if;
    if jsonb_typeof(r->'records') = 'array' then
      for rec in select * from jsonb_array_elements(r->'records') loop
        it := btrim(coalesce(rec->>'item',''));
        sz := nullif(left(btrim(coalesce(rec->>'size','')), 20), '');
        mm := case when jsonb_typeof(rec->'m') = 'object' then rec->'m' else '{}'::jsonb end;
        exit when nrec >= 40;
        if it = '' or (sz is null and mm = '{}'::jsonb) then continue; end if;
        if not exists (select 1 from measurement_items i where i.name = it) then continue; end if;
        insert into measurement_records(student_id, item, size, m, created_by, updated_at)
          values (sid, it, sz, mm, 'Customer upload', now())
        on conflict (student_id, item) do update set size = excluded.size, m = excluded.m, updated_at = now();
        nrec := nrec + 1;
      end loop;
    end if;
  end loop;
  return json_build_object('added', added, 'updated', updated, 'skipped', skipped);
end $$;
grant execute on function public_import_students(text, text, jsonb) to anon, authenticated;

create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no, 'remarks', s.notes,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
grant execute on function public_order_measurements(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ===== migration_133 (v208) =====
-- migration_133.sql — v208: standard measurement chart (garment + size -> measurements) and the garments chosen per order.
-- Run after migration_132.sql. Safe to run twice.

-- 1) the chart: e.g. T-Shirt, size 24 -> {"Length":"17","Shoulder":"13","Chest":"27"}
create table if not exists measurement_size_chart (
  garment text not null references measurement_items(name) on update cascade on delete cascade,
  size text not null,
  m jsonb not null default '{}'::jsonb,
  sort_no int not null default 100,
  updated_by text,
  updated_at timestamptz default now(),
  primary key (garment, size)
);

-- 2) which garments an order uses (no rows = all garments, as before)
create table if not exists measurement_order_items (
  order_id uuid not null references orders(id) on delete cascade,
  item text not null references measurement_items(name) on update cascade on delete cascade,
  primary key (order_id, item)
);

alter table measurement_size_chart enable row level security;
alter table measurement_order_items enable row level security;
do $$ declare t text; begin
  foreach t in array array['measurement_size_chart','measurement_order_items'] loop
    execute format('drop policy if exists "%1$s_select" on %1$s', t);
    execute format('drop policy if exists "%1$s_insert" on %1$s', t);
    execute format('drop policy if exists "%1$s_update" on %1$s', t);
    execute format('drop policy if exists "%1$s_delete" on %1$s', t);
    execute format('create policy "%1$s_select" on %1$s for select using (can_measure())', t);
    execute format('create policy "%1$s_insert" on %1$s for insert with check (can_measure())', t);
    execute format('create policy "%1$s_update" on %1$s for update using (can_measure())', t);
    execute format('create policy "%1$s_delete" on %1$s for delete using (can_measure())', t);
  end loop;
end $$;
revoke all on measurement_size_chart from anon;
revoke all on measurement_order_items from anon;

-- 3) the customer sheet: still returns every garment (so older sheets keep importing) plus which ones this order uses
create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'selected', (select coalesce(json_agg(x.item order by x.item), '[]'::json) from measurement_order_items x where x.order_id = o.id),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no, 'remarks', s.notes,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
grant execute on function public_order_measurements(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ===== migration_134 (v213) =====
-- migration_134.sql — v213: who an order's measurements are for (school / organization / cricket team) + cricket garments.
-- Run after migration_133.sql. Safe to run twice.

-- 1) the type of customer an order's measurement list is for (no row = school, as before)
create table if not exists measurement_order_kind (
  order_id uuid primary key references orders(id) on delete cascade,
  kind text not null default 'school' check (kind in ('school', 'organization', 'cricket')),
  updated_by text,
  updated_at timestamptz default now()
);
alter table measurement_order_kind enable row level security;
drop policy if exists "measurement_order_kind_select" on measurement_order_kind;
drop policy if exists "measurement_order_kind_insert" on measurement_order_kind;
drop policy if exists "measurement_order_kind_update" on measurement_order_kind;
drop policy if exists "measurement_order_kind_delete" on measurement_order_kind;
create policy "measurement_order_kind_select" on measurement_order_kind for select using (can_measure());
create policy "measurement_order_kind_insert" on measurement_order_kind for insert with check (can_measure());
create policy "measurement_order_kind_update" on measurement_order_kind for update using (can_measure());
create policy "measurement_order_kind_delete" on measurement_order_kind for delete using (can_measure());
revoke all on measurement_order_kind from anon;

-- 2) garments for cricket teams (the team sheet has Jersey Size and Lower Size)
insert into measurement_items (name, fields, sort_no) values
  ('Jersey', array['Length','Chest','Shoulder','Sleeve'], 70),
  ('Lower',  array['Waist','Length'], 80)
on conflict (name) do nothing;

-- 3) customer link: also tell the page what kind of list this is (labels and template columns follow it)
create or replace function public_order_measurements(p_order_number text, p_tracking_code text)
returns json language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where order_number = p_order_number and tracking_code = p_tracking_code;
  if not found then return null; end if;
  return json_build_object(
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'kind', coalesce((select k.kind from measurement_order_kind k where k.order_id = o.id), 'school'),
    'items', (select coalesce(json_agg(json_build_object('name', i.name, 'fields', i.fields) order by i.sort_no, i.name), '[]'::json) from measurement_items i),
    'selected', (select coalesce(json_agg(x.item order by x.item), '[]'::json) from measurement_order_items x where x.order_id = o.id),
    'students', (select coalesce(json_agg(json_build_object(
        'name', s.student_name, 'class_name', s.class_name, 'section', s.section, 'roll_no', s.roll_no, 'remarks', s.notes,
        'records', (select coalesce(json_object_agg(r.item, json_build_object('size', r.size, 'm', r.m)), '{}'::json) from measurement_records r where r.student_id = s.id))
        order by s.class_name, s.section, s.student_name), '[]'::json)
      from measurement_students s where s.order_id = o.id));
end $$;
revoke execute on function public_order_measurements(text, text) from public;
grant execute on function public_order_measurements(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ===== migration_135 (v214) =====
-- migration_135.sql — v214: Communication module (chat, calling, meetings) + online status.
-- Run after migration_134.sql. Safe to run twice. Nothing here is readable by anon.

-- ---------------------------------------------------------------- tables
create table if not exists chat_rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct', 'group')),
  name text,
  direct_key text unique,                 -- 'idA:idB' (sorted) so two people never get two direct chats
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now(),
  last_message_at timestamptz default now()
);
create table if not exists chat_members (
  room_id uuid not null references chat_rooms(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  is_admin boolean not null default false,
  joined_at timestamptz default now(),
  last_read_at timestamptz default now(),
  primary key (room_id, user_id)
);
create index if not exists chat_members_user_idx on chat_members(user_id);
create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references chat_rooms(id) on delete cascade,
  sender_id uuid references profiles(id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  kind text not null default 'text' check (kind in ('text', 'system', 'call')),
  created_at timestamptz default now()
);
create index if not exists chat_messages_room_idx on chat_messages(room_id, created_at desc);
create table if not exists chat_calls (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references chat_rooms(id) on delete cascade,
  started_by uuid references profiles(id) on delete set null,
  media text not null default 'audio' check (media in ('audio', 'video')),
  started_at timestamptz default now(),
  ended_at timestamptz
);
create index if not exists chat_calls_room_idx on chat_calls(room_id, started_at desc);
create table if not exists chat_call_invites (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references chat_calls(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  invited_by uuid references profiles(id) on delete set null,
  status text not null default 'ringing' check (status in ('ringing', 'joined', 'declined', 'missed')),
  created_at timestamptz default now()
);
create index if not exists chat_call_invites_user_idx on chat_call_invites(user_id, created_at desc);
create table if not exists chat_meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  notes text,
  starts_at timestamptz not null,
  duration_min int not null default 30 check (duration_min between 5 and 480),
  media text not null default 'video' check (media in ('audio', 'video')),
  everyone boolean not null default false,
  cancelled boolean not null default false,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
create table if not exists chat_meeting_attendees (
  meeting_id uuid not null references chat_meetings(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  primary key (meeting_id, user_id)
);

-- ---------------------------------------------------------------- helper
create or replace function is_chat_member(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_members where room_id = p_room and user_id = auth.uid());
$$;
create or replace function is_chat_room_admin(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_members where room_id = p_room and user_id = auth.uid() and is_admin)
      or exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;
create or replace function can_see_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_meetings m where m.id = p_meeting and not m.cancelled
           and (m.everyone or m.created_by = auth.uid()
                or exists (select 1 from chat_meeting_attendees a where a.meeting_id = m.id and a.user_id = auth.uid())))
      or exists (select 1 from chat_meetings m where m.id = p_meeting and m.created_by = auth.uid());
$$;

-- ---------------------------------------------------------------- RLS
alter table chat_rooms enable row level security;
alter table chat_members enable row level security;
alter table chat_messages enable row level security;
alter table chat_calls enable row level security;
alter table chat_call_invites enable row level security;
alter table chat_meetings enable row level security;
alter table chat_meeting_attendees enable row level security;

drop policy if exists chat_rooms_select on chat_rooms;
create policy chat_rooms_select on chat_rooms for select using (is_chat_member(id));
-- (rooms are created/renamed only through the functions below)

drop policy if exists chat_members_select on chat_members;
create policy chat_members_select on chat_members for select using (is_chat_member(room_id));

drop policy if exists chat_messages_select on chat_messages;
drop policy if exists chat_messages_insert on chat_messages;
create policy chat_messages_select on chat_messages for select using (is_chat_member(room_id));
create policy chat_messages_insert on chat_messages for insert with check (sender_id = auth.uid() and is_chat_member(room_id));

drop policy if exists chat_calls_select on chat_calls;
drop policy if exists chat_calls_update on chat_calls;
create policy chat_calls_select on chat_calls for select using (
  started_by = auth.uid() or (room_id is not null and is_chat_member(room_id))
  or exists (select 1 from chat_call_invites i where i.call_id = chat_calls.id and i.user_id = auth.uid()));
create policy chat_calls_update on chat_calls for update using (
  started_by = auth.uid() or (room_id is not null and is_chat_member(room_id)));

drop policy if exists chat_call_invites_select on chat_call_invites;
drop policy if exists chat_call_invites_update on chat_call_invites;
create policy chat_call_invites_select on chat_call_invites for select using (user_id = auth.uid() or invited_by = auth.uid());
create policy chat_call_invites_update on chat_call_invites for update using (user_id = auth.uid());

drop policy if exists chat_meetings_select on chat_meetings;
create policy chat_meetings_select on chat_meetings for select using (can_see_meeting(id));
drop policy if exists chat_meeting_attendees_select on chat_meeting_attendees;
create policy chat_meeting_attendees_select on chat_meeting_attendees for select using (user_id = auth.uid() or can_see_meeting(meeting_id));

revoke all on chat_rooms, chat_members, chat_messages, chat_calls, chat_call_invites, chat_meetings, chat_meeting_attendees from anon;
revoke insert, update, delete on chat_rooms, chat_members, chat_meetings, chat_meeting_attendees from authenticated;
revoke insert on chat_call_invites from authenticated;
revoke insert on chat_calls from authenticated;
revoke delete on chat_messages, chat_calls, chat_call_invites from authenticated;
revoke update on chat_messages from authenticated;
revoke update on chat_calls from authenticated;
-- exactly what the app needs, nothing more
grant select on chat_rooms, chat_members, chat_messages, chat_calls, chat_call_invites, chat_meetings, chat_meeting_attendees to authenticated;
grant insert on chat_messages to authenticated;
grant update (status) on chat_call_invites to authenticated;

-- keep the room list sorted by the latest message
create or replace function chat_touch_room() returns trigger language plpgsql security definer set search_path = public as $$
begin update chat_rooms set last_message_at = new.created_at where id = new.room_id; return new; end $$;
drop trigger if exists chat_touch_room_t on chat_messages;
create trigger chat_touch_room_t after insert on chat_messages for each row execute function chat_touch_room();

-- ---------------------------------------------------------------- functions (all need a signed-in user)
create or replace function chat_create_room(p_kind text, p_name text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); ids uuid[]; rid uuid; k text;
begin
  if me is null then raise exception 'sign in first'; end if;
  select array_agg(distinct x) into ids from unnest(coalesce(p_members, '{}') || me) x
    where exists (select 1 from profiles where id = x);
  if p_kind = 'direct' then
    if coalesce(array_length(ids, 1), 0) <> 2 then raise exception 'a direct chat is between two people'; end if;
    select string_agg(x::text, ':' order by x::text) into k from unnest(ids) x;
    select id into rid from chat_rooms where direct_key = k;
    if rid is not null then return rid; end if;
    insert into chat_rooms (kind, direct_key, created_by) values ('direct', k, me) returning id into rid;
  elsif p_kind = 'group' then
    if coalesce(array_length(ids, 1), 0) < 2 then raise exception 'pick at least one other person'; end if;
    insert into chat_rooms (kind, name, created_by) values ('group', nullif(trim(p_name), ''), me) returning id into rid;
  else raise exception 'bad kind'; end if;
  insert into chat_members (room_id, user_id, is_admin) select rid, x, (x = me and p_kind = 'group') from unnest(ids) x;
  return rid;
end $$;

create or replace function chat_add_members(p_room uuid, p_members uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from chat_rooms where id = p_room and kind = 'group') then raise exception 'not a group'; end if;
  if not is_chat_room_admin(p_room) then raise exception 'only a group admin can add people'; end if;
  insert into chat_members (room_id, user_id) select p_room, x from unnest(p_members) x
    where exists (select 1 from profiles where id = x) on conflict do nothing;
end $$;

create or replace function chat_remove_member(p_room uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user <> auth.uid() and not is_chat_room_admin(p_room) then raise exception 'only a group admin can remove people'; end if;
  delete from chat_members where room_id = p_room and user_id = p_user
    and exists (select 1 from chat_rooms where id = p_room and kind = 'group');
end $$;

create or replace function chat_rename_room(p_room uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_chat_room_admin(p_room) then raise exception 'only a group admin can rename'; end if;
  update chat_rooms set name = nullif(trim(p_name), '') where id = p_room and kind = 'group';
end $$;

create or replace function chat_mark_read(p_room uuid) returns void
language sql security definer set search_path = public as $$
  update chat_members set last_read_at = now() where room_id = p_room and user_id = auth.uid();
$$;

create or replace function chat_unread() returns table(room_id uuid, n bigint)
language sql stable security definer set search_path = public as $$
  select m.room_id, count(x.id) from chat_members m
  join chat_messages x on x.room_id = m.room_id and x.created_at > m.last_read_at and x.sender_id is distinct from auth.uid() and x.kind = 'text'
  where m.user_id = auth.uid() group by m.room_id;
$$;

-- start a call in a room; everyone else in the room is rung
create or replace function chat_start_call(p_room uuid, p_media text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid;
begin
  if not is_chat_member(p_room) then raise exception 'not in this chat'; end if;
  select id into cid from chat_calls where room_id = p_room and ended_at is null and started_at > now() - interval '12 hours' order by started_at desc limit 1;
  if cid is not null then return cid; end if;   -- a call is already running here: join it instead
  insert into chat_calls (room_id, started_by, media) values (p_room, me, case when p_media = 'video' then 'video' else 'audio' end) returning id into cid;
  insert into chat_call_invites (call_id, user_id, invited_by)
    select cid, user_id, me from chat_members where room_id = p_room and user_id <> me;
  return cid;
end $$;

-- add more people (in the chat or not) to a running call
create or replace function chat_invite_to_call(p_call uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c chat_calls%rowtype;
begin
  select * into c from chat_calls where id = p_call and ended_at is null;
  if not found then raise exception 'this call has ended'; end if;
  if not (c.started_by = me or (c.room_id is not null and is_chat_member(c.room_id))
          or exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = me and i.status = 'joined')) then
    raise exception 'not allowed'; end if;
  insert into chat_call_invites (call_id, user_id, invited_by)
    select p_call, x, me from unnest(p_users) x
    where x <> me and exists (select 1 from profiles where id = x)
      and not exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = x and i.status in ('ringing', 'joined'));
end $$;

create or replace function chat_end_call(p_call uuid) returns void
language sql security definer set search_path = public as $$
  update chat_calls set ended_at = now()
  where id = p_call and ended_at is null and (started_by = auth.uid() or (room_id is not null and is_chat_member(room_id))
        or exists (select 1 from chat_call_invites i where i.call_id = p_call and i.user_id = auth.uid()));
$$;

create or replace function chat_schedule_meeting(p_title text, p_notes text, p_starts timestamptz, p_duration int, p_media text, p_everyone boolean, p_attendees uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mid uuid;
begin
  if me is null then raise exception 'sign in first'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'give the meeting a title'; end if;
  insert into chat_meetings (title, notes, starts_at, duration_min, media, everyone, created_by)
    values (trim(p_title), nullif(trim(p_notes), ''), p_starts, greatest(5, least(coalesce(p_duration, 30), 480)), case when p_media = 'audio' then 'audio' else 'video' end, coalesce(p_everyone, false), me)
    returning id into mid;
  insert into chat_meeting_attendees (meeting_id, user_id)
    select mid, x from unnest(coalesce(p_attendees, '{}') || me) x where exists (select 1 from profiles where id = x) on conflict do nothing;
  return mid;
end $$;

create or replace function chat_cancel_meeting(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update chat_meetings set cancelled = true
   where id = p_meeting and (created_by = auth.uid() or exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
end $$;

revoke execute on function is_chat_member(uuid), is_chat_room_admin(uuid), can_see_meeting(uuid),
  chat_create_room(text, text, uuid[]), chat_add_members(uuid, uuid[]), chat_remove_member(uuid, uuid), chat_rename_room(uuid, text),
  chat_mark_read(uuid), chat_unread(), chat_start_call(uuid, text), chat_invite_to_call(uuid, uuid[]), chat_end_call(uuid),
  chat_schedule_meeting(text, text, timestamptz, int, text, boolean, uuid[]), chat_cancel_meeting(uuid) from public, anon;
grant execute on function is_chat_member(uuid), is_chat_room_admin(uuid), can_see_meeting(uuid),
  chat_create_room(text, text, uuid[]), chat_add_members(uuid, uuid[]), chat_remove_member(uuid, uuid), chat_rename_room(uuid, text),
  chat_mark_read(uuid), chat_unread(), chat_start_call(uuid, text), chat_invite_to_call(uuid, uuid[]), chat_end_call(uuid),
  chat_schedule_meeting(text, text, timestamptz, int, text, boolean, uuid[]), chat_cancel_meeting(uuid) to authenticated;

-- ---------------------------------------------------------------- realtime
do $$
declare t text;
begin
  foreach t in array array['chat_messages', 'chat_members', 'chat_call_invites', 'chat_calls', 'chat_meetings'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- Online status and call signalling use PRIVATE realtime channels named 'tp-…'; only signed-in users may use them
-- (an anonymous visitor with the public key cannot see who is online or listen to a call).
-- NOTE: there is no dashboard switch to turn on; these two policies + `private: true` in the app are what enforce it.
-- (RLS on realtime.messages is already enabled by Supabase, so we only create the policies.)
drop policy if exists tp_comm_realtime_read on realtime.messages;
drop policy if exists tp_comm_realtime_write on realtime.messages;
create policy tp_comm_realtime_read on realtime.messages for select to authenticated using (realtime.topic() like 'tp-%');
create policy tp_comm_realtime_write on realtime.messages for insert to authenticated with check (realtime.topic() like 'tp-%');

notify pgrst, 'reload schema';

-- ===== migration_136 (v215) =====
-- migration_136.sql — v215: Transport module (live auto/vehicle tracking). Run after migration_135.sql. Safe to run twice.

create table if not exists transport_vehicles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),   -- e.g. "Auto 1"
  reg_no text,
  route_name text,                                                  -- e.g. "Chinthavaram → Factory"
  color text not null default '#2f3f87',
  driver_id uuid references profiles(id) on delete set null,       -- the person whose phone reports the location
  active boolean not null default true,
  created_at timestamptz default now()
);
create table if not exists transport_positions (                    -- latest position of each vehicle
  vehicle_id uuid primary key references transport_vehicles(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  speed_kmh real, heading real, accuracy_m real,
  sharing boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists transport_trail (                         -- breadcrumb history
  id bigint generated always as identity primary key,
  vehicle_id uuid not null references transport_vehicles(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  speed_kmh real, at timestamptz not null default now()
);
create index if not exists transport_trail_idx on transport_trail(vehicle_id, at desc);

create or replace function can_manage_transport() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'gm', 'pm', 'hr'));
$$;

alter table transport_vehicles enable row level security;
alter table transport_positions enable row level security;
alter table transport_trail enable row level security;
drop policy if exists tv_select on transport_vehicles; drop policy if exists tv_write on transport_vehicles;
drop policy if exists tp_select on transport_positions; drop policy if exists tt_select on transport_trail;
create policy tv_select on transport_vehicles for select to authenticated using (true);
create policy tv_write on transport_vehicles for all to authenticated using (can_manage_transport()) with check (can_manage_transport());
create policy tp_select on transport_positions for select to authenticated using (true);
create policy tt_select on transport_trail for select to authenticated using (true);

revoke all on transport_vehicles, transport_positions, transport_trail from anon;
revoke all on transport_positions, transport_trail from authenticated;
grant select on transport_vehicles, transport_positions, transport_trail to authenticated;
grant insert, update, delete on transport_vehicles to authenticated;

-- only the assigned driver (or a manager) can report a position; writes go through this function only
create or replace function transport_report(p_vehicle uuid, p_lat double precision, p_lng double precision, p_speed real, p_heading real, p_acc real) returns void
language plpgsql security definer set search_path = public as $$
declare v transport_vehicles%rowtype; lastat timestamptz;
begin
  select * into v from transport_vehicles where id = p_vehicle and active;
  if not found then raise exception 'unknown vehicle'; end if;
  if v.driver_id is distinct from auth.uid() and not can_manage_transport() then raise exception 'you are not the driver of this vehicle'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'bad position'; end if;
  insert into transport_positions (vehicle_id, lat, lng, speed_kmh, heading, accuracy_m, sharing, updated_at)
    values (p_vehicle, p_lat, p_lng, p_speed, p_heading, p_acc, true, now())
  on conflict (vehicle_id) do update set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh,
    heading = excluded.heading, accuracy_m = excluded.accuracy_m, sharing = true, updated_at = now();
  select max(at) into lastat from transport_trail where vehicle_id = p_vehicle;
  if lastat is null or lastat < now() - interval '20 seconds' then
    insert into transport_trail (vehicle_id, lat, lng, speed_kmh) values (p_vehicle, p_lat, p_lng, p_speed);
  end if;
  if random() < 0.02 then delete from transport_trail where at < now() - interval '7 days'; end if;
end $$;

create or replace function transport_stop(p_vehicle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from transport_vehicles where id = p_vehicle and (driver_id = auth.uid() or can_manage_transport())) then raise exception 'not allowed'; end if;
  update transport_positions set sharing = false, updated_at = now() where vehicle_id = p_vehicle;
end $$;

revoke execute on function can_manage_transport(), transport_report(uuid, double precision, double precision, real, real, real), transport_stop(uuid) from public, anon;
grant execute on function can_manage_transport(), transport_report(uuid, double precision, double precision, real, real, real), transport_stop(uuid) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['transport_positions', 'transport_vehicles'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';

-- ===== migration_137 (v216) =====
-- migration_137.sql — v216: lets a driver's phone keep reporting its location with the screen locked,
-- by using a free tracker app (Traccar Client) that posts to /api/transport-ingest with a secret per-auto code.
-- Run after migration_136.sql. Safe to run twice.

create table if not exists transport_tokens (
  vehicle_id uuid primary key references transport_vehicles(id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz default now()
);
insert into transport_tokens (vehicle_id) select id from transport_vehicles on conflict do nothing;

create or replace function transport_token_for_new() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into transport_tokens (vehicle_id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists transport_token_new on transport_vehicles;
create trigger transport_token_new after insert on transport_vehicles for each row execute function transport_token_for_new();

-- nobody reads the codes directly: only the driver of that auto or a manager, through this function
alter table transport_tokens enable row level security;
revoke all on transport_tokens from anon, authenticated;

create or replace function transport_setup_info(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not exists (select 1 from transport_vehicles where id = p_vehicle and (driver_id = auth.uid() or can_manage_transport())) then raise exception 'not allowed'; end if;
  select token into t from transport_tokens where vehicle_id = p_vehicle;
  return t;
end $$;

create or replace function transport_reset_token(p_vehicle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not can_manage_transport() then raise exception 'only a manager can reset the code'; end if;
  insert into transport_tokens (vehicle_id, token) values (p_vehicle, t) on conflict (vehicle_id) do update set token = excluded.token, created_at = now();
  return t;
end $$;

-- called ONLY by the server (api/transport-ingest.js, with the service key). Returns false for an unknown code.
create or replace function transport_ingest(p_token text, p_lat double precision, p_lng double precision, p_speed real, p_heading real, p_acc real) returns boolean
language plpgsql security definer set search_path = public as $$
declare vid uuid; lastat timestamptz;
begin
  select k.vehicle_id into vid from transport_tokens k join transport_vehicles v on v.id = k.vehicle_id where k.token = p_token and v.active;
  if vid is null then return false; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return false; end if;
  insert into transport_positions (vehicle_id, lat, lng, speed_kmh, heading, accuracy_m, sharing, updated_at)
    values (vid, p_lat, p_lng, p_speed, p_heading, p_acc, true, now())
  on conflict (vehicle_id) do update set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh,
    heading = excluded.heading, accuracy_m = excluded.accuracy_m, sharing = true, updated_at = now();
  select max(at) into lastat from transport_trail where vehicle_id = vid;
  if lastat is null or lastat < now() - interval '20 seconds' then
    insert into transport_trail (vehicle_id, lat, lng, speed_kmh) values (vid, p_lat, p_lng, p_speed);
  end if;
  return true;
end $$;

revoke execute on function transport_setup_info(uuid), transport_reset_token(uuid), transport_ingest(text, double precision, double precision, real, real, real), transport_token_for_new() from public, anon, authenticated;
grant execute on function transport_setup_info(uuid), transport_reset_token(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function transport_ingest(text, double precision, double precision, real, real, real) to service_role;
  end if;
end $$;
notify pgrst, 'reload schema';

-- ===== migration_138 (v218) =====
-- migration_138.sql — v218: Retail and T&P Compass become Admin-only; Admin can grant Retail to any user;
-- Retail configuration is Admin-only for everyone; casual leave can no longer be requested; product deletes need Admin approval.
-- Run after migration_137.sql. Safe to run twice.

-- ---------------------------------------------------------------- Retail: Admin, or a user the Admin granted "retail" to
create or replace function retail_user() returns boolean
language sql security definer stable set search_path = public as $$
  select coalesce(
    exists (select 1 from profiles where id = auth.uid() and role = 'admin')
    or exists (select 1 from user_module_access a where a.user_id = auth.uid() and 'retail' = any (a.modules)), false)
$$;
create or replace function retail_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select coalesce(exists (select 1 from profiles where id = auth.uid() and role = 'admin'), false)
$$;
grant execute on function retail_user(), retail_admin() to authenticated;
revoke execute on function retail_admin() from public, anon;

-- people who may read the product catalogue to sell it also include Retail-granted users
create or replace function kids_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','finance','gm','pm','hr','sales_manager','sales','cutting_master','tl'))
      or exists (select 1 from user_module_access a where a.user_id = auth.uid() and 'retail' = any (a.modules))
$$;

-- reading retail data: Retail users only (no longer "or Finance")
do $$
declare r record;
begin
  for r in select * from (values
    ('retail_settings', 'retail_settings_read'), ('retail_invoices', 'retail_invoices_read'), ('retail_invoice_lines', 'retail_lines_read'),
    ('stamp_settings', 'stamp_settings_read'), ('stamp_cards', 'stamp_cards_read'), ('stamp_visits', 'stamp_visits_read'),
    ('referral_settings', 'referral_settings_read'), ('referral_members', 'referral_members_read'), ('referrals', 'referrals_read')
  ) as x(tbl, pol) loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop policy if exists %I on %I', r.pol, r.tbl);
      execute format('create policy %I on %I for select to authenticated using (retail_user())', r.pol, r.tbl);
    end if;
  end loop;
  -- configuration (stamp-card and referral programme settings): Admin only
  for r in select * from (values ('stamp_settings', 'stamp_settings_write'), ('referral_settings', 'referral_settings_write')) as x(tbl, pol) loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop policy if exists %I on %I', r.pol, r.tbl);
      execute format('create policy %I on %I for update to authenticated using (retail_admin()) with check (retail_admin())', r.pol, r.tbl);
    end if;
  end loop;
end $$;

-- the functions: drop the "or Finance" allowance and make settings / QR changes Admin-only (patched in place so the rest of each function is untouched)
do $$
declare r record; d text; n text;
begin
  for r in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname in ('stamp_redeem', 'stamp_staff_add', 'referral_check', 'referral_record', 'referral_credit', 'referral_use_credit', 'referral_mark_given', 'retail_save_settings', 'stamp_reset_token') loop
    d := pg_get_functiondef(r.oid); n := d;
    n := replace(n, ' or coalesce(is_finance_admin(), false)', '');
    n := replace(n, 'not (is_admin() or is_finance_admin())', 'not retail_admin()');
    n := replace(n, 'Only the Admin / Finance can change retail settings.', 'Only the Admin can change retail settings.');
    n := replace(n, 'not coalesce(is_finance_admin(), false)', 'not retail_admin()');
    n := replace(n, 'Only Admin or Finance can change the QR code.', 'Only the Admin can change the QR code.');
    if n <> d then execute n; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- Compass: Admin only
create or replace function compass_can_view() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;
create or replace function compass_can_update() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;
-- Compass cannot be handed out through module access: remove any grant that already exists
update user_module_access set modules = array_remove(modules, 'compass') where 'compass' = any (modules);

-- ---------------------------------------------------------------- casual leave is no longer offered
alter table leave_requests alter column leave_type set default 'Earned';
create or replace function trg_no_new_casual_leave() returns trigger language plpgsql as $$
begin
  if new.leave_type = 'Casual' then raise exception 'Casual leave is no longer offered. Choose earned leave, sick leave or leave without pay.'; end if;
  return new;
end $$;
drop trigger if exists no_new_casual_leave on leave_requests;
create trigger no_new_casual_leave before insert on leave_requests for each row execute function trg_no_new_casual_leave();

-- ---------------------------------------------------------------- deleting a product needs the Admin's approval
-- (products and their sizes/photos were already guarded; the retail own-product list is added so nobody else can delete it directly)
do $$
declare t text;
begin
  foreach t in array array['own_products', 'kids_dresses', 'kids_dress_sizes', 'kids_dress_images'] loop
    if to_regclass('public.' || t) is not null and exists (select 1 from pg_proc where proname = 'trg_guard_delete') then
      execute format('drop trigger if exists guard_delete on public.%I', t);
      execute format('create trigger guard_delete before delete on public.%I for each row execute function trg_guard_delete()', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ===== migration_139 (v219) =====
-- migration_139.sql — v219: 4 casual + 4 sick leave days a year; leave year 1 January – 31 December.
-- Run after migration_138.sql. Safe to run twice.
-- Casual leave is offered again (migration_138 had blocked it), now 4 days credited in full on 1 January.
drop trigger if exists no_new_casual_leave on leave_requests;
drop function if exists trg_no_new_casual_leave();
insert into leave_entitlements (leave_type, days_per_year, period) values ('Casual', 4, 'year'), ('Sick', 4, 'year')
  on conflict (leave_type) do update set days_per_year = excluded.days_per_year, period = excluded.period;
-- (Earned leave is unchanged. Balances are counted per calendar year, so they reset on 1 January; casual and sick do not carry forward.)
notify pgrst, 'reload schema';

-- ===== migration_140 (v220) =====
-- migration_140.sql — v220: casual and sick leave are EARNED MONTHLY: 4 a year = 4/12 (0.33) for every COMPLETED month of the calendar year.
-- Run after migration_139.sql. Safe to run twice.
update leave_entitlements set days_per_year = 4, period = 'accrual' where leave_type in ('Casual', 'Sick');

-- earned so far: completed months only. Current year: months before this one; past year: 12; future year: 0.
-- A joiner starts earning from the first full month after the joining date (from that month itself if they joined on the 1st).
create or replace function leave_accrued(p_employee uuid, p_year int, p_per_year numeric default 4) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_join date; v_from date; v_last date; v_months int;
begin
  select join_date into v_join from employees where id = p_employee;
  v_from := make_date(p_year, 1, 1);
  if v_join is not null and v_join >= v_from then
    v_from := case when extract(day from v_join) = 1 then v_join else (date_trunc('month', v_join) + interval '1 month')::date end;
  end if;
  -- the last completed month of the year
  v_last := case when p_year < extract(year from v_today)::int then make_date(p_year, 12, 1)
                 when p_year > extract(year from v_today)::int then null
                 else (date_trunc('month', v_today) - interval '1 month')::date end;
  if v_last is null or v_last < v_from then return 0; end if;
  v_months := (extract(year from v_last)::int - extract(year from v_from)::int) * 12 + extract(month from v_last)::int - extract(month from v_from)::int + 1;
  return round(p_per_year * least(v_months, 12) / 12.0, 2);
end $$;
grant execute on function leave_accrued(uuid, int, numeric) to authenticated;
notify pgrst, 'reload schema';

-- ===== migration_141 (v221) =====
-- migration_141.sql — v221: the new leave policy starts 1 January 2027; every leave balance starts fresh from January 2027.
-- Run after migration_140.sql. Safe to run twice.
-- Casual and sick are earned from January 2027 (migration_140). Earned leave is counted from days worked in 2027 (it already restarts each
-- calendar year); this makes sure NOTHING is carried in from before 2027 and that a pre-2027 year can't be "closed" into a carry-forward.
create or replace function leave_el_open(p_employee uuid, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p_year - 1 < 2027 then 0
              else coalesce((select carried from leave_carry where employee_id = p_employee and year = p_year - 1), 0) end;
$$;
grant execute on function leave_el_open(uuid, int) to authenticated;

do $$
declare d text;
begin
  select pg_get_functiondef('leave_year_close(int)'::regprocedure) into d;
  if position('2027' in d) = 0 then
    d := replace(d, 'if v_today < make_date(p_year, 12, 1)', 'if p_year < 2027 then raise exception ''The new leave policy starts in 2027; earlier years are not closed.''; end if;' || chr(10) || '  if v_today < make_date(p_year, 12, 1)');
    execute d;
  end if;
end $$;
-- any carry-forward rows for years before the policy start are void
delete from leave_carry where year < 2027;
notify pgrst, 'reload schema';

-- ===== migration_142 (v222) =====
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
