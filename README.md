## v101 — Order agreement print: company header on every page (no migration)
- The agreement now uses the same repeating letterhead and page border as the Invoice and Offer letter, so every printed page starts with the T&P header. The size schedule / signature page starts on a new page with the same header.

## v100 — Production Manager can approve Quality Gate 2 / Gate 3; cut-vs-stitched difference (run migration_75.sql)
- PM can now submit Gate 2 (and Gate 3) inspections. Gate 3 already allowed PM; Gate 2 did not.
- Final inspection shows **cut vs stitched per item**, so you can see where the difference is. When the counts differ, the PM (or admin) can approve by writing a reason; it is recorded in the inspection. Quality Manager / QC still cannot override.

## v99 — Push notification + pop-up for materials received (run migration_74.sql, add 3 Vercel env vars)
- **Pop-up on opening the app:** PM, GM and Admin see a "Material received at factory" pop-up for deliveries they haven't acknowledged (last 7 days). "Got it" is remembered on that device; "View on dashboard" jumps to the dashboard.
- **Push notification:** when the goods-received form is saved, PM / GM / Admin devices that turned on **Alerts** (bell in the header) get a phone / desktop notification even when the app is closed. Tapping it opens the app.
- Setup: run `npx web-push generate-vapid-keys`, then in Vercel set `VITE_VAPID_PUBLIC_KEY` (public key), `VAPID_PUBLIC_KEY` (same), `VAPID_PRIVATE_KEY` (private key); `SUPABASE_SERVICE_ROLE_KEY` must already be set. Redeploy. On iPhone the app must be added to the Home Screen first.

## v98 — Materials received at factory on the PM / GM / Admin dashboard (no migration)
- When a purchase request is marked received, it appears on the dashboard of the Production Manager, General Manager and Admin with the material, size, ordered-for order, requested vs received quantity (short deliveries flagged), vendor, amount, who received it, and what was added to stock. A banner pops up if it arrives while the dashboard is open. Entries drop off automatically 7 days after receipt.

## v97 — "Need more pieces" is now a button on the tracking page, like the others (no new migration; needs migration_73)
- Opens its own page (`?extra=1`) with the request form and the status of the customer's requests, so the tracking page stays clean.

## v96 — Customers can request extra quantity through the tracking link (run migration_73.sql)
- Tracking page: "Need more pieces?" form (existing or new item, quantity, sizes, name, phone, note) plus the status of the customer's requests.
- GM, PM and Admin see each request in Approvals (type "Extra quantity") and approve or decline it with a reason.
- On approval the quantity is added to the matching order item (shown as "+N extra"), or a new item is added (tagged "requested by customer"). Orders that are Completed or rejected cannot take requests; at most 5 pending requests per order.

## v95 — Production orders: view-specific dashboard, no Items column, sortable columns (no migration)
- Active tab tiles show only active-order data; Completed tab tiles show completed orders, delivered on time / late and pieces delivered.
- Items column removed (page no longer wide); full item list stays in the expanded row.
- Sort by Order, Date, Due date, Progress, Status and Approvals (click a heading again to reverse).

## v94 — Orders page redesign, spec options, collar size, invoice types, investor share (run migration_72.sql)
- **Production orders** is now a professional table: summary tiles (active, overdue, due in 7 days, pieces made), search, month and status chips, date-sortable columns, progress bars, QC / dispatch approval chips, and an expandable row with schedule, item breakdown and all other actions.
- **Order spec:** cuff tipping type (single / double stripe) and placket colour; both appear in the picture, print sheets, requirement label and Quality Gate 1.
- **Inventory & procurement:** new category *Collar & Cuffs*; every thread / elastic / collar item has a Size; purchase requests for accessories take a size, which carries into Inventory when goods are received.
- **Cutting master** sees only fabric that is in stock (zero-stock rows are hidden in the fabric picker and in Inventory).
- **Barcode scan counted twice** — fixed: the camera counts a label once per appearance, a repeated Enter / double event is ignored, and the database rejects an identical scan within 1.5 s.
- **Invoices:** two types — *Proforma invoice* (PI-0001, not counted as revenue) and *Invoice* (INV-0001, Tax Invoice when GST is on). Proformas can be converted to an actual invoice with one click.
- **Investors:** share % of total capital, business profit / loss (invoiced revenue − expenditure) and each investor's profit % or loss % on what they put in.

## v93 — Order spec, requirements & purchase request, cutting plan, print sheets, 3 quality gates
Run `supabase/migration_71.sql` (after 70).
- **Orders → Spec (shirt icon)**: T-shirt fabric type / GSM / colour, collar & cuff colour, tipping (+ colour); pant fabric type / GSM / colour, zip or elastic, side stripes (colour, 1–3 lines), zero piping (colour). A garment illustration is drawn from it (download as PNG); a real photo can be taken or uploaded.
- **Requirement & stock check**: size-wise quantities -> fabric kg (per fabric type: Mars, Lacoste, single jersey… each have their own factor, auto-corrected from your own past cutting once 50+ pcs of that type were cut), collar-cuff sets, buttons, zips/elastic, stripe tape, piping, thread, labels, poly bags. Each line is matched against Inventory (can be re-pointed) and shows Available / Low / Not in stock, with total kg.
- **Purchase request**: shortages become an editable draft (qty, unit, vendor, amount) -> submit for approval (existing GM -> Finance -> Admin flow). Pending requests can be edited / withdrawn from the same screen (`update_purchase_request`).
- **Measurements -> Cutting sheet**: size-wise counts (from measurements, or add a range such as 32 to 44 with 10 each), print/PDF with the garment image, **Send to cutting master**.
- **Cutting -> Cutting plan**: cutting master sees planned / cut / balance per size, can change quantities, add sizes and extra items; **Print cutting sheet** (also from the main Cutting screen) shows the image, size-wise cut, fabric used and material requirement. **Orders -> Spec -> Print job card** gives the full order with images.
- **Quality gates** (Production Management -> Quality): *Production flow* (team lead / PM view) -> **Gate 1 first piece** (size chart vs actual, colour, tipping, stripes colour/attachment, pant length before/after stripes, comments, photos, print) -> team lead starts bulk, **submits completed quantity** -> **Production Manager review** -> **Gate 2** (8-section professional checklist, ~35 checks, sample measurements, AQL sampling, severity, print) -> **Gate 3** = the existing final inspection (locked until Gate 2 is approved, only for orders whose flow has started).
- Letterhead + border on all new prints.

## v92 — Logo + header on every printed page (no migration)
- New `PrintFrame` (PrintSheet.jsx): a repeating table header, so the T&P logo and letterhead print at the top of **every A4 page**.
- Letterhead (`PrintHeader`) now matches the offer-letter header: boxed, logo left, centred name/address/Mobile|GSTIN, thick navy bar.
- Every printed page has a double-line navy border and a bottom margin, so text no longer runs into the page edge.
- Offer letter and Tax Invoice now use it; the offer letter's top header prints fully and its layout follows A4 (210×297 mm, 8/10 mm margins).

## v91 — Choose whether an invoice shows previous dispatch details

Run `migration_70.sql` (after 69).

In the invoice form, under the order's dispatches, a new checkbox **Include previous dispatch details on this invoice**. Unchecked (the default for new invoices): the printed invoice has no dispatch section — only the items being billed. Checked: the printed invoice adds a DISPATCH DETAILS table listing the order's dispatches up to this invoice's batch, each marked with the invoice that billed it ("This invoice" / INV-0001 …) and the running total dispatched. Invoices made before part-delivery billing keep their old behaviour (dispatch list printed).

## v90 — Logo on the invoice

No migration. The printed invoice letterhead now carries the T&P logo (public/logo-mark-navy.png) at the left, with the business name, address, phone and GSTIN centred beside it. To change the logo, replace that file.

## v89 — Printing: invoices (and other documents) now print on as many A4 pages as needed

No migration. The print preview used to be a scrolling box, so the browser printed only the part visible on screen (the same page repeated). Invoices, the order agreement, offer letters and payslips now print as real A4 paper: long invoices flow onto page 2, 3… with the item-table header repeated, rows are never cut in half, and the app's own screen is not printed. Normal invoices (about 5–8 lines with bank details) still fit one page. In the browser print dialog, set *Margins: None* and untick *Headers and footers* for a clean page.

## v88 — Output: vertical bar graphs, order-wise drill-down

No migration. Output now opens with one vertical (column) chart of every order — Ordered / Cut / Stitched / Dispatched side by side — with the order number and customer under each group. Click an order's bars (or its row below) to open that order: chart titles carry the order name, with vertical bars per item, pieces cut by size, a progress-over-time line, an item statistics table and the cutting entries that were consolidated. The report page is always light (the KPI tiles no longer turn dark with the device's dark mode).

## v87 — Output redesigned as a report

No migration. Production Management → Output: KPI tiles (ordered / cut / stitched / dispatched with % of the previous stage, orders to reconcile), an *Output to date* line chart (running totals, or Daily; 14/30/60/90 days) with hover tooltips, a *Left to stitch — by order* ranked chart, one pipeline bar for all orders and one per order/item (dispatched · stitched awaiting dispatch · cut awaiting stitching · not cut yet), and an item statistics table inside every consolidated order card. Every chart has a Table view. Colours are fixed per stage (Cut blue, Stitched orange, Dispatched aqua), colour-blind checked, with a dark-mode set. Output now reads all progress rows (previously capped at 1000 by the database default).

## v86 — Output: one card + graph per order

No migration. Production Management → Output now consolidates each order: all its approved cutting entries (across items and dates) are added together and shown once, with a bar chart of Ordered / Cut / Stitched / Dispatched per item, a progress bar, and an overview chart of cut vs stitched for every order at the top. Filters: All / Needs attention / Matched; search by order, customer or item. "Size-wise cutting & entries" expands the size breakdown and the list of cutting entries that were added up.

## v85 — Invoice each part delivery

Run `migration_69.sql` (after 68).

- Creating an invoice for an order no longer drops in the whole order. It lists the order's **dispatches (part deliveries)**; every batch not billed yet is ticked and becomes the invoice lines (quantities = what was dispatched, prices carried from the order / earlier invoices). Untick a batch to leave it for the next invoice.
- A batch can be billed **once**: batches already on an invoice show "billed in INV-xxxx" and are locked. Deleting an invoice frees its batches again. A table shows per item: ordered / dispatched / billed before / this invoice / still to bill.
- An order can have many invoices (shown as "ORD-0025 · part 2 of 3"). **Invoices → By order** groups all invoices of an order, shows ordered / dispatched / invoiced / received / balance, a button *Invoice pending dispatches*, and the badge **Fully delivered & invoiced** once everything is dispatched and billed.
- A printed part invoice lists only the dispatches it bills. Advance/payments already used by earlier invoices of the order are not counted again; Finance → Payments already totals every invoice of the order.
- Invoices made before this version aren't linked to dispatches: open one, tick the batches it covered and save, and they stop showing as "not billed".

## v84 — One cut, several fabrics

Run `migration_68.sql` (after 67).

- **Log cutting count** now has *fabric lines*: add as many fabrics as the garment needs (Body, Sleeves, Collar…), each with kg/meters. One cutting entry is saved, so the pieces are counted **once**; every fabric is deducted from its own stock. Rejected entries can be corrected with the same lines.
- Cutting cards show every fabric used (`Body: … + Sleeves: …`); Inventory → Fabric used shows the part.
- **Merge into one entry** — if two entries for the same order + item + date + status already exist (the old workaround), a banner offers the merge: fabrics move onto one entry, piece counts are not added (the larger number per size is kept), stitching logs move across. Allowed for Admin/GM/PM, and for a cutting master on their own un-approved entries.

## v83 — Search everywhere

No database migration in this version (still run 63→67 if you haven't).

A search box now sits at the top of the lists in: **Cutting** (Pending / Approved / Rejected / Damage — by order, customer, item, date, cutting master, fabric, notes), Quality (incl. partial dispatches), Operation Log, Output, Order Assignment, Approvals, Leave Requests, Advances, Payroll, Attendance, Commission, User Management, Inventory (machines, items, issued, fabric-used), and Finance (Investors, Expenditures, Loans, Payments, Purchase Requests). Orders, Leads, Employees, Invoices, Vendors, Sales Orders, Measurements, Customers, Fabric History and Finished Goods already had search.

Typing several words matches rows containing all of them, in any order (e.g. `mary shirt`). Shared helpers: `SearchBox` and `matchQ` in `src/components/ui.jsx`.

## v82 — Approvals now includes whole-order dispatch and Production Manager plans

No migration. The Approvals module also lists:
- **Order dispatch** (the "Dispatch: awaiting GM / PM" shown on an order after QC approval): PM at "Pending PM", GM at "Pending GM" (Admin both). Approve or reject with a reason.
- **Order assignment**: work plans from the General Manager waiting for the Production Manager to accept (Accept keeps the GM's priority and date; use Order Assignment to change them).

## v81 — Holidays on the leave tab, Approvals module, fabric history log

Run `migration_67.sql` (after 66).
- **Leave Requests tab:** a "Public holidays" list (upcoming, paid vs optional) for every employee.
- **Approvals module** (General Manager, Production Manager, Admin): one list of everything waiting for you — leave requests, cutting entries (approve / reject & send back), purchase requests at your approval stage (GM; Admin after Finance), and partial dispatch lots (PM at "Pending PM", GM at "Pending GM"). Filter by type; Approve / Reject inline.
- **Inventory → History Logs:** when a fabric's stock reaches zero it leaves the Fabric list and appears here with when it was purchased, the vendor, kg/m and amount (recorded when a purchase request is received), and the orders that used it. If stock returns or more is bought it goes back to Inventory. Fabrics received before this version are matched to their purchase on vendor + fabric name where possible.

## v80 — Stitched = made automatically, label size picker with test label

Run `migration_66.sql` (after 65).
- **Made** = dresses stitched in production + any extra added/scanned IN, and never less than what was dispatched. No "take production count" step. Balance = Made − Dispatched.
- **Print barcodes:** choose any size from the list or "Other size…" (width/height in mm), and print a **Test label** — the size where all four borders print inside the label is the right one.

## v79 — Barcode labels for the iDPRT SP410

No migration. In **Inventory → Finished Goods → Print barcodes** a dialog opens:
- Pick the label size loaded in the SP410 (50×25, 50×30, 60×40, 75×50, 100×50, 100×100, 100×150 mm; remembered), set copies per item.
- **Print:** one label per page, page size = label size, no margins; bars are drawn in whole printer dots (203 dpi, ≥ 0.25 mm per bar where it fits) so they scan reliably. In the print window choose iDPRT SP410, margins None, scale 100%.
- **Download TSPL (.prn):** the SP410's native TSPL command file (SIZE/GAP/BARCODE 128/PRINT), for raw printing.

## v78 — Working scan button, balance fix, dress inventory report (Own Products removed)

### Migration
Run `migration_65.sql` (after 64). Safe to re-run.

- **Scan button:** "Scan with camera" opens the live camera (built-in detector where available, otherwise the ZXing decoder loaded from the jsDelivr CDN — the device needs internet for that); **Photo** reads a picture of the barcode (works in any mobile browser); a USB/Bluetooth scanner or typing + Enter still works. Used in Finished Goods and in Invoices. Camera needs https (Vercel is) and camera permission.
- **Invoices:** scanning an order-item barcode adds that dress (qty +1 per scan, price from the order's earlier invoices), links the order, and on save counts the dresses as sold (finished stock reduces). Editing/deleting the invoice updates the stock.
- **Balance fix:** Made is never less than what has gone out, so Balance is never negative (all dispatched = 0).
- **Reports → Dress Inventory:** dresses made, sold, remaining in store and remaining inventory cost (at invoice price), by order and by item, with Excel/PDF export.
- **Own Products** tab removed (its tables from migration 64 are left in the database, unused).

## v77 — Barcodes, finished-goods stock per order, own products with scan-to-bill

### Migration
Run `migration_64.sql` (after 63). Safe to re-run.

- **Inventory & Procurement → Finished Goods:** for every order item shows Ordered · Stitched (from production) · Made (in store) · Dispatched · **Balance**. "Take production count" copies the stitched count into the store; "+" / "−" add or remove a quantity by hand. Dispatched is the larger of recorded dispatches and scanned/manual "out", so nothing is counted twice.
- **Order-item barcodes:** "Print barcodes" creates one Code 128 barcode per order item (e.g. `OORD0025-1`) and prints labels (choose how many per item). **Scan IN** adds one made dress per scan, **Scan OUT** removes one per scan (blocked when the balance would go below zero). Works with a USB/Bluetooth scanner (types the code + Enter) or the phone camera where the browser supports it.
- **Own Products:** kids wear, women's wear, doctors' dresses and others, with size, colour, price, GST %, HSN, opening stock, low-stock alert, automatic barcode (`P000001`…), label printing, stock-in/adjust and scan lookup.
- **Scan to bill:** in a new/edited invoice, scan a product label to add the line (price, HSN, GST filled; GST type defaults to CGST+SGST). Saving the invoice reduces product stock; editing the invoice re-applies it and deleting the invoice puts the stock back. Billing is blocked past available stock.
- Team Leads now see the Inventory module with the Finished Goods tab only.

## v76 — Customers pane with GSTIN, GST invoices, yearly commission, vendors from purchase requests

### Migration
Run `migration_63.sql` (after 62). Safe to re-run.

- **Customers (CRM → Customers):** left list of customers with the amount to receive, right pane with Phone, Email, Address, **GSTIN**, Contact person, Credit limit and a Transactions table (sale orders, invoices, payments). Customers are created automatically from the customer name on every order (no duplicates). Extra contacts (name, designation, phone, email, notes) can be added per customer. Visits & reminders are kept.
- **ORD-0025 mismatch:** the sales-order value is now the larger of the agreed value and what is invoiced (before GST), so a 24,950 invoice no longer shows as 12,400. If the agreed value is lower, it is shown under the amount.
- **Commission:** each salesperson card has a "Sales made" list for the period, and the 5,00,000 threshold now defaults to the **financial year** (migration switches an existing monthly setting to yearly; Admin can change it under Rules).
- **Vendors:** every vendor typed on a purchase request is added to Vendors automatically (tagged "from purchase request"); existing requests are back-filled.
- **Invoices:** per-line HSN code and GST %, CGST+SGST or IGST, customer GSTIN (pulled from the CRM), taxable value / GST / total on the form and on the printed Tax Invoice. Old invoices without GST print as before. Commission uses the value before GST.

## v23 — Payments moved to Finance, reimbursed sales expenses auto-sync to Expenditures

### Migration
Run `migration_28.sql`.

### Payments moved out of Orders, into Finance
Since Orders is now also open to PM, GM, and Team Lead, advance/payment logging has moved to **Finance → Payments** (admin/HR only, same as the rest of Finance). The button and inline "Advance received" figure are gone from the Orders tab entirely. Nothing about the underlying data changed — it's the same `order_payments` records, just managed from a more appropriately restricted place. Order Profitability (Finance) still shows advance-received as context, unchanged.

### Reimbursed sales expenses now flow into Expenditures automatically
When a sales expense claim is marked **Reimbursed**, it's now automatically added as a row in **Finance → Expenditures** — via a database trigger, so this happens no matter which screen is used to mark it reimbursed, and it won't double-insert if marked reimbursed more than once.

- The expenditure is tagged with category "Other" and an item label like "Sales expense — Petrol (Own Vehicle)", so it's clearly identifiable in the Expenditures list.
- **Sales staff can now tag an expense to a specific order** when submitting it — a new "Relates to" dropdown with every existing order, plus **"Marketing / Other"** as the default for anything not order-specific. This choice is shown back to them on their own claim list, and to admin in the review table and detail view.
- That order link carries through to the auto-created expenditure too — but I made sure it does **not** get counted in Order Profitability's "raw material cost" figure, since that's specifically meant to track material costs, not travel/food reimbursements. The auto-calculation now filters to category "Raw Material" only, so a reimbursed sales expense linked to an order shows up correctly in the Expenditures ledger without quietly distorting that order's profitability math.

## v22 — New roles, Cutting module, reporting chain, leave requests

### Migrations
Run, in order: `migration_25.sql`, `migration_26.sql`, `migration_27.sql`.

### New roles and the full access matrix

| Role | Dashboard | Floor Display | Orders | Invoices | Cutting | Attendance (full) | My Attendance | Leave Requests | Payroll | Sales Team | Finance | User Mgmt | Planner | Employees |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Admin / HR | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (all) | ✓ (all) | ✓ | ✓ (full) | ✓ | ✓ |
| GM | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | own | ✓ (all) | — | ✓ (reset only) | ✓ | — |
| PM | ✓ | ✓ | ✓ | — | ✓ | — | ✓ | ✓ | own | ✓ (all) | — | ✓ (reset only) | ✓ | — |
| TL | ✓ | ✓ | ✓ | — | — | — | ✓ | ✓ | own | — | — | — | — | — |
| Cutting Master | ✓ | ✓ | — | — | ✓ | — | ✓ | ✓ | own | — | — | — | — | — |
| Sales | ✓ | ✓ | — | — | — | — | ✓ | ✓ | own | ✓ (own) | — | — | — | — |
| Staff | ✓ | ✓ | — | — | — | — | ✓ | ✓ | own | ✓ (own) | — | — | — | — |

**HR now has the exact same access as Admin, everywhere** — implemented by redefining the one core database function nearly every permission check calls, so it applies consistently across the whole app without touching dozens of individual rules.

Assign roles from **User Management** → existing accounts → role dropdown (Admin/HR only), or pre-assign a role to someone's email via **Invite** before they sign up.

### New: Cutting module
- **Cutting Master** logs how many of each size (2XS–2XL) were cut, for a specific order + item, on a specific day → submits for approval.
- **PM, GM, Admin, or HR** approve or reject it.
- Once approved, completed/stitched counts are logged per size against the same entry — shown **green when it matches the cut count, red when it doesn't**, exactly as requested. A size with nothing logged yet stays neutral (no color) rather than flashing red before anyone's started.

### New: reporting manager chain
Every employee can have a reporting manager (also an employee) — set in **Employees → Reporting manager**. Intended chain: Team Lead → Production Manager → General Manager, but it's a free field, so any structure works.

### New: Leave Requests
Anyone linked to an employee record can submit a leave request (date range + reason). It's automatically routed to their reporting manager for approval — found via the chain above. Admin/HR can see and act on every request as a backstop. A manager only sees requests from people who report **directly** to them (not a cascading view down the whole chain).

### New: password reset (User Management)
Admin, HR, GM, and PM can trigger a standard "reset your password" email for any account — using Supabase's own built-in, public reset-email method. Nobody (including the person clicking the button) ever sees or sets another person's password directly; this needed no extra server infrastructure.

### New: "Teams working today" (Dashboard + Floor Display)
Shows each active order today, with who's assigned to it (from the existing manpower-assignment feature), grouped by their reporting Team Lead — e.g. "ORD-0012 — Example School: Ravi's team: Lakshmi, Suresh."

### A few judgment calls worth knowing about
- **TL** gets the full Orders module (progress logging, deliveries, etc.) — the request said "access to Orders module" without narrowing it further, so I didn't restrict it to read-only.
- **Cutting approval** is open to GM as well as PM (not PM-exclusively) for practical oversight, since GM outranks PM in the chain described.
- **Completed-size logging** in Cutting is done by PM/GM/admin/hr, not TL — since TL wasn't granted Cutting module access in the spec, this keeps that boundary intact rather than quietly widening it.
- **Sales Team "admin view"** (target-setting + expense-claim review, vs. the personal "My Expenses" self-service view) is now shown to GM and PM too, matching "Sales team modules" being explicitly granted to both.

## v21 — Order Confirmation & Supply Agreement (Orders tab)

### Migration
Run `migration_24.sql`.

### New: Generate Agreement (Orders tab, admin only)
A new document icon on each order opens a form, then generates a printable two-page School Uniform Order Confirmation & Supply Agreement matching your standard template exactly — company letterhead, all 17 clauses, order table, and a signature/size-schedule page.

**Auto-filled from the order** (no need to re-type): order number, customer/school name, item list, order date, expected delivery date.

**You fill in** (not already tracked elsewhere): school address, contact person, mobile, customer GSTIN, quotation number, payment terms (advance/dispatch/balance percentages and days), transportation terms, unclaimed-goods storage period, and a rate per item (orders track quantities but not price — that's intentionally kept on invoices/agreements instead).

**Page 1**: Parties, order table (item/qty/rate/amount) with GST and grand total, and all 17 standard clauses (design approval, payment terms, delivery, defects, cancellation, confidentiality, dispute resolution, etc.) — with your specific percentages/days filled into clauses 6, 13, and 14.

**Page 2**: Order & Size Schedule with a blank size-wise table (2XS–2XL columns) for hand-completion — since this app tracks total quantity per garment type, not a size breakdown, this table is intentionally left blank to fill in by hand, matching exactly how your original template is meant to be used — plus the approval checklist and signature blocks for both parties.

Each generated agreement is saved, so you can reopen and reprint it later without re-entering the details. Click **Print / Download** in the preview to get a PDF via your browser's print dialog (choose "Save as PDF" as the destination).

## v20 — Offer letter generator, Sales Team customer CRM

### Migrations
Run `migration_22.sql` then `migration_23.sql`, in that order.

### New: Offer letter generator (Employees tab, admin only)
A new document icon next to each employee opens a form: Father's/Husband's name, address, designation, department, employment type, joining date, reporting manager, salary breakup (Basic, DA, Attendance allowance, PF/ESI deductions — Gross and Net calculate automatically), probation months, notice period days, and weekly off.

Submitting generates a printable offer letter reproducing your exact template — company letterhead and logo, all 21 clauses in Telugu, the salary table, signature blocks, and the salary annexure — with your inputs filled into the blanks. Each generated letter is saved, so you can reprint it later without re-entering anything.

### New: Sales Team → Customers (admin, and any staff linked to a Sales-role employee)
A lightweight customer tracker, reachable from a new "Customers" sub-tab in Sales Team:
- **Customer name, location, contact person, and contact number** — add/edit per customer
- **Visit log** — log each visit with a date and notes; "number of visits" is always accurate because it's a live count of logged visits, not a manually-typed number
- **Reminders** — set a follow-up date and note per customer (e.g. "Follow up on quotation"); an "Upcoming reminders" panel at the top of the page shows what's due, with overdue ones highlighted, and a one-tap way to mark a reminder done
- Visible to any signed-in user (a customer contact list isn't sensitive the way financial data is), but only Admin or staff linked to a Sales-role employee can add/edit — enforced at the database level, not just hidden in the menu

## v19 — Location names on check-in/out, and a real Absent/Half-Day logic bug fixed

### Migrations
Run `migration_20.sql` then `migration_21.sql`, in that order.

### On "check-in showing 110,000m away"
110 km is far too small to be "getting location from the US" — that would show roughly 13,000,000+ meters, since the US is about 13,000 km from India. A gap that size points to one of two ordinary causes instead:
1. **The factory's saved location in Geofence Settings (Attendance tab) was set incorrectly** — most likely culprit. Re-do it by physically standing at the factory and tapping "Use my current location."
2. **The employee's phone gave an imprecise GPS reading** — common indoors, or if the phone's location mode is set to battery-saving (network-based) rather than high-accuracy (GPS-based).

The new location-name feature below makes this instantly diagnosable going forward — you'll see the actual place name and a map link right next to the distance, instead of just a bare number.

### New: area name at check-in/check-out
- When someone checks in or out, the app now looks up a readable area name (e.g. "Chinthavaram, Nellore District, Andhra Pradesh") using OpenStreetMap's free reverse-geocoding service — no API key, no billing, no setup.
- Shown in "My Attendance" (their own check-in/out confirmation and history) and in the admin Attendance tab (a new Location column with a map link, plus a small "Self check-in" tag).
- Clicking the location name opens the exact spot on Google Maps, so you can visually confirm at a glance whether a check-in genuinely happened near the factory.
- **On "Google location" specifically**: Google's own Geocoding API needs a Google Cloud API key with billing enabled (free at this call volume, but real setup) and doesn't work directly from browser code without one. OpenStreetMap's service needs none of that and works immediately — that's why it's the default. Say the word if you'd still rather switch to Google's after this, and I'll wire it in with the extra setup documented.

### Fixed: "stayed until afternoon, checkout showed Absent"
Real logic bug, now fixed. Previously, checking out after fewer than 4.5 hours (even after a legitimate check-in) auto-marked the day "Absent" — which never made sense: if someone checked in and checked out, they clearly showed up. From now on:
- A completed check-in + check-out can only resolve to **Present** (9+ hours) or **Half Day** (anything less) — never Absent.
- **Absent** is now reserved for days nobody logged any attendance at all, and stays a manual choice admins/HR can still set directly when appropriate.
- This fix applies everywhere hours are computed automatically: self check-in/out, the ZKTeco device sync, manual time entry, and CSV import.

## v18 — Factory Floor Display (TV/monitor screen)

No migration needed — this is frontend-only.

### New "Floor Display" tab (everyone)
A big, high-contrast, dark-background production board styled after industrial LED signage — meant to be shown fullscreen on a TV or monitor on the factory floor, not viewed on a phone. Updates live automatically (no refresh needed) and shows:

- **Production today**: Plan vs Actual (from order daily targets vs today's logged progress), Efficiency %, Orders in progress
- **Attendance**: Present today / total employees, attendance rate %
- **Sales team**: this month's target-achievement % (no rupee figures — see note below)
- A **fullscreen button** (top right) for true kiosk mode on a dedicated screen, and a back button (top left) to return to the normal app

### What I deliberately left out, and why
Your reference photo included Uptime/Downtime, Defects, OEE, and 5S scores. I didn't fake numbers for these:
- **Uptime/Downtime** needs machine/line sensor data this app has no way to capture — that's IoT hardware, a different category of system entirely.
- **Defects** needs a quality-control log (someone recording defect counts per order/day) — nothing like that exists yet. I can build a simple defects tracker if you want one; it would then flow into this display automatically.
- **OEE** (Overall Equipment Effectiveness) is a formula built from availability × performance × quality — all three of which need the above data sources. Can't be computed honestly without them.
- **5S** is a manual workplace-organization audit score, typically walked and scored by a supervisor on a schedule — also not something this app currently tracks. Buildable as a simple periodic-scoring feature if wanted.

### One security note worth knowing
This display intentionally shows **no financial figures** — no revenue, no invoice amounts, no profit — even though it pulls from the same data as the regular Dashboard, and even if an admin account happens to be the one logged into the screen. Since a factory-floor TV is visible to everyone walking by, I kept it to operational metrics only, on purpose.

## v17 — Fixes UTC/IST timezone bug in self check-in

### Migration
Run `migration_19.sql`, then redeploy the code (this one needs both — the database functions AND a frontend helper).

### What was wrong
Supabase's database server runs in UTC by default, not India time. The `self_check_in()` / `self_check_out()` functions were reading the server's raw clock (`current_time`) instead of converting it to India Standard Time first. A 9:20 AM IST check-in was being stored as roughly 3:50 AM (the UTC clock reading) — matching almost exactly the 5-hour-30-minute gap you saw.

### The fix
- Both database functions now explicitly convert to `Asia/Kolkata` before storing anything, for both the check-in/check-out time AND the date (the date matters too: for the first ~5.5 hours of the IST day, the UTC date is still "yesterday," which could have caused a check-in to file under the wrong day).
- Also fixed the same category of bug on the frontend: the `todayStr()` helper used everywhere in the app (Orders, Invoices, Attendance, Payroll, etc.) was computing "today" via a method that silently converts to UTC first. It now explicitly uses India time, so "today" is always correctly the day in India regardless of the device's own clock/locale settings.
- The ZKTeco biometric sync function was **not** affected by this bug — it uses timestamps read directly from the device's own clock, not the server's. Just double-check the device's own Date/Time menu shows correct India time, since that's a hardware setting outside this app's control.

Any attendance already recorded with the wrong time before this fix won't be automatically corrected — you'd need to manually edit those specific rows in the Attendance tab if needed. Everything going forward will be correct.

## v16 — Fixes signup failure ("Database error saving new user")

### Migration
Run `migration_18.sql`.

### What was wrong
"Database error saving new user" happens when the `handle_new_user()` trigger (which runs automatically every time someone signs up, to create their profile row) throws an error. Because it's a single shared trigger, one bad reference in it doesn't just fail for one person — it blocks **every** signup until fixed. The likely cause: this trigger was updated in `migration_7.sql` to check a `role_invitations` table for pre-assigned roles, and if that migration hadn't been run yet on your project, the trigger would fail trying to query a table that didn't exist.

### The fix
`migration_18.sql` does two things:
1. **Self-heals**: re-creates `role_invitations` and the `hr` role constraint in case earlier migrations were missed, so your database is in a consistent state regardless of what was run before.
2. **Makes the trigger exception-safe going forward**: it now wraps the invitation lookup in its own error handler. If that lookup ever fails for any reason in the future, it silently falls back to the default Staff role instead of blocking the signup entirely. A missing/broken table can no longer take down account creation.

### If signup still fails after this
Run the second query in `supabase/diagnostic.sql` (the one specifically for this issue) and paste me the result — and also check **Supabase Dashboard → Logs → Postgres Logs** around the time of the failed signup attempt, which shows the real underlying error that the generic "Database error saving new user" message hides from the browser.

## v15 — Geolocation self check-in/out, plus two schema gaps fixed

### Migration
Run `migration_17.sql`.

### New: "My Attendance" tab (everyone — Admin, HR, Staff)
Any logged-in person linked to an employee record (same linking used for Payroll self-view) now has a simple phone-friendly check-in/check-out screen:

- **Check In** button — captures GPS location and records the time
- **Check Out** button — appears once checked in; captures location again, computes hours worked, and auto-sets status (Present/Half Day/Absent) using the same 9am–6pm, 9-hour-minimum rule as the rest of the app
- Shows late/overtime badges once checked out, plus a small recent-history list
- If someone checks in from further away than your configured radius, it's **not blocked** — indoor GPS can be unreliable — it's just flagged with a note, and the distance is stored so you can review it

### New: Geofence settings (Attendance tab, admin only)
Set your factory's location once — easiest way is standing at the factory and tapping "Use my current location" — plus how many meters counts as "at the factory." This powers the distance-flagging above.

### Two things I found and fixed while building this
Both were oversights in the master `schema.sql` reference file (the one-shot script for brand-new installs) — **if you've been applying migrations one at a time on your existing project, neither of these affected you**, they only would have bitten someone setting up completely fresh:
1. The `sync_attendance_punch()` function (used by the ZKTeco sync script) was missing from `schema.sql`, even though its table was present.
2. `device_sync_keys` was missing from the realtime publication list.

Both are now fixed in `schema.sql` for anyone setting up fresh, and don't require any action from you since your project was built up via the individual migration files, which already had them correctly.

## v13 — Production Planner (completion projections, pipeline scheduling)

### Migrations
Run `migration_15.sql` (garment rates, per-order resources, total workforce). If you'd already run `migration_13.sql` before this update, also run `migration_15b.sql` (small fix — a table was missed from live-sync registration; harmless either way, just for consistency).

### New "Planner" tab (admin-only)

This answers exactly the questions you asked: how many days will an order take, when will it finish if started today, what happens if you run two orders in parallel with different team sizes, and how far out is the whole pipeline booked.

**1. Garment production rates** — you set how many pieces one person can make per day, for each garment type (e.g. T-Shirt: 25/day, Pant: 18/day, Pant with Back Pocket: 14/day, Pant with Elastic: 20/day — these are just examples, you enter your factory's real numbers). This must match the exact item description text you use in Orders, so the app can look up the right speed per item. This is genuinely something only you know — I didn't invent numbers for you.

**2. Assign resources per order** — each order in the pipeline gets a simple "people assigned" number, editable right in the Planner. This is what lets you simulate: give Narayan's order however many people, give Bala Bharathi 5, and see each one's projection independently — exactly like running them in parallel with separate teams.

**3. Per-order projection** — for each order still in progress, the app shows:
   - Remaining quantity per item (required − already completed)
   - Person-days needed per item (remaining ÷ that garment's daily rate), summed across all items
   - **Days to complete** = total person-days ÷ people assigned
   - **Projected finish date** = today + days to complete
   - An **On track / At risk** badge comparing that projection to the order's due date

**4. Pipeline view** — every active order, sorted by due date, so you can see everything queued up at a glance and reassign people between orders as priorities shift.

**5. Capacity check** — set your total factory workforce once; the Planner adds up everyone currently assigned across all orders and warns you if you've over-committed people (assigned more than you actually have). The "Busy until" figure shows the furthest-out projected finish date across the whole pipeline — this is your answer to "until when are we booked" when a new customer asks for a delivery date.

### Assumptions worth knowing
- Projections use calendar days, not working days — if you take Sundays off, real completion will run a bit later than shown. Ask if you'd like a working-days-only version instead.
- Each order's projection is calculated independently based on however many people you assign it — the app doesn't automatically stop you from assigning the same 5 people to two orders at once. The capacity warning at the top is your check for that, not an automatic lock.
- If an item's garment type has no rate set yet, that order's projection is marked incomplete rather than guessed — add the missing rate and it recalculates immediately.

## v12 — ZKTeco live sync, invoice advance deduction fix

### Migrations
Run, in order, any of these you haven't yet: `migration_13.sql` (device sync keys), `migration_14.sql` (invoice advance field).

### Fixed: advance was inflating revenue
Corrected per your feedback — advance payments no longer get ADDED on top of invoice revenue (that was double-counting). Now:
- **Invoices**: add "Advance already received" — auto-filled from payments logged against the linked order, editable. The invoice shows Subtotal, minus Advance Received, equals **Balance Due** — both on-screen and on the printed invoice. The invoice list also shows a Balance Due column.
- **Finance revenue**: reverted to counting each invoice's full (gross) amount only — the advance is part of that same amount, not extra. Advance payments still show as their own informational figure ("Advance payments received") so you can see cash collected, without it inflating revenue.

### ZKTeco live device sync
Since your device is ZKTeco, real live sync is genuinely buildable — here's what's included:

- **In the app**: Attendance tab → "Live device sync setup" (admin only) — generate a secret sync key here. This key can only ever do one thing: upsert one attendance punch. It cannot read or touch anything else in your database, unlike your full Supabase credentials would be able to — safe to keep on a factory PC.
- **`device-sync/` folder** in this project: a ready-to-run Python script (`zk_sync.py`) using the widely-used `pyzk` library, which connects to your ZKTeco device over your factory's local network, reads today's punches, groups them into check-in/check-out per employee per day, and pushes them to the app using the sync key above. Full setup instructions are in `device-sync/README.md`.

**Important — this script runs on a local PC, not in the cloud.** Your ZKTeco device lives on your factory's local network and isn't reachable from the internet (completely normal). So this script needs an always-on computer on the *same* network as the device — an office PC, a small mini-PC, or a Raspberry Pi — to bridge the two. Once set up, schedule it to run every 5–15 minutes (Windows Task Scheduler or cron — instructions included) and attendance will flow in automatically all day.

One more requirement: each employee's **Employee Number** in the app must match their **User ID as enrolled on the ZKTeco device**, so the script knows who's who. Set this once per employee in the Employees tab.

`pyzk` supports most common ZKTeco models. If the script can't connect once you try it, send me your exact device model number (usually on a label on the unit) and I'll help troubleshoot.

## v11 — advance-in-revenue, attendance shift rules, biometric CSV import

### Migration
Run `supabase/migration_12.sql` (adds check-in/check-out columns to attendance).

### What's new
- **Advance payments now count as revenue.** Finance → Overview and Order Profitability both show Revenue as invoiced amount + advance payments received. Each order card shows the breakdown (e.g. "₹8,000 invoiced + ₹2,000 advance"). One thing to keep in mind yourself: if you later raise a formal invoice for money that was already logged as an advance, that same amount would count twice unless you account for it (e.g. show the invoice as the advance amount less what's already been paid). This app doesn't auto-reconcile that for you.
- **Attendance now tracks check-in/check-out times** against a 9:00 AM – 6:00 PM shift, with a 9-hour minimum for a full Present day. Enter times in the Attendance tab and it auto-flags **Late** arrivals and **Overtime** hours, and suggests a status (still fully overridable).
- **CSV import for biometric attendance** — "Import from device" button on the Attendance tab. Export your biometric software's log to CSV (employee number/name, date, check-in, check-out) and paste it in; the app matches employees and bulk-imports.

### About live biometric device integration
Direct real-time connection from this cloud app to a physical device on your factory's local network isn't something that can be built generically — it depends entirely on your specific device brand/model:
- Some newer devices (many ZKTeco models, for example) support pushing data straight to a cloud URL. If yours does, a small receiving endpoint could be built to accept it automatically.
- Most devices don't support that, and instead need a small always-on helper program running on a PC on the same local network as the device, which reads the punches (via the device's SDK) and uploads them to this app on a schedule.
- The CSV import above works **today**, with any device, since virtually all biometric attendance software can export to Excel/CSV — this is the practical way to get your data in while a live-sync option (if wanted) is scoped separately once the device's brand/model is known.

# T&P Textiles — Workshop Management

A real, hosted version of your workshop management app: employees, orders (with
multi-item production tracking, planned dates, partial deliveries, and manpower
assignments), a public customer order-tracking page, invoices (with print),
attendance, payroll (with payslips), sales team tracking, field expense claims,
a Finance module (investors, business expenditures, per-order profit & loss
with automatic labor and raw-material cost calculation), and a dedicated User
Management area. Has its own permanent URL, a real database, real login
accounts, updates live across everyone using it, and installs like a real app
on phones.

## Updating an existing deployment

If you already deployed the app and have live data, **don't re-run schema.sql**
— run only the migration file(s) you haven't run yet, in this order:

1. Open your Supabase project → **SQL Editor** → New query.
2. Run `supabase/migration_2.sql` if you haven't already.
3. Run `supabase/migration_3.sql` if you haven't already.
4. Run `supabase/migration_4.sql` if you haven't already.
5. Run `supabase/migration_5.sql` if you haven't already.
6. Run `supabase/migration_6.sql` if you haven't already.
7. Run `supabase/migration_7.sql` (role invitations / User Management) — new query, paste, Run.
8. Run `supabase/migration_8.sql` (link expenditures to orders) — new query, paste, Run.
9. Replace your app code with this new version and redeploy.

**If you're not sure which migrations you've already run**, run them in order
starting from the first one you haven't — running one twice is safe (they all
use `if not exists` / `if exists` guards), it just does nothing the second time.

### What's new in this version

**Dedicated "User Management" tab (admin-only)**
- Moved out of Employees — admins are logins, not necessarily employees, so these are now clearly separate concepts.
- **Existing accounts**: change anyone's role (Admin / HR / Staff) from a dropdown.
- **Invite with a specific role**: since this app can't set someone's password for them directly (that needs a Supabase Edge Function with a service-role key — extra server infrastructure beyond what's here; ask if you want that built), you can instead pre-assign a role to an email address. Share the app link, they use "Create account" with that exact email, and they land with the role you chose instead of the default Staff role.

**Expenditures can now be linked to a specific order**
- When adding an expenditure, there's a new "Is this for a specific order?" dropdown — pick the order it was for (e.g. fabric bought specifically for Order ORD-0012), or leave it as "Other."
- The Expenditures list now shows which order (if any) each entry belongs to.
- In Finance → Order Profitability, an order's **raw material cost now auto-totals** from any expenditures linked to it — same pattern as the automatic labor cost. If nothing's linked, the manual entry field is still there.

**Errors are no longer silent**
- Previously, if saving an order or expenditure failed (e.g. a permissions issue or a migration not yet run), the app would fail quietly with no explanation. Now you'll get a clear on-screen message with the actual database error, and failed loads are logged to the browser console (F12 → Console) so problems are diagnosable instead of just "nothing happens."

---

## Feature history (previous versions)

### v8 — HR role, automatic labor cost


- Can mark/edit attendance for any employee, same as Admin could before.
- Assign the HR role (or promote/demote anyone) from **Employees → Login accounts** — no more needing to edit the Supabase table editor by hand for role changes.
- This is enforced at the database level: a new `is_admin_or_hr()` check controls attendance write access specifically; every other admin-only table (Employees, Orders, Payroll, Finance, etc.) still requires the `admin` role exactly, so HR can't accidentally get broader access.

**Dashboard: unpaid invoice data is now Admin-only**
- Staff and HR no longer see the "Unpaid invoices" figure or the "Overdue invoices" list — that panel now only renders for Admin, and the underlying data isn't even fetched for non-admins.
- Staff/HR see a "Sales team" count in that stat card's place instead, so the layout stays balanced.

**Automatic labor cost calculation**
- In the Orders tab, a new people-icon button lets you log which employees worked on an order, and on which dates (multi-select staff + a date, repeatable).
- Finance → Order Profitability now **auto-calculates labor cost, manpower count, and man-days** from those assignments (each employee's daily wage = their monthly base salary ÷ days in that month), instead of requiring a manual number.
- If no assignments are logged for an order, the old manual entry fields are still there as a fallback — nothing is forced.
- This assignment data is admin-only at the database level, same protection level as the rest of the Finance module.

### Finance module (admin-only) — from the previous version
A **Finance** tab, visible only to Admin accounts, with four sections:

- **Overview** — total invested, total expenditure, total revenue (from invoices), and a rough cash position estimate.
- **Investors** — add investors (name, phone, email, notes); each investor can have **multiple investment entries** over time (amount + date + notes), with running totals per investor and overall.
- **Expenditures** — a general ledger for business purchases: Raw Material (fabric, buttons, trims), Machinery, Utilities, Rent, Maintenance, Other. Filterable by month, with a category breakdown.
- **Order Profitability** — for every order: revenue is pulled automatically from any invoices linked to it. Total cost, profit, and profit margin % are calculated per order, plus totals across all orders.

**Security note on the Finance module:** investor money and per-order profit margins are the most sensitive numbers in the business, so this data is locked down at the *database* level, not just hidden from the Staff role in the menu. A Staff-role login has zero access to investors, investments, expenditures, or order cost/profit/labor-assignment data even if they tried to query it directly — this is stricter than every other module in the app.


---

## Installing it like an app (works today, no store needed)

This version adds a proper app icon, name, and "Add to Home Screen" support.
Once redeployed:

**On Android (Chrome):** open your app URL → tap the ⋮ menu → **Install app** (or you'll see an automatic "Add T&P Textiles to Home screen" banner). It installs with your logo, opens full-screen without browser address bars, and behaves like a normal app.

**On iPhone (Safari):** open your app URL → tap the Share icon → **Add to Home Screen**. Same result — real app icon, full-screen, no Safari UI.

This costs nothing, needs no approval process, and updates instantly whenever you redeploy — most small businesses stop here.

---

## Getting listed on the Apple App Store & Google Play Store

I can't submit apps to either store myself — both require the store account to
be owned and paid for by you (or T&P Textiles as a business), since Apple and
Google tie every listing to a verified developer identity and payment method.
Here's the real path, using **PWABuilder** (a free Microsoft tool built exactly
for turning a web app like this into store-ready app packages):

### Google Play Store
1. Create a [Google Play Console](https://play.google.com/console) account — **$25 one-time fee**.
2. Go to [pwabuilder.com](https://www.pwabuilder.com), enter your live app URL, and click **Package for stores → Android**.
3. It generates a signed `.aab` file (Android App Bundle) ready to upload.
4. In Play Console: create a new app, fill in the store listing (description, screenshots, privacy policy URL), upload the `.aab`, and submit for review.
5. Google's review is usually quick (hours to a couple of days) for straightforward business apps like this.

### Apple App Store
1. Enroll in the [Apple Developer Program](https://developer.apple.com/programs/) — **$99/year**. You'll need a Mac to complete the final build step.
2. On [pwabuilder.com](https://www.pwabuilder.com), enter your app URL and click **Package for stores → iOS**. It generates an Xcode project.
3. Open that project in Xcode (Mac required), sign it with your Apple Developer account, and build the archive.
4. Submit through **App Store Connect** with your listing details, screenshots, and privacy policy URL.
5. **Be aware:** Apple's review guideline 4.2 ("Minimum Functionality") sometimes rejects apps that are thin wrappers around a website. This app has enough real functionality (offline shell, native install, camera access for receipt photos, etc.) to have a reasonable case, but Apple's review is subjective — if rejected the first time, they'll tell you exactly why and you can usually address it and resubmit.

### Before submitting to either store, you'll also need
- A **privacy policy page** (required by both stores) — I can draft one for T&P Textiles if you'd like, covering what data is collected (employee records, attendance, payroll, expense receipts) and that it's for internal business use.
- **App screenshots** — a few screenshots of the Dashboard, Orders, and Invoices screens on a phone.
- A short **app description** for the store listing.

If you'd like, I can prepare the privacy policy, store description text, and screenshots next — just say so.


### v4 — order tracking, deliveries, customer page
- **Fuller status pipeline**: Not Started → Cutting → Stitching → Finishing → Ironing → Completed → Shipped.
- **Planned start / end dates** on every order, shown alongside the customer's due date.
- **Delivery tracking**: log partial deliveries per item (e.g. "delivered 40 of 60 T-shirts today, rest next week") from the truck icon on each order. The order card now shows, per item: how many are made, how many delivered, and how many are still pending — so you can keep a customer happy with a partial shipment without losing track of what's owed.
- **Dashboard** "Orders in progress" card now shows each order's current stage and planned dates, not just due date.
- **Public customer tracking page** — no login needed. Click the link icon on any order to get a shareable URL + short tracking code; send it to the customer (SMS/WhatsApp) and they can check status, current stage, and how many of each item are completed/delivered/pending, any time.
  - The tracking page lives at `yourapp.com/?track=1` — if a customer opens it without a link they can still type in the order number and tracking code manually.
  - This uses a locked-down database function: it only ever returns one order's summary, and only if both the order number AND its private tracking code match — it can't be used to browse or guess other orders.

### From earlier versions
- Multiple line items per order; order value/price removed (orders track production, invoices carry price).
- Hourly production tracking on each order.
- Staff can see their own Payroll (present days, leaves, net pay) and generate their own payslip.
- Staff can submit expense claims (Food/Petrol/Transport/Other) with a receipt photo; admin reviews and marks Approved/Rejected/Reimbursed.



## What you get
- **Its own web address** you can bookmark and open from any browser/phone — no Claude needed
- **Real accounts** (Supabase Auth) — proper email + password login, not a shared password
- **Two roles**: Admin (everything) and Staff (invoices only)
- **Live sync** — if one manager updates an order, everyone else sees it update automatically
- **A free hosting plan is enough** for a business this size

Total setup time: about 15 minutes, and it's free on the plans below.

---

## Step 1 — Create your database (Supabase)

1. Go to [supabase.com](https://supabase.com) and sign up (free).
2. Click **New project**. Pick any name (e.g. `tp-textiles`), set a database password
   (save it somewhere), and choose a region close to India.
3. Once the project is ready, go to the **SQL Editor** (left sidebar).
4. Open the file `supabase/schema.sql` from this folder, copy **all** of it, paste it
   into the SQL Editor, and click **Run**. This creates all your tables and security rules.
5. Go to **Project Settings → API**. You'll need two values from this page in Step 3:
   - **Project URL**
   - **anon public** key

---

## Step 2 — Get the code running on your computer (optional but recommended first)

You'll need [Node.js](https://nodejs.org) installed (any recent version).

1. Unzip this project folder and open a terminal inside it.
2. Copy the environment file:
   ```
   cp .env.example .env
   ```
3. Open `.env` and paste in your Project URL and anon key from Step 1.
4. Install and run:
   ```
   npm install
   npm run dev
   ```
5. Open the link it prints (usually `http://localhost:5173`). You should see the login screen.

---

## Step 3 — Create your first (admin) account

1. On the login screen, click **Create account**, fill in your name, email, and a password.
2. By default every new account starts as **Staff**. To make yourself an **Admin**:
   - Go to your Supabase project → **Table Editor** → `profiles` table.
   - Find the row with your name/email, click into the `role` cell, change it from
     `user` to `admin`, and save.
3. Refresh the app and log in again — you'll now see all tabs (Employees, Orders,
   Attendance, Payroll, Sales Team, Invoices).

From here on, you (as admin) can create more accounts, or your managers/staff can
use **Create account** themselves and you promote the ones who need admin access the
same way.

---

## Step 4 — Put it on the internet with a real URL (Vercel)

1. Push this project to a GitHub repository (or use Vercel's "drag and drop deploy" —
   see below for the no-GitHub option).
2. Go to [vercel.com](https://vercel.com), sign up free, click **Add New → Project**,
   and import your repository.
3. When it asks for **Environment Variables**, add:
   - `VITE_SUPABASE_URL` = your Project URL
   - `VITE_SUPABASE_ANON_KEY` = your anon key
4. Click **Deploy**. In about a minute you'll get a live URL like
   `https://tp-textiles.vercel.app` — that's your permanent app address.

### No-GitHub option
If you don't want to use GitHub, you can install the Vercel CLI instead:
```
npm install -g vercel
vercel
```
Follow the prompts (it will ask you to log in and will detect the project automatically),
then run `vercel --prod` to publish. It will ask for the same two environment variables.

---

## Day-to-day use after this

- Bookmark your Vercel URL on every phone/computer that needs access.
- Each manager creates their own account (or you create it and share the password once).
- Only you (admin) can edit Employees, Orders, Attendance, Payroll, and Sales Team.
- Both admin and staff can create and print invoices.
- Data is safe permanently in Supabase — closing the browser, restarting your phone,
  or anything happening to this Claude conversation has no effect on it.

## Costs
- Supabase free tier: enough for a business your size (up to 500MB database, 50,000
  monthly active users).
- Vercel free tier: enough for this kind of internal tool.
- You can run this forever at ₹0/month unless your usage grows dramatically.

## If something breaks
- **Blank page / login doesn't load**: double check `.env` (or Vercel's environment
  variables) have the correct Supabase URL and anon key, then redeploy.
- **"row-level security" errors when saving**: means you're logged in as Staff and
  trying to do something admin-only (e.g. add an employee) — expected behavior.
- **Can't log in as admin**: check the `profiles` table in Supabase to confirm your
  role is set to `admin`, not `user`.


## v24 changes
- Cutting: T-shirt sizes 20-44 and pant/nicker sizes 18-44 added (stored as `T-24` / `P-24`).
- Attendance: self check-in/out now shows (times trimmed, realtime enabled, check-out location shown). Needs **migration_29.sql**.
- Inventory module (machines, fabric, threads/elastic/accessories). Needs **migration_29.sql**.
- Output module: approved cutting vs stitched pieces, green when equal, red when not.

## v25 changes (needs migration_30.sql)
- PM has full write access in Orders (orders, progress, deliveries, agreements).
- Cutting: Chudidhar, Short, Shirt, Coat, Skirt, Track Pant, Frock (18-44) added; fabric must be picked from Inventory and the kg/m used is deducted on submit (returned if the entry is rejected).
- Inventory: spare parts + purchase details for machines that are Under repair / Not working; fabric usage history.
- User Management: Admin-only delete account. Login: Forgot password + set-new-password screen.
- Approved leave is marked Leave in Attendance. Payroll pays every Sunday by default.
- Finance -> Purchase Requests: needs GM + one Admin approval, then adds an expenditure to the chosen order/investor. GM and PM can open Finance (this sub-tab only).

## v26 changes (needs migration_31.sql, after migration_30)
- Purchase requests now run through: payment to vendor -> vendor invoice (file upload) -> dispatch / tracking -> goods received, which adds stock to Inventory (fabric, accessories, machines, spare parts).

## v27 changes (needs migration_32.sql, after migration_31)
- New role **Quality Manager** and a **Quality** tab: 12-point inspection checklist (stitched count vs cut count, design, colour, print vs sample, measurements, stitching, etc.). Approval makes the order "Ready for shipping"; orders can't be marked Shipped or have deliveries logged until approved.
- Also fixes inviting GM / PM / TL / Cutting Master / Sales from User Management (the invitation table only allowed admin / HR / staff).

## v29 changes (needs migration_33.sql, after migration_32; then run `npm install` for the new packages)
- Insights tab: Daily report, "Why did output change?" analysis, Operation log.
- Finance -> Quarterly Report: revenue, expenditure, profit/loss %, per-order profit/loss, charts.
- Every report downloads as PDF, PowerPoint or Excel (new packages: jspdf, jspdf-autotable, pptxgenjs, exceljs).

## v30 changes (needs migration_34.sql, after migration_33)
- Marking a salary **Paid** in Payroll now posts an expenditure (category **Salary**, dated the day it was marked paid, one line per employee per month). Marking it back to Pending removes it. Editing bonus/deductions on a paid row updates the amount.
- Salary lines show "from Payroll" in Finance -> Expenditures (change them in Payroll).
- Quarterly Report counts paid salaries from expenditures and estimates only months with no salary recorded.
- Salaries already marked Paid before this update are not posted; toggle them to Pending and back to Paid once.

## v31 changes (needs migration_35.sql, after migration_34)
- Leave: GM and PM see and approve every request (not their own); TL approves people who report to them; HR/Admin approve all. Nobody can approve their own leave (only the Admin login can). Anyone can raise a request from Leave Requests.
- Check-in / check-out: GM, PM, TL and HR use **My Attendance**. It needs the login linked to an employee record; the migration links these logins automatically when the name matches exactly, and lists any it couldn't.
- Insights -> Daily report: tap "Not working" for names grouped as Leave / Absent / Not marked; filter the attendance list by Present, Half Day, Leave, Absent, Not marked or Not working.

## v32 changes (needs migration_36.sql, after migration_35)
- Sales Team -> **Vendors**: vendor name, supplier type (Fabric, Machines, Accessories, Elastic, Threads... or your own), contact person, designation, contact number, address, email, GSTIN, notes. Search and filter by type; tap the number to call.
- Sales Team -> **Advances** (Admin/HR): record cash given to an employee for Travel / Marketing / Purchase (optionally for an order). Shows given, spent, returned and what is left; Settle closes an advance.
- Expense claims: staff choose **My own money** or **Company advance** (and which advance). Advance bills cannot exceed what is left. Own-money bills are reimbursed as before; advance bills need no reimbursement. Both post to Finance -> Expenditures (own money when reimbursed, advance when approved); the advance itself is not counted as an expense.

## v33 changes (needs migration_37.sql, after migration_36)
- Payroll has a **Funded by** investor per employee row and a "Fund salaries from..." default at the top. The chosen investor is saved on the Salary expenditure in Finance (and shows in Investors -> purchases attributed to them). Changing the investor on an already-paid row updates the expenditure.

## v34 changes (needs migration_38.sql, after migration_37; no new packages)
- **Daily report** now lists, for each order worked on that day: pieces, number of people, who worked, and labour cost (Admin/HR only). Orders past their due date show in red with days late, plus a red "running past due date" panel. People come from Orders -> Manpower assignments and the Operation log.
- **Late orders need an RCA**: an order past its due date cannot be set to Completed/Shipped until the delay RCA (reasons: under-estimated, fabric delay, sample approval delay, customer delay, rework, other; days lost; root cause; lessons learned) is saved. Enforced in the database too. Orders list shows red overdue cards.
- **Customer agreement link** (send icon on an order): customer opens a no-login page, reviews items/rates/terms and taps I agree / I disagree. Status, name, time and comment appear on the order.
- **Customer feedback link** (star icon, once Completed/Shipped): ratings for fabric, stitching, size matching, durability, pricing, design and colour matching, packing, communication, overall, plus delivery timing, reorder intent and problems. Results show on the order and in Insights -> Feedback & delays, together with all RCAs.

## v35 changes (needs migration_39.sql, after migration_38; no new packages)
- **Access**: Invoices and the financial tables (investors, loans, payments, order costing) are now Admin only. HR sees only Expenditures and Purchase Requests inside Finance (Payroll stays with HR). GM loses Invoices. Inventory is view-only for GM, PM and TL (Admin/HR edit).
- **Orders -> Completed tab**: Completed and Shipped orders move out of the Active list.
- **Invoices**: Paid and Balance per invoice from payments logged for the order (oldest invoice first); fully covered = Paid automatically. Finance -> Payments shows Invoiced / Received / Balance.
- **Hourly progress** needs people allocated to the order for that date; otherwise a popup asks you to allocate first.
- **Employees**: no attendance for 30 days -> Inactive tab; Admin/HR can Make active. Inactive people are left out of attendance, payroll, manpower lists.
- **My Attendance**: reminder popup when yesterday has a check-in but no check-out.
- **Actual order cost** (Admin): fabric used x inventory price + trims issued from Inventory x unit price + order-tagged expenditures (incl. Transport) + manpower. Inventory has price fields and "Issue to order".

## v36 — modules regrouped, CRM lead-to-commission, Reports & Analytics

**Run `supabase/migration_40.sql` (after migration_39). Push the code. No `npm install` needed.**

Navigation is now grouped into modules, each with sub-tabs filtered by role:

| Module | Sub-tabs |
|---|---|
| Orders | Active / Completed, with search, month filter and date sort |
| Production Management | Cutting (Pending review / Approved & Rejected), Output, Quality |
| HR & Workforce | Employees (search by name or Emp #), Attendance, My Attendance, Leave Requests, Payroll |
| CRM & Sales | Leads, Sales Orders, Commission, Targets & Expenses (My Expenses), Customers, Vendors |
| Inventory & Procurement | (the former Inventory) |
| Finance & Accounts | Overview, Investors, Expenditures, Invoices (Unpaid / Paid, with search), Payments, Order Profitability, Loans, Purchase Requests, Advances |
| Reports & Analytics | Business Overview, Sales & CRM, Production, Quality, HR/Attendance/Payroll, Inventory & Procurement, Finance & Profitability, Delivery & Fulfilment, Quarterly / Half-yearly / Yearly, Insights |

**CRM flow:** Lead (New → Contacted → Interested → Quotation Sent → Won / Lost) → visits and follow-ups
(call / WhatsApp / email / meeting / quotation logs, overdue follow-up reminders) → "Order confirmed — convert" creates
the customer and a linked sales order (Not Started, appears in Orders) → Sales Orders tab tracks confirmation,
production, delivery, invoice and payment → Commission.

**Commission rule (Commission → Rules, Admin):** a salesperson's orders in the period are combined; when the combined value
exceeds ₹5,00,000 every order in that period earns 1% of its value (3 × ₹2 lakh = ₹6 lakh → ₹6,000).
Defaults: calendar month, only executed orders (Completed / Shipped). Both can be changed. One commission row per order,
so nothing can be paid twice. Pending → Approved → Paid; marking Paid posts to Expenditures (category Commission).
Approved / Paid rows never change when rules change.

Existing orders can be linked to a salesperson and an order value from Orders → edit (Admin / GM / PM).
HR has no access to order values or commission (financial data).

## v37 — Finance login, module regrouping, KPI dashboard and Phase 3 analytics

**Run `supabase/migration_41.sql`** (after migration_40). No `npm install` needed.

- **Finance user type.** Create the user in User Management with role *Finance*. Finance sees Dashboard, HR & Workforce
  self-service tabs (My Attendance, Leave, Payroll), Finance & Accounts (Overview, Investors, Expenditures, Invoices,
  Payments, Order Profitability, Loans, Advances) and the financial reports. No Purchase Requests, CRM or payroll admin.
  Commission *rules* stay Admin-only.
- **Purchase Requests** moved from Finance & Accounts to Inventory & Procurement (Admin/HR/GM/PM). GM/PM no longer have a
  Finance tab; HR keeps Finance → Expenditures + Advances.
- **Orders** moved into Production Management (Orders, Cutting, Output, Quality).
- **Reports & Analytics → KPI Dashboard:** employee productivity, quality defects, fabric wastage, inventory ageing,
  lead conversion, commission.
- **Phase 3 reports:** Profit Trends (moving average + 3-month projection), Production Forecast (4-week output forecast and
  projected finish date of each open order), Customer Profitability, Cost Variance (cost sheet vs actual), Delivery
  Performance (on-time %, days late, causes), Management Presentation (executive deck, PowerPoint / PDF).
  Forecasts are simple trend projections, not guarantees.

## v38 — access changes, purchase approval chain, lead-to-order flow, best performer

**Run `supabase/migration_42.sql`** (after migration_41). No `npm install` needed.

- **Fix:** linking an order to a salesperson failed with "DELETE requires a WHERE clause" (a delete inside the commission
  refresh). Fixed in migration_42.
- **Access:** HR → HR & Workforce + Inventory & Procurement (full). GM / PM → Production Management + Inventory &
  Procurement (+ their own HR self-service tabs). Sales → CRM & Sales. Finance → Finance & Accounts, Advances (HR tab),
  Purchase Requests (approval only) and financial reports. User Management is Admin-only. This is enforced in the
  menus; database permissions for HR are unchanged.
- **Moves:** Advances → HR & Workforce; Planner → Production Management.
- **Purchase requests:** approval order is GM → Finance → Admin; the expenditure is created after the third approval.
- **Leads:** table view (date, organisation, contact person, designation, contact number, salesperson, address), a
  "Move to next stage" button, and "Convert to order" once the lead is Interested. Convert creates the order in
  Production Management → Orders with the next order number and sets the lead to *Order Created*. Send the agreement
  from Orders (or from the lead); when the customer agrees, the lead becomes *Won* and the order appears in Sales Orders.
- **Floor display:** from 5 PM IST shows the best performer of the day (most pieces logged in Output).

## v39
- Operation Log moved from Reports → Insights into Production Management (Admin, GM, PM, TL).
- Team Leader no longer sees Inventory & Procurement or Reports & Analytics (Finance & Accounts was already Admin/Finance only). No migration needed.

## v40
- My Expenses moved from CRM & Sales to HR & Workforce (everyone except Admin); the plain Staff role no longer has the CRM & Sales module.
- Sub-module tabs are navy buttons (same navy as the header, white text, amber underline on the active one); every data table header row is navy with white letters (styles are in index.html). No migration needed.

## v41 — AI Factory Manager

**Run `supabase/migration_43.sql`** (after migration_42), then add these environment variables in Vercel → Settings →
Environment Variables and redeploy:

| Variable | Needed for |
|---|---|
| `ANTHROPIC_API_KEY` | everything AI (get one at console.anthropic.com). Optional `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`) |
| `SUPABASE_SERVICE_ROLE_KEY` | scheduled reports and WhatsApp (Supabase → Project Settings → API). Never put this in a `VITE_` variable |
| `CRON_SECRET` | any long random string; protects `/api/cron` |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | WhatsApp (optional) |

`SUPABASE_URL` / `SUPABASE_ANON_KEY` are taken from your existing `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.

- **AI Factory Manager** (Admin, GM, PM): *Ask AI* (Management, Production, HR & Attendance, Cutting, Quality, Inventory
  agents; Finance and Sales agents for Admin), *Daily Factory Report* (sections A-F, downloadable as PDF / PowerPoint /
  Excel, F = AI recommendations on demand), *Scheduled Reports*, and *WhatsApp* (Admin: authorised numbers).
- In the app the agent reads data as the signed-in user, so database permissions apply. GM / PM never get finance,
  sales or commission data.
- **Schedule** (`vercel.json`, India time): 9:00 AM priorities and shortages, 1:00 PM orders at risk, 5:30 PM daily
  report, Saturday 6:00 PM weekly comparison, last day of month 7:00 PM monthly financials (Admin only). Vercel's free
  (Hobby) plan runs each job once a day within about an hour of the set time.
- **WhatsApp:** in Meta for Developers set the webhook to `https://<your-site>/api/whatsapp` with your verify token,
  subscribe to *messages*, then add numbers under AI Factory Manager → WhatsApp.
- Sub-module tab bars now use the same navy toolbar style as the main header.

## v47 — cutting review, dispatch approval, QC role, module access (needs migration_44.sql, after migration_43)
- **Cutting**: sub-tabs Pending review / Approved / Rejected. PM, GM, Admin and HR can *Reject & send back* (reason required) from Pending or Approved; fabric returns to inventory. The cutting master sees the reason and uses *Edit & resend* (re-deducts fabric, back to Pending). *Delete* restores any fabric still deducted: Admin/HR/GM/PM delete any entry, a cutting master only their own un-approved entry. An entry with stitching already logged cannot be rejected.
- **Dispatch approval**: when quality approves an order it appears in Quality → *Dispatch approval*: Production Manager first, then General Manager (Admin can act at either step). A rejection (reason required) sends the order back to quality; re-approval restarts at the PM. *Shipped* needs quality + dispatch approval; deliveries are also blocked until then.
- **Order lifecycle**: ... Ironing → Shipped → Completed. Shipped orders stay in Orders → Active (in transit). *Mark delivered* moves them to Completed; Completed is only reachable from Shipped. Existing Shipped/Completed orders are backfilled as dispatch-approved; orders already passed by quality wait for the PM.
- **QC user**: new role "QC (Quality Team)" sees only Production Management → Quality and can inspect orders. Assign it in User Management (role list or invitation).
- **Module access** (Admin only): User Management → *Module access* next to a user grants extra modules on top of their role. It controls the menu; what the person can read or change inside a module is still limited by their role's database permissions, and approvals stay with the approving roles. Stored in `user_module_access` (only the Admin can write).

## v48 — stitching history (needs migration_45.sql, after migration_44)
Cutting → Approved → **Add stitching done** now records pieces per size for a chosen date and adds them to the earlier days (it no longer overwrites the total). **Stitching history** on each card lists every day with the sizes, pieces, who logged it and a running total / remaining. A mistaken day can be removed (PM/GM/Admin/HR) and the totals recalculate. A size cannot go above its cut quantity, and future dates are refused. Totals logged before this version are kept as one opening row. Reports and the quality count check still read the running total.

## v49 — role-based Telugu offer letters, duplicate expenditures, alerts (needs migration_46.sql, after migration_45)
- **Offer letters**: Employees → offer letter now has an "Offer letter type" (auto-picked from the designation, editable): Operator/Staff, General Manager, Production Manager, Sales Manager, HR, Team Lead, Finance/Accountant. Manager and office letters list the role duties (Part A) then the common terms (Part B: salary, probation, shift, leave, company property, confidentiality, conduct, notice period, termination, false information, transfer, statutory benefits). The theft wording appears only in the Operator/Staff letter. Every letter has the yearly performance-based increment clause and the notice-period clause (leaving without serving the notice period: the last month's salary and benefits are not processed). Duties text: `src/lib/offerLetterContent.js`.
- **Duplicate expenditures** (Finance → Expenditures): exact duplicates (same date, category, vendor, item, amount) and possible duplicates (same vendor and amount within 3 days) are highlighted red with a banner and a "show only these" filter. Finance and Admin click **Not a duplicate** to validate an entry; it is stamped Verified and the matching entries stop being flagged. Editing amount, date, vendor, item or category asks for review again.
- **Alerts & escalations** (Dashboard, red scrolling bar for Production Manager, General Manager and Admin): delivery date at risk or passed, output below the pro-rated daily target, fabric or accessories insufficient, quality defects above the approved limit, machine breakdown while orders are in production, actual order cost above the approved estimate. Alerts are computed live by `factory_alerts()`, clear by themselves once fixed, and show ESCALATED after they stay open (24 h by default). The Admin sets the limits from "Alert limits". The approved cost estimate is entered per order in Finance → Order P&L.

## v50
- Offer letters: removed all theft wording from the Operator/Staff letter (material misuse, conduct and termination clauses). No letter type mentions theft now. No database change; migration_46 is still the latest.
- **Progress History** (Production Management → Progress History, new tab): one row per order per day with Date, Order number, Order name (customer name) and Pieces stitched, built from the hourly progress in Orders. A day appears only if pieces were logged for that order. Click a row for the hour-wise and item-wise breakdown. Filters: date range, order, search; total at the bottom. Visible to admin, gm, pm, tl, quality_manager (same as Output). No database change.

## v52
Run `supabase/migration_47.sql` (after 44, 45, 46). Safe to re-run.
- **Production Manager**: full access to every Production Management tab, including logging cutting counts and inspecting quality (the database helpers `is_cutting_or_admin` / `is_quality_or_admin` now include `pm`).
- **Rejected by Customer**: new order status between Shipped and Completed. Only Admin, PM and GM can set it (reason required, only from Shipped), via `set_customer_rejection`; `resolve_customer_rejection` moves it back to Shipped (goods sent again) or on to Completed. The order card shows the customer's reason. Rejected orders are treated like shipped ones in the alerts, planner, floor display and reports.
- **Customer dispatch link** (`/?delivery=1&order=…&code=…`): Orders → Deliveries now has a "Send the dispatch count to the customer" panel (copy link / WhatsApp message with the pending counts). The customer sees ordered, dispatched, accepted, rejected and yet-to-dispatch counts, the delivery history, payments received and invoices, and answers each dispatch: accept all, or accept some pieces and give the reason for the rest (reason and name required). Staff see the answers per dispatch; Admin/PM/GM can reset an answer. A customer answer can only be written from the link (trigger-guarded) and the dispatch quantity is locked once answered.
- **Garment Design & Size Master** (Production Management → Orders → third tab): 56 garment types seeded from the supplied list (dress types, medical, aprons and laboratory, industrial and safety, professional uniforms) with models, starting/ending size and size lists, plus the common size chart and the suggested size systems. Admin/HR/GM/PM add garments, models and custom sizes (number ranges, letter ranges, kids sizes, free names); everyone with Orders access can view.
- **Order items link to a garment** (optional garment type + model on each item). **Log cutting count** then shows only the garments in the selected order (a checkbox shows all). Orders created earlier are matched by item name where possible, otherwise the full list is shown.
- **Knicker and Pant are separate** size charts; Knicker runs 9 to 26 (every number). Cutting counts are saved as `CODE-size` (e.g. `KNICKER-12`); the code of a garment is fixed once created.

## v53 — Partial dispatch approvals

Run `supabase/migration_48.sql` after migration_47 (order: 44 → 45 → 46 → 47 → 48).

Orders are often dispatched in parts, so quality checks and approval can now be done per **partial dispatch (lot)** instead of only for the whole order.

**Flow:** Request lot → **Pending QC** → **Pending PM** → **Pending GM** → **Approved for dispatch** (or **Rejected**, with stage and reason).

- Request: Admin / HR / GM / PM / TL, from Orders → Deliveries → "Request partial dispatch". Only stitched pieces can be put in a lot (min of made and ordered, less pieces already in other open/approved lots).
- QC decision: Quality Manager / QC / PM / Admin. Defective pieces block approval.
- Dispatch approval: PM at Pending PM, GM at Pending GM (Admin either).
- Lots appear in Quality → "Partial dispatches" filter and in the order's Deliveries window.
- Deliveries can be logged against an approved lot, capped at that lot's quantity per item. The whole-order approval path is unchanged.
- Partial dispatches do not change the order status; Shipped still needs full approval.

## v54 — Size master in Cutting, customer tracking tools, per-item size ranges

No new migration (item size ranges are stored inside the order's items).

- **Garment Design & Size Master** moved from Orders to the **Cutting** sub-module (last tab).
- **Customer tracking page:** three buttons right under "Check status" — *View dispatches*, *Confirm what you received*, *See payments*. They activate once the order number and tracking code are typed. Each opens the dispatch page on that tab, which also has a tab bar to switch between them.
- **Back to order tracking** button at the top and bottom of the dispatch page.
- **Order create/edit:** each item can define a size range — Numbers (e.g. 9 to 46), Letters (XS to 5XL), or Custom (e.g. `9-16, 20, 22, Free`). In Log cutting count, choosing that item shows its own size range first.

## v55 — Invoices: dispatch batches, payments, negative balance

No migration.

- **Negative balance:** an invoice that has received more than its total now shows the negative amount (e.g. `-₹10,000`, status "Paid (excess)") instead of 0. Extra money stays on the order's latest invoice. `fmtMoney` shows negatives as `-₹…` everywhere.
- **New / edit invoice linked to an order:** lists every dispatch (Dispatch 1, 2 … with date, item, qty) and every payment (Advance, Payment 2 …). Tick the dispatch batch(es) this invoice covers and click *Use ticked dispatches as the invoice lines* (enter the prices). The advance auto-fill excludes payments already counted against the order's other invoices, so batch 2 doesn't double-count batch 1's payments.
- **Printed invoice:** adds DISPATCH DETAILS and PAYMENT DETAILS (whole order) tables; shows "Excess Received (credit)" when the balance is negative.

## v56 — Order Assignment, planned-day dashboard, day-end report

Run `supabase/migration_49.sql` after migration_48 (also enable the **pg_cron** extension in Supabase → Database → Extensions if you want the 6 PM report to be created even when nobody has the app open; the migration schedules it at 18:00 IST).

- **Production Management → Order Assignment** (Admin, GM, PM; Team Leads see their own work).
  - GM/Admin assign a priority order (Top / High / Normal / Low, date, target) → it waits for the **Production Manager**, who accepts it or changes priority/date with a reason. Every change is logged (History).
  - **Plan the day:** the PM ticks the orders to run on a day, with priority, target and Team Lead.
  - PM/GM/Admin assign a **Team Lead**; the Team Lead accepts (or declines with a reason), starts, and marks completed with pieces made. Moving the date asks the Team Lead to accept again. Unfinished work from earlier days shows as "Carried over" with *Move to today*.
- **Dashboard:** Today's production progress now shows only the orders planned for today (in priority order). New **Team Leaders — today's work** table (Team Leader, Order, Items, Total output). Unpaid / overdue invoice cards removed.
- **Day-end report** (Dashboard): Production, Cutting and Sales messages with **Copy for WhatsApp**. Admin/GM/PM can generate/regenerate; everyone else can read and copy. Created automatically at 6 PM (pg_cron) or the first time a manager opens the dashboard after 6 PM.
- Team Leads must be linked to their employee record (User Management) to see their assignments.

## v57 — Several Team Leads per order, correct output credit, hierarchy table, Ironing role

Run `supabase/migration_50.sql` after migration_49.

- **One order, several Team Leads:** in *New assignment* and *Plan the day*, tick more than one Team Lead (target is shared equally). On any assignment, *+ Add another Team Lead* adds a sibling for the same order/item/day.
- **Who gets the pieces** (database function `assignment_outputs`, used by the dashboard, Order Assignment and the day report):
  1. an assignment for the exact item beats a whole-order assignment (whole order → Team Lead A, one item → Team Lead B: that item counts for B, everything else for A);
  2. if several Team Leads share the same level, a line logged by one of them (updated_by = their name) goes to that Team Lead;
  3. otherwise it is shared by team size — people in Manpower for that order/day who report to each Team Lead (Employees → Reports to);
  4. with no team information, equal shares.
- **Dashboard:** *Today's production progress* is now a table (Production Manager, Order, Item, Priority, Self assigned / Assigned by GM / Admin, Start, End, Output). *Teams working today* shows General Manager; Production Manager · HR · Sales Manager; each Team Lead with their operators; Cutting, QC and Ironing teams — name, role and Present / Absent for everyone. The bottom *Orders in progress* list was removed.
- **Ironing role:** new login role *Ironing* (set it in User Management) and employee role *Ironing*. Ironing employees count as operators in the day report.
- Teams are built from *Reports to* in Employees; Sales Manager column lists people with the Sales login.

## v58 — Sales Manager role

Run `supabase/migration_51.sql` after migration_50, then set the person's role to **Sales Manager** in User Management.

- Sees CRM & Sales: all Leads, Sales Orders (with values), Commission (every salesperson), Customers, Vendors, and the Sales & CRM report; can add/edit leads, customers, visits and vendors.
- Does not get Targets & Expenses (stays Admin / GM / PM) or any production, HR-admin or finance access.
- Dashboard: shown in the management row as *Sales Manager*, and the Sales team column lists the manager plus everyone with the Sales employee role.

## v59 — Roles, departments and names from the Employee record

Run `supabase/migration_52.sql` after 51 (order: 44 → 45 → … → 52), then redeploy.

- **Names come from the employee Role.** Production Manager, General Manager, HR, Sales Manager, Team Leads etc. shown on the dashboard (plan table, TL table, Teams Working Today) are the employees with that Role in HR & Workforce → Employees; login names are only a fallback.
- **Employees → Role list:** General Manager, Production Manager, Team Lead, Operator, Cutting Master, Cutter, Sales Manager, Sales Executive, HR Manager, HR Executive, Accountant, Digital Marketing Manager, Digital Marketing Executive, Quality Manager, Quality Executive, Ironing. ("Operator" was added for production workers.)
- **Department list:** Production, Ironing & Packing, Cutting, Sales, Management, Staff, Information Technology, Finance, HR. Choosing a role suggests its department.
- **New login role `cutting`** (Cutter) — can use the Cutting module like the Cutting Master.
- **Dashboard chart:** General Manager → "Management Team" (Production Manager | HR | Sales Manager) → under the Production Manager: Team Lead teams (by *Reports to*), Quality team and Ironing team → "HR, Sales & Cutting Teams — reports to the General Manager" → other staff by department.
- Migration maps old roles/departments to the new lists automatically.

## v60 — Even size ranges, damaged pieces

Run `supabase/migration_53.sql` after 52 (order: 44 → … → 53), then redeploy.

- **Even sizes only.** A numeric size range on an order item (create or edit order) lists even sizes only: 10 to 40 → 10, 12, 14 … 40. A start/end that is odd is moved inward (9 to 41 → 10 to 40). Ranges typed in "Custom" (e.g. 10-16) follow the same rule; single entries you type (e.g. 15, Free) are kept as typed. The Cutting count form shows the same even sizes.
- **Cutting → Damaged pieces** (new sub-tab). "Add damaged pieces": choose order, item, **During cutting** or **During stitching**, date, and the damaged pieces per size (+ optional note). The list shows totals for each stage; each approved cutting card shows the item's damage so far.
- Who can add: Production Manager, Team Lead, General Manager, Admin/HR; the Cutting Master and Cutters can add "during cutting" only. Team Leads now see the Cutting tab (view + damaged pieces only). Remove: PM/GM/Admin or the person who logged it.
- Damaged pieces are recorded separately and do not change the cutting or stitching counts.

## v61 — Salesperson on existing orders, per-piece actual cost, leftover fabric

No new migration (run 44 → 53 if you haven't). Redeploy only.

- **Assign a salesperson to any order:** Orders → Edit order → Salesperson. The list is every active employee whose Role is Sales Manager or Sales Executive, or whose Department is Sales. (The old list looked only for the role "Sales", which migration 52 renamed to "Sales Executive", so it was empty.)
- **Actual cost (Finance → Order Profitability → Actual cost, or the calculator icon in Orders):**
  - **Cost of what was used** = fabric used in cutting × Inventory price per kg/metre + trims issued + other expenses tagged to the order + labour.
  - **Cost per piece** = that total ÷ pieces made (stitched); if nothing is stitched yet, pieces cut. A per-piece table splits it into fabric / trims / other / labour, plus fabric used per piece cut.
  - **Actual cost so far — as bought** = the same figure as the Order Profitability card (raw-material purchases tagged to the order + labour + overhead). Unchanged.
  - **Leftover fabric:** bought − used = leftover. Only the fabric used is charged to the order; leftover stays in Inventory as stock (not a loss). When it is cut for another order, that order is charged at the Inventory weighted-average price, and the first order's cost does not change. Purchases count as company spending when bought; per-order cost counts when used.
  - Profit is shown on both bases when both are available. Damaged pieces (Cutting → Damaged pieces) are listed; their cost is carried by the good pieces.

## v62 — Cutting Master can add items / size ranges to an order

Run `supabase/migration_54.sql` after 53 (order 44 → … → 54), then redeploy.

- **Cutting → "Add item / size range to an order"** (Cutting Master, Cutters, and PM/GM/Admin). Pick the order; either add a **new item** (name, optional quantity, size range) or add a **size range to an existing item that has none**. Items that already have a range cannot be changed here, and finished/shipped/rejected orders are locked.
- The Cutting Master still has **no access to the Orders module**; the change goes through a restricted function (`cutting_add_item`).
- **Orders** shows those items with an "added by Cutting Master <name>" tag (and "sizes added by …" when only the range was added), also in Edit order. Editing the order keeps the tag.

## v63 — Actual cost: pieces made now match Order progress

No migration; redeploy only. In Actual cost, "pieces made" (and so the cost per piece) used the stitching log in Cutting, which can be lower than the real output. It now uses the same total as Order progress (the sum of all hourly/daily output entries for the order). Only if nothing is recorded in Order progress does it fall back to the stitching log, then to pieces cut. The cost screen says which count it used.

## v64 — Fixed monthly salary, leave types & balances, Measurements module

Run `supabase/migration_55.sql` and `supabase/migration_56.sql` after 54 (order 44 → … → 56), then redeploy.

**Salary and present days (no migration needed for this part)**
- Salary is a fixed amount per month. Net pay = base salary × (days present + paid leave) ÷ working days + bonus − deductions. Working days = the Mon–Sat days of the month, so full attendance pays the same base salary in a 28-, 29-, 30- or 31-day month. Sundays are paid and are **not** counted as present days (Attendance, Payroll, My Payroll and the payslip all show "present / working days").
- Migration 55 stops approved leave from writing "Leave" onto Sundays and deletes the Sunday "Leave" rows already there (this was inflating the leave counts).

**Leave types and balances (migration 55)**
- Leave types: Casual 7, Earned 16, Sick 10 per calendar year (table `leave_entitlements`; Admin can edit the numbers there). Employees choose the type when raising a request and see the balance on the Leave Requests page. Requests count working days only (Sundays excluded) and are refused when the balance is not enough (pending requests are reserved). Approved leave is paid leave. Existing requests become Casual leave.

**Measurements (migration 56; top-level module "Measurements")**
- Schools → students (name, class, section, roll no) → per-garment **size** and measurements (Shirt / T-Shirt: length, shoulder, chest; Pant / Short / Skirt: waist, length; Coat; add your own garments with "Garments & measurements").
- **Import Excel / CSV**: columns are recognised from their headings and can be corrected before importing; the same file can be imported again to update sizes without creating duplicates. "Blank template" downloads the layout.
- **Scan paper sheets**: photos are read by Claude (needs `ANTHROPIC_API_KEY` on Vercel, as for the AI manager) and shown as a draft to correct before saving.
- Filter by class, section, garment and size ("32 pants in class 6"), with the count shown; **Size count** tab shows students per size and a class × size table. Export Excel.
- Access: Admin, HR, GM, PM, TL, Cutting Master, Cutters, Sales Manager, Sales (delete: Admin, HR, GM, PM, Cutting Master, Sales Manager).

## v65 — Measurements moved under Production Management
- Measurements is now a tab inside **Production Management** (no longer a separate module). Sales Manager / Sales roles were added to the Production Management module so they can reach it.
- No more creating schools: **choose the Order first** (the school's uniform order), then add students / import Excel / CSV against that order.
- Run `supabase/migration_57.sql` (after 56): adds `order_id` to students. Students already linked to an order through an old school move across automatically; others are not carried over.
- **Photo scan is hidden** (it uses the paid Anthropic API). To enable later: add `ANTHROPIC_API_KEY` and `VITE_MEASUREMENT_SCAN=on` in Vercel env vars and redeploy.

## v66 — Attendance calendar in Payroll
- Payroll → each employee's **Leave / absent days** number is now a button that opens a month calendar: green = present, light green = half day, yellow = leave / absent, dashed yellow = nothing marked (counted absent), grey = Sunday. The dates they were away are listed under the calendar.
- The count is worked out from attendance: leave + absent + days (up to yesterday, from the joining date) with no attendance marked + half of each half-day. It no longer shows 0 for people who simply were not marked.
- Employees see the same calendar on their own Payroll tab. Pay is unchanged (only present + paid leave days are paid). No database change.

## v67 — Salary = monthly ÷ 30 per day; leave without pay
- Every month (28/29/30/31 days) one day's salary is **monthly ÷ 30** (₹25,000 → ₹833.33). Net = salary − per-day × unpaid days + bonus − deductions. One absent day → ₹24,166.67.
- Unpaid days: absent, days with no attendance marked, half a day for each half-day, leave without pay, and days before the joining date. Leave taken from the available balance (casual / earned / sick) and Sundays are never deducted.
- New leave type **Leave without pay** (no balance check). When approved it is written to Attendance as "Unpaid Leave" (can also be marked by hand) and deducted. The payslip shows "Unpaid days: n × ₹x" as a deduction line.
- Run `supabase/migration_58.sql` (after 57).

## v68 — Measurements, agreement and feedback on the customer tracking link
- The tracking page (`/?track=1&order=…&code=…`) now has six buttons: View dispatches, Confirm what you received, See payments, **Measurements**, **Order agreement**, **Give feedback**.
- **Measurements** opens the same page as dispatches / payments, with a tab listing the order's students (class, section, roll no) and each garment's size and measurements; the customer can search by name and filter by class. Read-only.
- In Orders, the agreement and feedback icons still open the status/answers, but the link they share is now the single tracking link (the old `?agree=` / `?feedback=` links keep working).
- Run `supabase/migration_59.sql` (after 58).

## v69 — Fix: blank Order agreement page
- The agreement page used a "Back to order tracking" link variable that was never defined, so it crashed (blank screen) as soon as the order loaded. Fixed; the feedback page also got the same back link. No database change.

## v70 — Earned leave per quarter + attendance bonus
- **Earned leave is 4 days a quarter** (Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec), no carry-over. Only the current quarter's balance is shown ("Earned leave (Oct–Dec)"). Each new quarter starts again at 4. A request must fall inside one quarter. Casual (7) and Sick (10) stay yearly.
- **Attendance bonus:** if an employee has no absent, leave (any kind), half-day or unmarked day in all three months of a quarter (and was employed from its first day), their 4 unused earned-leave days are paid as **4 × monthly salary ÷ 30** with the first month's salary of the next quarter (Jan, Apr, Jul, Oct). It shows under the employee's name in Payroll, in their own Payroll tab, on the payslip, and is included in net pay. It is worked out from attendance each time, so it is paid once with that month.
- Run `supabase/migration_60.sql` (after 59). The yearly Earned requests already in the system are not counted in the new quarterly balance.

## v71 — Casual leave earned monthly, earned leave not applied for, sick leave max 2 a month
- **Casual leave** is earned month by month: 7 days a year = 7 ÷ 12 ≈ 0.58 a month, counted from the joining month (or January) up to the current month (joined in March → 9 months = 5.25 days by November). The balance card shows "x earned so far (0.58 a month)" and requests are checked against what has been earned so far.
- **Earned leave can no longer be applied for.** It is gone from the request form (the database also refuses it). The card only explains that it is paid as the attendance bonus (v70) when a quarter has no leave or absence.
- **Sick leave:** at most 2 days in a month (counting approved + pending), one request per month, plus the yearly 10.
- Run `supabase/migration_61.sql` (after 60).

## v72 — Offer letter clauses + public holidays
**Offer letter (Telugu)**
- Clause 5: "continuous absence" is now defined — 3 consecutive working days without permission / information (Sundays and public holidays excluded). Notice procedure: written notice to the employee's phone / WhatsApp / address; the employee must report and give the reason in writing within 7 days; otherwise the company may treat it as abandonment and act under the law and company policy (illness / emergency with proof is a valid reason).
- Clause 10: Safety Rules now refers to a separate page, **Annexure B – Safety Rules** (10 rules + employee and company signature), printed on its own page. Clause 21 (acceptance) refers to Annexure A (salary) and Annexure B (safety). The salary annexure is now "Annexure A".
- Clause 12: the employee's own salary may be shared with labour inspectors / authorities; the restriction is on **other employees'** salary and personal details.
- Clause 16: no more "wages will not be processed" — the final settlement is determined after deducting any dues (advance / loan, unreturned company property, wages in lieu of unserved notice) as the law allows.
- PF / ESI: clause 20, the salary table note and the annexure now all say PF and ESI start from next year (date to be communicated); the annexure no longer shows "Applicable/Not applicable" based on the deduction amount.

**Public holidays**
- 25 Dec 2026 and the 2027 list are built in and stored in a new `holidays` table (`supabase/migration_62.sql`, run after 61). Public holidays show violet in the attendance calendar (Payroll), in the Attendance day banner, are not deducted, are not counted as leave days, and don't break the quarterly attendance bonus. Optional holidays (Bhogi, Ugadi, Varalakshmi Vratham) show with a violet outline only and are normal working days.
- Attendance → **Holidays** lists them; admin / HR / GM can add or remove dates.

## v73 — Salary hidden in the Employees module
- The Base salary column shows "₹ ••••••" for everyone. Click the eye next to a person to see that one salary (click again to hide; it hides itself after 30 seconds). The Edit form also hides the salary until you click Show; saving without showing keeps the existing value.
- Front-end only; no database change.

## v74 — Employee numbers TP001, TP002 …
- New employees get the next number in the form TP001, TP002 … (one after the highest TP number already used, so deleted numbers are never repeated). Existing EMP-xxx numbers are left as they are; edit them by hand if you want them changed. No database change.

## v75 — Fabric filters + Fabric Yield & Forecast report
- Inventory → Fabric: search box, colour, supplier and "Only available (in stock)" (on by default; untick to see finished fabric). It shows "Showing x of y fabrics" with the kg / m available in the list.
- Reports → **Fabric Yield & Forecast**: for each fabric, kg / m left, kg used, pieces cut, dresses made (stitched), fabric per dress and **how many more dresses the leftover fabric can make** (left ÷ average fabric one dress used so far). A second table does the same per fabric × garment. Filter by fabric or "only fabric in stock"; exports to PDF / PowerPoint / Excel. Rejected cutting entries are ignored (their fabric is returned). No database change.

## v102 — Customer student list (Excel import/export) + staff picker
Run `supabase/migration_76.sql` (adds `public_import_students`).
- Tracking link → **Measurements** tab: *Download blank template*, *Export student list*, *Import Excel* (Student Name, Class, Section, Roll Number). Preview, then upload; duplicates (same name/class/section/roll) are skipped. Customers can add students but never edit or delete.
- Customer view filters: student name, roll number, class, section.
- Staff **Measurements**: imported students appear under the order. New *Roll no* filter and a *Pick a student* dropdown that opens the measurement entry form.

## v103 — T-shirt spec options, Collar & Cuffs module, cutting search
Run `supabase/migration_77.sql` (tables `collar_cuff_items`, `collar_cuff_allocations` and functions `collar_cuff_save / adjust / delete / assign / release`).
- **Order spec (T-shirt):** separate *collar* and *cuff* tipping type (single/double) and colour; *sleeves (hands)* colour; *multi-colour body* (two or three colour blocks, each colour selectable); *T-shirt stripes* (colour, 1–3 lines, chest / sleeves / both). Sketch, swatches, job print and fabric requirement (one line per colour) all follow.
- **Inventory & Procurement → Collar & Cuffs:** separate *Collars* and *Cuffs* tabs; size dropdown 12–20; colour; no/single/double tipping with tipping colours; add / adjust stock; **Assign to order** (shows what the order spec asks for) and **Release**. Old "Collar & Cuffs" category removed from the general items form (existing rows still show).
- **Cutting:** search boxes on the order pickers (order no., customer, item) and on each fabric line (type, colour, GSM).

## v104 — Edit order agreement; payroll month carry-over fix
No migration needed.
- **Order agreement:** reopening it loads the details saved last time (address, contact, GST, rates, payment terms). Changing them and pressing *Save & view agreement* updates the same agreement (no duplicate); a warning shows if the customer was already sent / agreed.
- **Payroll:** switching month cleared nothing before, so the previous month's bonus / deductions stayed in the boxes and were saved into the new month on blur. Now month data is cleared on switch, stale loads are ignored, boxes are locked until the month has loaded, and a value is saved only if changed. Each row shows its breakdown (salary − days deducted + bonus − deductions) under Net pay.

## v105 — More fabric types and garments in the order spec
No migration needed (stored inside the existing order spec).
- **Fabric types:** Super poly, T815, Honeycomb, Spandex added (T-shirt, pant and other garments).
- **Add another garment** (Order spec → below Pant): Shorts, Skirt, Shirt — full sleeve, Shirt — half sleeve, Coat, Chudidhar, Safari, or **Custom type** (type any name). Each has quantity, fabric type (pick or type), GSM, colour, contrast colour, fabric per piece (m) and notes.
- **Pictures:** every garment gets a sketch in its colours. For a custom name the sketch follows the closest known shape (blazer → coat, apron → shirt, frock → skirt …; unknown → plain top) with the typed name under it; a real photo can also be added.
- Fabric (kg and m), buttons, zips, thread, labels and poly bags are added to the requirement & stock check and the purchase-request draft; the job card print shows each garment.

## v106 — Sizes and stripes for every added garment
No migration needed.
- Every garment added in the order spec (Shorts, Skirt, Shirt full/half, Coat, Chudidhar, Safari, Custom) now has a **Sizes** plan (range + single sizes, saved to the cutting plan like T-shirt/pant; the quantity then comes from the plan) and a **Striping** option: colour, 1–3 lines and where — bottoms (shorts, skirt, pant-like): side stripe each side or hem band; tops (shirts, coat, safari, chudidhar): across the chest, on the sleeves, or both.
- Stripes are drawn on the sketch, printed on the job card, and a stripe-tape line (metres) is added to the requirement and stock check.

## v107 — Agreed order value goes to the Sales Order
Run `supabase/migration_78.sql`.
- When the customer taps **I agree** on the agreement, the order value (sum of quantity × agreed rate for every item, **before GST**) is written to the Sales Order (`order_sales.order_value`, shown as "Order value" in the order's sales link, Leads and Commission) and to `orders.sales_order_value`. Orders with no sales record yet get one (salesperson can be linked later).
- If the agreement rates are edited after the customer agreed, the value is refreshed automatically.
- Orders already agreed are updated once when the migration runs. Items without a rate in the agreement count as ₹0.

## v108 — Job card / cutting sheet prints every item's sizes
No migration needed. The size-wise tables on the job card and cutting sheet now cover T-shirt, pant, **every added garment (shorts, skirt, shirt, coat, chudidhar, safari, custom)** and any other order item that has a size plan — each with Planned (and Cut so far / Balance on the cutting sheet).

## v109 — "Print job card" saves the spec first
No migration needed. The job card is printed from what is saved in the database, so sizes typed into the spec but not yet saved were missing from the print. *Print job card* now saves the spec (and size plans) first. (Includes v108: size tables for every garment.)

## v110 — Shorts (and other added garments) sizes now reach the job card
No migration needed. Sizes that the spec shows as a starting spread of the order item's size range (e.g. 13 and 14, 60 each) were not saved unless edited, so the job card had no plan to print. *Save spec* / *Print job card* now also saves every added garment's displayed size plan.


## v111 — leave policy & 2027 holidays (run supabase/migration_79.sql)
- Casual leave 7/yr (7/12 ≈ 0.58 a month from January), Sick 8/yr (max 2 a month). Neither carries forward.
- Earned leave: 1 day per 20 days worked (Present = 1, Half Day = 0.5), starting only once 180 days are worked in the calendar year, max 15 earned a year. It can now be applied for. The old quarterly attendance bonus is retired.
- Year end (Leave Requests → "Close year", HR/admin, from 1 Dec): EL balance up to 30 carries into January; above 30 is paid (monthly salary ÷ 30 a day) as "EL encashment" in the January payroll and payslip.
- Holidays (Attendance → Holidays): add, edit, delete, download template/export, upload Excel/CSV (date, name, public/optional). 2027 calendar seeded; Christmas 25 Dec 2027 is optional.

## v112 — fabric requirement showed 0 kg / "Available"
- Letter sizes (S, M, L, XL, 3XL, Free) were not understood, so a T-shirt order planned in letter sizes needed 0 kg and showed "Available". Letter sizes now map to chest (tee) / waist (pant) inches; "Free" = M.
- If sizes still can't be read, the line shows "Check sizes" (amber) instead of "Available". No migration.

## v113 — GSTIN lookup
- Typing a valid 15-character GSTIN (format + checksum verified in the app) fetches the registered name / address and fills the blank Name/Address fields: Customers, Vendors, Invoice customer, Business details. Order agreement shows the registered name under the box.
- Needs a one-time setup: `supabase functions deploy gst-lookup` and `supabase secrets set GST_API_KEY=<Appyflow key_secret>` (appyflow.in GST verification API). Without it the app still validates the number and says the lookup isn't set up.

## v114 — quotations from a lead; GST lookup switched off (run supabase/migration_80.sql)
- Sales → Leads → open a lead → **New quotation**: items (qty, rate), optional GST (none / CGST+SGST / IGST with per-item rates), validity date, terms, optional customer GSTIN. "Save draft" or "Save & mark sent" (logs a Quotation activity, so the lead moves to "Quotation Sent" and its quoted value updates). Print / Edit from the lead's Quotations list. Numbers QT-0001….
- "Convert to order" pre-fills the items and the order value (before GST) from the latest quotation.
- GSTIN boxes: format + checksum validation only, always optional. The paid name lookup is OFF; to enable later: deploy the gst-lookup function, set GST_API_KEY, and add `VITE_GST_LOOKUP=true` in Vercel, then redeploy.

## v115 — received materials on the dashboard
- "Materials received at factory" (dashboard and the received popup) now shows only the last 3 days (today and the two days before); older receipts drop off automatically. The purchase records themselves are untouched. No migration.

## v116 — report fixes, expense review, cutting merge choice (run supabase/migration_81.sql)
- Reports & analytics (Business overview, Finance, Profit trends, Customer profitability, Cost variance, Quarterly, Management presentation): proforma invoices are no longer counted in invoiced totals / receivables.
- Business overview: click **Expenses** or **Collections received** to see the detail: collections by customer and every payment (date, from whom, order, mode), expenses by category and every entry (item, vendor, notes).
- New report **Expense Review** (admin / finance): pick a month; compares every category with last month and the 3-month average, flags overspending in red, explains what moved (items / vendors), and lists cost-cutting suggestions (rule-based, plus savings if the category returned to its average).
- Cutting → "merge into one entry?" now has **Yes, merge** and **No, keep separate** (remembered; the entries stay as individual counts). Needs migration_81 (cutting_entries.keep_separate); until it runs, the choice is remembered on that device only.

## v117 — Expense Review failed for 30-day months ("2026-11-31 out of range"); month end is now the real last day. No migration.

## v118 — proforma invoices excluded everywhere (run supabase/migration_82.sql)
- Invoices page: a proforma no longer absorbs the order's payments (so real invoices show the right paid/balance), and By-order billed/paid totals skip proformas; "other invoices" in the invoice form skips them too.
- Customers: Invoiced / Balance exclude proformas.
- Database: sales_order_tracking() (invoiced, before-GST, invoice state) and commission_order_value() ignore proformas, so a proforma can't inflate Sales Orders or commission.

## v119 — Live Floor Monitor + KPI scorecard redesign (run supabase/migration_83.sql)
- **Floor Display** is now the "Live Floor Monitor": a card per production line (a team under its team lead) with RUNNING/STOPPED, pcs/hr, target, % bar and the team's present operators; a Recent Events panel (output logs, QC decisions, dispatches, below-target alerts); and Today / Yesterday / MTD / QC pass-rate tiles. Header shows "x/y operators online". Best performer shows after 5 PM.
- **Reports → KPI Dashboard** is now the Apparel Manufacturing KPI scorecard: Month and KPI Group (multi-select) filters, Total KPIs / MTD Target Meet / MTD Target Missed tiles, and the table (Actual vs Target MTD, PY MTD, CY vs PY, YTD). Targets are editable by admin / GM / PM (click a target; stored in kpi_targets). The previous charts moved to **KPI Analysis**.

## v120 — KPI dashboard recoloured to the app navy blue (header, filter boxes, table header). No migration.

## v121 — KPI dashboard graphs (no migration)
- Below the existing table: target-achievement gauge, production efficiency line, defect-rate bars, on-time delivery and attendance donuts, production output bars, open overdue orders, revenue vs expenses bars, a KPI summary table with status dots, and a 6-month defect-rate trend line with the target line.

## v122 — Floor monitor: today's pieces now show on the lines (no migration)
The "Today" total comes from hourly order production, which has no operator, while the line cards only counted Production → Output rows (per operator). Pieces not attributed to an operator are now shared across the lines by head-count (marked "shared"), and each line shows its Today pieces. Log in Production → Output for exact per-line numbers.
Also in v122: Floor monitor "Cutting team · today" panel — total pieces cut today (Submitted + Approved entries) with a breakdown by the person who submitted each cutting entry.
Also in v122: Floor monitor "Cutting team · today" panel — total pieces cut today (Submitted + Approved entries) with a breakdown by who submitted each cutting entry.

## v123 — Floor monitor teams, new roles, Ironing / Packaging / Printing / Kaja & Button (run migration_84.sql)
- New employee roles: **Mechanic**, **Purchase Manager**, **Packaging** (HR → Employees → Role).
- General Manager and Production Manager are not allocated to stitching (order resource allocation, Production → Output) and never form a line.
- Live Floor Monitor: lines are **L1, L2 … one per Team Lead**, with the lead's name under the label. One **Cutting team** card (Cutting Master + Cutters) with the total from the Cutting module (rejected entries excluded) — the separate cutting row is gone. **Ironing** and **Packaging** cards show the team, today's count, pcs/hr and an hourly bar chart. **Printing** and **Kaja & Button** cards show the person allocated for today and the count.
- Order → Progress now has tabs: Stitching | Ironing | Packaging | Printing | Kaja & Button, same hourly grid. The new stages are stored in `stage_output`, so stitching totals are not changed.
- HR / Admin / GM / PM allocate the person for Printing and Kaja & Button for a day (any role) from the Progress tab or the "Allocate person" button on the Floor Monitor card (`stage_crew`).

## v124 — Floor monitor fixes (no migration)
- Ironing / Packaging / Cutting cards list everyone on the team (role contains Iron / Pack, or department Ironing & Packing), not only those marked present today; people not marked present are dimmed.
- Team Lead names (and the Cutting Master) are bold green. The "Target · Today" line is bold: green when the line's pcs/hr meets the target, red when it does not.

## v125 — Sales Manager assigns orders, commission % on the lead, Telugu quality printouts, Admin approvals (run migration_85.sql)
- **Sales Manager** can assign an order to a salesperson: CRM & Sales → Sales Orders → "Assign order to salesperson" (order, salesperson, order value, commission %). Admin / HR / GM / PM can too; the Orders form has the same Commission % field. The Sales Manager now sees all leads, order values and commission.
- **Commission %** is entered on the lead (Edit lead → "Commission % for the salesperson"; only Admin / HR / GM / PM / Sales Manager can set it — the salesperson sees it read-only). Orders linked to the lead use it. Commission = order value × % and is calculated **as soon as the customer agrees to the order agreement** (agreement "Agreed"); if the customer disagrees, the pending commission is removed. Orders with no % keep the old rule (combined value over the threshold). Approved / Paid commissions never change.
- **Quality printouts**: Production → Quality → Gate 1 / Gate 2 lists have "All checks (n) — print each one in English or Telugu"; the print preview also has an English / తెలుగు switch (remembered). Telugu covers headings, every checklist line, results and signatures; free text typed by the inspector stays as typed. Noto Sans Telugu is loaded for print (falls back to the system Telugu font offline).
- **Admin**: approves a purchase request at any stage (covers the General Manager and Finance steps still open; shown in Approvals at once). All other approvals (cutting, dispatch, assignments, extra requests, lot dispatch, quality gates, leave) already accepted Admin.

## v126 — Commission % by Admin only, old threshold rule removed, Sales Manager earns commission, monthly target bonus (run migration_86.sql)
- **Commission %** can now be set only by the **Admin** (on the lead, or in the order's salesperson link). The Sales Manager / HR / GM / PM can assign the salesperson but not the %. Commission = order value × % once the customer agrees to the order agreement; an order with no % earns nothing yet.
- The **old rule** (combined orders over a threshold) is removed — its card, wording and "Rules" settings are gone, and old pending rows without a % are removed. Approved / Paid rows are untouched.
- The **Sales Manager** is a salesperson too: he can assign himself to any order (Sales Orders → Assign order to salesperson, or on a lead) and earns commission like any salesperson.
- **Monthly targets** (CRM & Sales → Commission → "Monthly targets & bonus"): the Admin sets a target per salesperson per month. Achieved = value of that person's orders the customer agreed to in the month. If achieved, a bonus of **5% of the target** is added to the **next month's** salary (Payroll shows it as a bonus line, and on the payslip / My Payslip). Bonus % is `commission_settings.target_bonus_pct` (default 5).

## v127 — optional target bonus (Admin approval) + commission paid by investor
Run `supabase/migration_87.sql` after migration_86.sql.
- **Monthly target bonus is optional.** When a salesperson reaches the target, Commission → "Monthly targets & bonus" shows the 5% bonus as *not added to salary unless the Admin approves*. The Admin presses **Approve bonus** (or **Withdraw bonus approval**). Only approved bonuses reach next month's payroll / payslip. Default = nothing added.
- **Per-order commission** stays as before: Admin enters the % on the lead/order; commission is calculated per salesperson per order once the customer agrees.
- **Mark paid** (Admin): works from Pending or Approved; asks **which investor paid** (or "None — company funds"). It posts once to Finance → Expenditures (category Commission) with that investor, and the paid row shows "by <investor>".

## v128 — employment type
Run `supabase/migration_88.sql`. Add/Edit employee now has **Employment type** (Full time / Part time / Contractor, default Full time); the Employees list shows it as a Type badge. Existing employees become Full time.

## v129 — blank inspection sheets (English / Telugu)
No migration. Quality → Gate 1 and Gate 2 lists: each order now has **Print first-piece sheet** / **Print checklist sheet** next to the Inspect button. It opens a blank printable sheet (one per garment for Gate 1) with the size-chart measurements (blank Actual column), every checklist line with ☐ Pass / ☐ Fail boxes, defect counts (Gate 2), comment lines and Inspector / Production manager / Team lead signature + date lines. Switch English ⇄ తెలుగు at the top; print, check and sign on paper, then enter the result and approve in the system as before.
- **Fix (first-piece checklist):** items whose name is not "pant"/"T-shirt" (shorts, skirt, pyjama, shirt, kurta, frock…) were getting only the 6 common questions. Bottoms now get the full pant checklist (12), tops the full T-shirt checklist (12), and any other item gets ALL questions (18) — mark the ones that don't apply as N/A. Same in the on-screen Inspect first piece form and the printed sheet; the sheet now prints one page per order item.
- **Gate 3 print:** Quality → Gate 3 · Final inspection now has **Print inspection sheet** per order (English / Telugu, all 12 final-inspection questions with ☐ Pass / ☐ Fail, signature + date lines). Gate 1 (12 / 18 questions) and Gate 2 (35 questions) checklists are unchanged — same questions on screen and on their blank sheets.

## v130 — commission visibility + re-assigning a salesperson
Run `supabase/migration_89.sql` after migration_88.sql (85–88 must already be run).
- Commission → new **Orders & commission** table: every order assigned to a salesperson with the Admin's %, the expected commission and its status (No % set yet / Waiting for customer agreement / Pending / Approved / Paid). Previously a commission only appeared after the customer agreed, so orders with a % looked "missing".
- Changing the salesperson on an order now moves its commission to the new person. An Approved commission goes back to Pending (needs re-approval); a Paid one stays with the person who was paid.

## v131 — T-shirt type, collar type, pant/shorts patch (Order spec)
No migration (the spec is stored as JSON).
- **T-shirt:** new *T-shirt type* (Crew neck, Round neck, V-neck, Scoop, Polo, Henley, Collar, Plain, Graphic, Striped, Pocket, Ringer, Oversized, Slim fit, Long sleeve, Longline, Crop, Muscle) and *Collar type* (round/V/scoop rib, polo flat-knit, polo with tipping, shirt collar, mandarin, henley, boat neck, hooded, none).
- **Pant / shorts / skirt:** new **Patch** option — patch type (logo, woven label, embroidered, rubber/PVC, badge, leather), shape (round / square / rectangle), position (side hip, thigh, back pocket, knee, front waistband) and **patch colour**. Drawn on the garment picture, shown as a colour chip, printed on the job card / order print, and added to the materials list as "Patch — … pcs".

## v132 — cutting bundle QR tag, scan-to-verify approval, hand-over to team lead
Run `supabase/migration_90.sql` after migration_89.sql (creates `cutting_handovers` + the add / remove RPCs).
- **Print QR tag** (Cutting → every Submitted / Approved entry): a bundle tag with a QR (order, count, sizes, a link into the app), order no., customer, item, size-wise table, total, cut date, cutter, 8-character bundle code and signature lines. Choose 1–6 copies. QR is generated in the app (no new package).
- **Scan bundle QR / Verify bundle** (Production Manager / Admin / GM / HR): scan with the in-app camera (Chrome / Android), with the phone camera app (the QR opens the app on this bundle after login) or type the bundle code. The screen shows order, item and the size-wise cut counts; the PM enters the counted pieces per size and ticks that the order/item match. **Approve is enabled only when every size matches**; otherwise Reject & send back as before. It warns if the printed tag no longer matches the entry (count edited after printing) or belongs to another order.
- **Hand over to stitching team lead** (approved bundles; cutting master / cutter / PM / Admin): choose the team leader (employees with role Team Lead, or type a name) and the count; several partial hand-overs are allowed, never more than the cut total. Shows "handed over X of Y — Z still with cutting". Only PM / Admin / GM / HR can remove a hand-over.

## v133 — all items & sizes in first-piece check; per-size barcodes for finished goods
Run `supabase/migration_91.sql` after migration_90.sql.
- **Quality → Gate 1:** the inspection screen now shows every item and every size of the order (sizes from the order's size details + the cutting plan) as tap-to-select chips; green = that size's first piece is already checked. The item / size dropdowns also show "n/N sizes checked" and "✓ checked". The blank first-piece print sheet now prints one sheet per item × size.
- **Finished goods → Print barcodes…:** pick ONE item of the order (or All items) from the list; a **separate barcode is generated for every size** of that item (sizes from the order's size details, the cutting plan and the cutting master's size-wise entries; copies = pieces cut for that size). Also a printer icon on each item row. Items with no sizes still get one barcode.
- Scanning a size barcode (IN / OUT) adds to the item's stock as before and records the size; the item row shows per-size scan counts.

## v134 — Retail module (run `supabase/migration_92.sql` after 91)
- New top-level **Retail** module (navy, Odoo-style top bar): Dashboard · New sale · Invoices · Customers · Reporting · Configuration. Access: admin, finance, gm, pm, hr, sales_manager, sales (grantable per user).
- **New sale**: scan school-uniform barcodes (order-item / per-size barcodes or own-product barcodes) — many items per bill, repeat scan = +1, editable qty/rate/GST, manual lines. Creating the invoice deducts stock.
- **Invoice** carries a UPI QR (`paytmqr5d4wiq@ptys`, ROYAL DINIYS) with the invoice amount filled in; print/share A4. **Mark payment received** (UPI/Cash/Card + reference) stamps it PAID.
- Retail Dashboard shows received today / this month / total and awaiting payment.
- **Finance → Overview**: total revenue now includes "received from Retail".
- **Reports → Received from Retail**: by day, payment mode, items sold, pending.
- Settings (UPI ID, payee, shop details, default GST) under Retail → Configuration.
- Test the QR once with a ₹1 invoice: some Paytm merchant QRs ignore the amount parameter.

## v135 — In-app scan of cutting bundle QR (no migration)
- Production → Cutting → **Scan bundle QR** is now available to everyone who can open Cutting (cutting master, cutters, PM, admin…), not only approvers.
- Scanning uses the same scanner as barcodes: live camera (built-in detector or ZXing fallback), photo of the tag, USB scanner, or typing the 8-character code.
- Shows cutting details (order, customer, item, date, status, size-wise pieces cut, handovers); approvers still get the count-and-approve view for pending bundles.

## v136 — Collar & cuff purchases go to the Collar & Cuffs module (run `supabase/migration_93.sql` after 92)
- New purchase-request category **Collar & Cuffs**. Typing "collar"/"cuff" under Accessories switches it automatically; order-spec shortage requests for collar & cuff sets also use it.
- Goods received: asks collar/cuff/both, size 12–20, colour and tipping, then adds the received quantity to Inventory → Collar & Cuffs (same size+colour+tipping merges). Old Accessories requests whose item says collar/cuff behave the same when received.
- Approved collar/cuff purchases are booked as Raw Material expenditure like accessories. The Thread/Elastic/Accessories "new entry" list no longer offers Collar & Cuffs.

## v137 — Cutting screen mobile alignment (no migration)
- Print-cutting-sheet dropdown no longer overflows the phone screen (it pushed the page wider than the viewport).
- On phones the toolbar, merge banner and each cutting card's action buttons sit in a tidy two-column grid with equal-width buttons; desktop layout unchanged.

## v138 — barcode scanning fixes + invoice discount (run `supabase/migration_94.sql` after 93)
- **Why printed size barcodes would not scan:** v133 made size codes long (e.g. `OORD0038-1-PANTTROUSER32`, 24 characters). On a 50–75 mm label that forces 1-dot (0.125 mm) bars, which scanners and phone cameras cannot read. New size codes are short (`O0038-1-32`). Printing a label again switches the size to the short code; the earlier printed code is kept as an alias, so labels that did scan keep working.
- Print-labels dialog warns when a code is too long for the chosen label width.
- **Scan OUT (dispatch)** is no longer refused when the store shows 0: the item is counted as made and dispatched (message says so). Finished Goods now shows a details card after every scan (order, customer, item, size, ordered / made / dispatched / in store). Unknown / error messages say exactly what happened. Invoice-form scan shows size + customer and reports errors.
- (The invoice discount first added here was moved to Retail only in v139 — order invoices have no discount.)

## v139 — discount only on Retail invoices (run `supabase/migration_95.sql` after 94)
- Discount % removed from the order invoices (Invoices module and its print) — back to how they were.
- **Retail → New sale** has a Discount % box. The discount comes off the items total first, GST is charged on the discounted value. Shown on the invoice detail and the printed retail invoice; the QR/UPI amount and "Received from Retail" use the discounted total. Stored in `retail_invoices.discount_percent` / `discount_amount`.

## v140 — vendor and price recorded when purchase goods are received (run `supabase/migration_96.sql` after 95)
- Receiving a purchase request now stores the **vendor** and the **price** in Inventory: Threads/Elastic/Accessories get Vendor + last purchase amount/date (and the weighted ₹/unit as before); Machines get Vendor, total paid and price per machine (previously neither was stored); fabric topped up from an existing line also updates its vendor.
- Inventory tables show the new Vendor / Price columns; the add/edit forms have the fields. Items received before this version have no vendor — edit them once to add it.

## v141 — fabric cost showing ₹0 in Actual cost (run `supabase/migration_97.sql` after 96)
- Using fabric up never removes its price. The ₹0 came from fabric lines priced per kg only (or not at all) while cutting used them in metres. Receiving fabric now prices BOTH per kg and per metre whenever both are received, and existing lines are back-filled from their purchase receipts (total paid ÷ total received).
- Actual cost → new **"Fabric with no price — enter it here"** panel: type ₹ per metre / ₹ per kg for each unpriced fabric and Save; the Inventory price is set (works even if the fabric is used up) and every cutting entry that used it with no price is corrected, then frozen so later purchases don't change old orders. New RPC `set_fabric_price`.

## v142 — update the price of used-up (zero-stock) fabric (no migration; needs migration_97 from v141)
- **Inventory → History Logs** (fabric whose stock reached zero): each fabric now shows its ₹/kg and ₹/m and has "₹ per kg / ₹ per metre → Update price". Saving fixes the cost of every order that used it with no price (uses `set_fabric_price`).
- **Reports → Inventory & procurement → Stock and valuation** has a new **Price** column, so you can see which fabric has no price. (Value is stock × price, so used-up fabric always shows ₹0 there — that is correct; fabric that is in stock but ₹0, like "Mars – Maroon 21.9 kg", just has no price: edit it in Inventory → Fabric.)

## v143 — Order Profitability fix + Lead editing (migration_98.sql)
- **Order Profitability**: raw-material cost is now what the order actually *used* (fabric cut + trims issued at Inventory price + tagged expenses), the same figures as "Actual cost", via new RPC `orders_cost_summary()`. Falls back to Raw Material expenditures tagged to the order when nothing has been used. Revenue is now before GST. When no cost is recorded the card says "not meaningful — no cost recorded yet" instead of showing 100% profit. Un-priced lines are flagged.
- **CRM → Leads**: clear "Edit details" button on every lead row and inside the lead window (contact person, designation, phone, email, address, notes, etc.). Lead creator can also edit (policy `leads_update`).
- Run `supabase/migration_98.sql` after migration_97.

## v144 — Commission funding source, investor view, monthly machine service (migration_99.sql)
- **Commission paid from**: when the Admin marks a commission paid, choose *Order profit*, *Company money* or *An investor*. Stored in `sales_commissions.paid_from` (existing paid commissions are back-filled: investor-funded → investor, others → company money) and written into the Finance → Expenditures note.
- **Order Profitability**: each order card shows its sales commission split by source. Commission paid from order profit (and commission still to be paid) is deducted from the order's profit; company-money and investor-paid commission is shown but not deducted. Commission is no longer counted inside "raw material".
- **Finance → Investors**: new "Paid from company money" card listing every commission paid from company money, with total.
- **Monthly machine service** (Inventory → Machines): service window 25th → 1st with a day countdown. Red until all machines are serviced, "OVERDUE" after the 1st if still pending, green when complete. Service checklist: the mechanic marks each machine entry (or a count of machines, for entries with quantity > 1) "Service completed". The same red alert scrolls on the Dashboard ticker (Admin / GM / PM). First window: 25 Dec 2026 (earlier months are not chased).
- Mechanic access: a login linked to an employee whose role is *Mechanic*, or anyone with Inventory access (Admin can grant the Inventory module in User Management).
- Run `supabase/migration_99.sql` after migration_98.

## v145 — T&P Kids module (migration_100.sql)
- **New module "T&P Kids"** (a catalogue page): photo cards with price, sizes and counts; click a dress to edit its name, description, price, GST %, photos (upload / delete / make cover), and each size's name, count, price and barcode. Add / delete sizes and dresses. Print barcode labels (single size, one dress, or all). Seeded with the 20 dresses and counts from `TP_Kids_Stock.pptx` (prices are not in that file — set them).
- **Barcodes**: one per dress-size, generated automatically (`KD005-3` = dress 5, size no. 3) — short so labels scan reliably.
- **Inventory → T&P Kids**: the same stock as a table (Admin/HR can correct counts) plus a log of every movement (sold, cancelled, opening stock, count changed).
- **Retail**: scanning a T&P Kids barcode shows the dress photo, size, price and stock, and adds the line. The photo is never saved on or printed on the invoice. Creating the invoice deducts the count (never below 0); cancelling the invoice puts it back. Both the T&P Kids page and Inventory update at once.
- Photos are uploaded to a public Supabase Storage bucket `kids` (created by the migration). Edit rights: Admin, Finance, GM, PM, HR, Sales Manager; Sales and others can view.
- Run `supabase/migration_100.sql` after migration_99.

## v146 — Kids stock sheet loaded, tidy Inventory view, PDF/Excel download, commission in profit (migration_101.sql)
- **Order Profitability**: the whole sales commission of an order (whoever paid it) now comes off its profit; the card says "Profit / Loss after commission". The "Paid from company money" card was removed from Finance → Investors (the Paid-from choice when paying a commission stays in the Commission screen).
- **Inventory → T&P Kids**: one card per dress — name once, then three rows: Size, Count, Price (counts editable by Admin/HR).
- **T&P Kids page + Inventory tab**: *PDF* and *Excel* download buttons (photo, name, size, count, price). Excel has a "Stock" sheet (photo merged beside each dress's sizes, with barcode) and a "Counts by size" sheet. The download follows the current search/category filter.
- **Categories** (Party wear, Traditional, …) with filter chips on the page and a Category box when editing a dress.
- **migration_101.sql** loads the updated 57-slide stock sheet once: counts of the original 20 dresses are set to the sheet, 34 further dresses are added (matched by name first, so nothing is duplicated). A marker row prevents a second run from resetting counts after sales. The free-text "Sample" slide is not loaded.
- Run `supabase/migration_101.sql` after migration_100.

## v147 — Shipped orders now show as dispatched on the customer tracking page (migration_102.sql)
- Cause: the tracking page and the Deliveries box count only dispatch entries (`order_deliveries`). Changing an order's status to Shipped / Completed never created them, so ORD-0037 still showed "442 yet to dispatch".
- Now, when an order is marked **Shipped**, every piece not yet logged is logged as dispatched that day (note "Logged automatically…"); the customer can then accept / reject it from the tracking link. Pieces already logged by hand or by a partial dispatch are not duplicated.
- The migration also fixes orders that are already Shipped / Completed and have **no** dispatch entries at all. Orders that have some entries but not all are left alone (add the rest in Orders → Deliveries).
- No app code change. Run `supabase/migration_102.sql` after migration_101.

## v148 — Shipped reminder + 6 PM team appreciation (migration_103)
- **Orders:** moving an order to *Shipped* now shows a note to update the delivery details in the Deliveries module first (only when logged pieces < ordered). Shipped/Completed orders that still have unlogged pieces show an amber "Update the delivery details" chip that opens Deliveries. The automatic dispatch logging trigger from v147 is removed (`migration_103.sql`); the one-time backfill of migration_102 stays.
- **Live Floor Monitor, 6:00–6:30 PM IST, once a day:** full-screen "Team of the day" with confetti, applause sound and a spoken "Great work <lead> Team for stitching <n> dresses today". The team rotates by day through stitching, cutting, ironing, packaging, printing and kaja & button (only departments with output today); the appreciation wording changes daily. Number = that team's count today. Tap anywhere once on the monitor to allow sound (browser rule). Admin/GM/PM see a "🎉 Celebrate now" test button.

## v149 — T&P Kids and T&P Women inside Retail, storefront design (migration_104)
- Retail now has **T&P Women** and **T&P Kids** tabs (the separate top-level "T&P Kids" module is gone). Each opens a navy storefront in the style of a fashion app: search bar, ALL / WOMEN / KIDS tabs, category circles (from each dress's category), rotating banners (New arrivals, Value picks, Few left) and a product grid with price, size chips, "Only n left" / "Sold out".
- Women's catalogue uses the same tables as Kids (`kids_dresses.section = 'kids' | 'women'`): photos, sizes, counts, prices, barcodes (women's start with `WD`), Retail scan-and-bill and stock deduction all work the same. Inventory has a new **T&P Women** stock tab beside T&P Kids. PDF/Excel downloads are titled per section.
- Managers (admin, finance, GM, PM, HR, sales manager) can Add dress / Labels / edit; others only browse.

## v150 — Retail: one "Products" tab
The T&P Women and T&P Kids tabs in Retail are replaced by a single **Products** tab placed after Configuration. It opens the same storefront page (ALL / WOMEN / KIDS tabs inside). No migration.

## v151 — Indian date format + mobile fit
- Order invoice print (Invoices → Print): issue date, due date, dispatch dates and payment dates now show as DD-MM-YYYY (new `fmtDMY` helper).
- Print/preview sheets (invoices and other documents) now fit a phone screen: letterhead logo stacks above the name, tables shrink, the page can't push the Close/Print bar off-screen (the bar is pinned and stays visible).
- Live Floor Monitor fits a phone: top padding clear of the Back/Fullscreen buttons, smaller numbers and padding, cards can't overflow sideways. No migration.

## v152 — Live Floor Monitor shows the correct per-line numbers (no migration)
The monitor used to spread all unattributed pieces equally across every line ("shared"), so each line showed ~21 even when the order progress was 50 / 9 / 0. Each Team Lead line now takes its pieces from the same source as Dashboard → "Team Leaders — today's work" (the PM's accepted assignments, pieces credited by `assignment_outputs`), the target is that Team Lead's assigned target (÷ 9 h), and RUNNING/STOPPED follows recent order progress on that Team Lead's orders. Only pieces on orders with no Team Lead are shared. If there is no plan for today, the old behaviour is used. The 6 PM "team of the day" uses these corrected numbers.

## v153 — Star of the Month on the Live Floor Monitor (no migration)
Above "Recent Events" the monitor shows an animated **Star of the Month** card (rainbow stars, confetti, congratulations, Team Lead name and every team member) for the whole current month. The winner is the Team Lead whose team produced the most pieces **last month** (the PM's accepted assignments, pieces credited by `assignment_outputs`, same numbers as the Dashboard). It switches automatically on the 1st; nothing is shown if last month has no output. Members = employees currently reporting to that Team Lead.

## v154 — Order Profitability uses the Actual-cost labour (migration_105)
The profit card ignored the labour in the Actual cost window (it showed Labor ₹0 for ORD-0037 although Actual cost has ₹19,371), so its profit was too high. Labour now comes from the same calculation (`orders_cost_summary()` returns `manpower`), the order-labour list is loaded in pages (no 1000-row cut-off), and the card shows its cost breakdown: materials & order expenses + labour + overhead + sales commission. Input boxes (overhead, labour, estimate…) also refresh when saved values load — they used to show 0 while a saved value (e.g. overhead ₹2,500) was still being counted.

## v155 — Move a quality stage back (migration_106)
Admin, GM and the Production Manager get a **Move stage back** button on each order in Quality → Production flow, Gate 1 and Gate 2. They pick an earlier stage (Gate 2 pending → PM review pending → team lead resubmits → Gate 1 pending → back to "first-piece check not requested") and must give a reason. Everything after that stage is reset, the final inspection result is cleared, old inspection reports stay as history, and each move is logged in `quality_flow_log`. Not possible once the order is Shipped/Completed.

## v156 — Gate 1 first-piece checks are specific to each garment (no migration)
The first-piece inspection no longer asks pant questions for every non-T-shirt item. Each item gets its own checklist and size-chart rows: **T-shirt, Pant, Shorts, Skirt** (also "Skit"), **Shirt, Coat / jacket, Dress / kurta / chudidhar** and a short generic list for anything else. The "length before / after attaching stripes" boxes appear only for pant, shorts and skirt and are labelled with the garment name. Blank first-piece sheets follow the same lists. New checks print in English on Telugu reports until Telugu wording is added (Telugu needs a reader's review).

## v157 — Cutting team in actual cost, fabric statement, price estimate (run `supabase/migration_107.sql`)
- **Actual cost** now includes the cutting team: for each day cutting was done on the order, the day's salary of Active Cutting Masters / Cutters (base salary ÷ days in month, absent staff left out) is shared across orders by the pieces cut for each. Shown under Labour and in the Manpower section.
- **Reports → Fabric Yield & Forecast**: choose an order, or tick several fabrics, to get a customer fabric statement — purchased, used, dresses made, left, more dresses possible, plus fabric received.
- **CRM & Sales → Price Estimate**: garment (T-shirt / pant / skirt) + fabric + plain / design / sublimation + quantity → price per dress. Cost = fabric (rate × fabric per piece) + transportation + electricity + elastic (pant, skirt) or collar & cuffs (T-shirt) + stitching + ₹70 for design or sublimation. Minimum price = cost + 30% profit (markup on cost). Quote price = minimum + 20% bargaining cushion. Final price can be edited per line (warning below the minimum). Save and print. GST not included.
- **Inventory & Procurement → Estimate Rates**: typed fabric rates (else Inventory price, else latest purchase rate) and all cost items / percentages. Stitching cost per piece starts at ₹0 — enter it.

## v158 — Merge small fabric leftovers (run `supabase/migration_108.sql`)
- Inventory → Fabric shows a "Merge small leftovers" box when two or more active entries have the same fabric type and colour, and each has under 10 kg and under 10 m left (e.g. Mars Sky blue RNR 4 kg + Mars Sky blue Yeruru 3 kg).
- Anyone with Inventory access can press "Ask for approval to merge". Admin, HR, GM or PM then Approve & merge, or Reject (with an optional note).
- On approval the oldest entry is kept with the quantities added together (4 + 3 = 7 kg), suppliers joined ("RNR / Yeruru"), price per kg / metre weighted by quantity, a note of the merge. Orders' fabric usage, cutting and purchase history of the other entries are moved to the kept entry; the other entries are removed.
- If stock changed after the request (an entry used up, or now 10 kg / 10 m or more) the approval is refused; reject and ask again.
- Entries are matched on fabric type + colour (ignoring capital letters and spaces). If the type name itself contains the vendor (e.g. "Mars Sky blue RNR" typed as one name), they will not match until the names are made the same.

## v159 — 6 PM appreciation made more reliable (no migration)
- The "Team of the day" celebration used to play only if the Live Floor Monitor was open between 6:00 and 6:30 PM. It now plays once a day on the first check from 6:00 PM onwards (so opening the monitor at 7 PM still shows it).
- After 6 PM a "🏆 Today's appreciation: <lead> Team — tap to replay" chip shows under the title for everyone.
- The "🎉 Celebrate now" button (Admin / GM / PM) is unchanged.

## v160 — Price estimate: accessories, starting costs, fabric per piece from past cutting (run `supabase/migration_109.sql`)
- New cost item **Accessories** (₹ per piece). Starting values filled where still 0: stitching ₹80 (T-shirt, pant, skirt), electricity ₹10, transport ₹10, accessories ₹10. All editable in Inventory & Procurement → Estimate Rates.
- **Fabric per piece** now comes from what past cutting really used: kg (or metres) used for that fabric ÷ pieces cut with it, for the same garment type (shorts count as pant). Rejected cutting is left out. If that fabric was never cut for that garment, the default from the settings is used. The estimate line says which one was used.
- **Pieces per kg / metre**: on each estimate line type e.g. 4 (4 T-shirts from 1 kg) and fabric per piece becomes 1 ÷ 4 = 0.25 kg. The default fabric per piece in Estimate Rates can also be entered as pieces per kg or per metre.
- Order of use: pieces per kg typed on the line → fabric per piece typed on the line → past cutting → settings default.

## v161 — Price estimate from the cost sheets, swatch-book fabrics & colours, edit / delete (run `supabase/migration_110.sql`)
- **Cost per piece by garment** (Inventory & Procurement → Estimate Rates): stitching, printing, elastic, drawcord, collar & cuff, accessories, power bill, transport for T-shirt, pant, **short** and skirt. Starting values from the cost sheets: T-shirt stitching 60, printing 9, collar & cuff 20, power 3, transport 2; pant stitching 80, elastic 6, drawcord 2, power 3, transport 3. Short and skirt start from the pant values — edit them.
- **Fabrics & colours** (CRM & Sales → Price Estimate → "Add / edit fabrics & colours"): add each swatch-book fabric with its colours and either a fixed fabric cost per piece per garment or a rate per kg / m. Seeded from the sheets: Mars (T-shirt ₹53), Locosto (T-shirt ₹46), Superpoly (pant ₹63). A colour can be chosen on each estimate line.
- Totals match the sheets: Superpoly pant ₹157, Mars T-shirt ₹147, Locosto T-shirt ₹140. Profit 30% and bargain 20% unchanged (e.g. pant ₹157 → minimum ₹205 → quote ₹245).
- **Saving**: every item is saved. A half-filled line (fabric without quantity or the reverse) now stops the save with a message naming the line, instead of being skipped; empty lines are ignored. Saved estimates list every item with its price and total.
- **Edit / delete** saved estimates (owner, or Admin / GM / PM / Sales Manager). Saved estimates now record who saved them, so Sales users see their own.

## v162 — Fabric Yield & Forecast: search, received quantity (run `supabase/migration_111.sql`)
- The fabric, order and multi-fabric dropdowns are now searchable (type part of an order number, customer or fabric name). A single pick closes the list; the multi-fabric list stays open while you tick several and closes with Done, Escape or a click outside.
- **Purchased showing 0**: when no purchase receipt exists for a fabric, "Fabric received / purchased" is now worked out as fabric used + fabric in stock and marked "(est.)" in the table and the KPI.
- **Add fabric received (no purchase request)**: in a statement, open "Add fabric received", pick the fabric, enter kg and/or metres, who it came from and the date; with an order selected it is recorded against that order. Once recorded, received = recorded quantity and left = received − used for that order. Entries added by hand can be removed. This does not change Inventory stock.
- Adding / removing received quantities is for Admin, HR, GM, PM and Finance.

## v163 — Action Tracker for leads (run `supabase/migration_112.sql`)
- **CRM & Sales → Action Tracker**: every lead's next steps in one list — action, lead, owner, due date, and the lead's latest status note. Cards for Overdue / Due today / Next 7 days / Done in last 7 days; views Open, Overdue, Due today, Next 7 days, Done, All; search and owner filter. Mark Done (with an optional "what happened"), Reopen, Edit, Delete, and Add action (pick any open lead).
- **On each lead**: a new "Action tracker" section above "Visits & follow-ups" with the lead's actions and "+ Add action".
- **Automatic**: when a visit / call / meeting is logged with a *Next follow-up* date, an action "Follow up: <the discussion>" is added for the lead's salesperson on that date. Logging the next visit / call closes the earlier automatic follow-ups for that lead (outcome "Followed up on …"). A plain Note does neither.
- Leads that already have a follow-up date (and are not Won / Lost) get one action on the tracker when the migration runs.
- Visibility follows the leads: salespeople see their own leads' actions; Admin / HR / GM / PM / Sales Manager see all.

## v164 — Actions from lead notes, progress updates, Completed state (run `supabase/migration_113.sql`)
- **Actions from notes**: "Find actions in notes" (CRM & Sales → Action Tracker for all open leads, and inside each lead) reads the lead's notes, visit / call notes and customer responses, picks out the sentences that say something still has to be done ("Send price list by Monday", "Call back next week", "Arrange sample on 24 Dec"), guesses a due date from the wording (tomorrow, next week, Monday, 24 Dec, 22/12…) and lists them with tick boxes. Untick anything that is not an action, fix the date, and add them. Anything already on the tracker is not suggested again. It is a wording-based pick, not a reading of meaning, so check the list.
- **New notes are picked up automatically**: when a visit / call / meeting is logged, the to-dos in its notes are added to the lead's tracker (shown "from notes").
- **Progress**: each action is Not started → In progress → Completed. "Update" adds a dated progress note with % done (0–90); the first update moves it to In progress, the latest update and a progress bar show on the action, and "All updates" shows the history.
- **Complete** moves the action to the Completed view (optional result note); Reopen puts it back In progress. Tracker cards: Overdue, Due today, In progress, Completed in last 7 days; views Open, In progress, Overdue, Due today, Next 7 days, Completed, All.
- Logging a new visit / call still closes earlier automatic *follow-up date* actions, but no longer touches actions taken from notes.

## v165 — Approval process for deletes + Operational Log (run `supabase/migration_114.sql`)
- **Admin deletes** go through and are written to the **Operational Log**: "Admin <name> deleted <entry> — entry made by <x>".
- **Everyone else's deletes** no longer delete: a delete request is created and the entry stays. Who is asked: **PM → GM, Admin, HR**; **GM → Admin, HR**; **HR → Admin, GM**; any other role → Admin, GM, HR. **Admin approval is mandatory**: GM / HR can "Agree" (recorded) or Reject, but the entry is deleted only when the Admin approves; any approver can reject. The person who asked can withdraw the request.
- The person sees "Sent for approval — not deleted yet" when they press delete.
- **Approvals → Delete requests** (everyone): requests waiting for your decision, requests you made, decided ones, with the entry's details. **Approvals → Operational Log** (Admin, GM, PM, HR): deletes, requests, agreements, rejections and withdrawals, searchable.
- Covered: the delete buttons throughout the app — purchase requests, orders, order payments / deliveries / labour, invoices, vendors, employees, advances, expenses and loans, leads, customers, visits, reminders, contacts, price estimates, estimate fabrics, kids / women catalogue, inventory machines / fabric / items / spare parts, holidays, garment types / rates, size charts, measurements, and the function-based deletes (cutting entries, stitching log, damage, dispatch lots, collar & cuff lines, bundle handovers, order assignments, received fabric, user accounts).
- Not intercepted: deletes made by the database itself (cascades from a parent that was approved, payroll / commission recalculation, merges that were approved), SQL run in the Supabase dashboard, and files removed from Storage.

## v166 — Estimate pictures, quotation vs invoice, purchase-request screen (no new migration)

**Price Estimate (CRM & Sales)**
- Each line now has a garment picture (T-shirt, pant, short, skirt) drawn with the same art as the Order Spec. Choose / type the fabric colour, collar & cuff (or waistband) colour, tipping, stripes and a logo patch and the picture updates.
- Colour not in the swatch book? Type it (names from the Order Spec list), pick the exact shade, or press the camera button. “Add … to this fabric’s colours” saves a typed colour into the swatch-book fabric.
- Camera colour: take / choose a photo of the cloth, tap the colour; the app shows the closest colour name, RGB and hex and fills the field. Name is the closest of ~60 known names; always check against the real cloth.
- The picture and colour chips are saved with the estimate and printed on it.

**Quotation or invoice?**
- Printing a price estimate or a lead quotation first asks “Quotation or invoice?”.
- Quotation: prices only, **no total**. Invoice: quantities, amounts and total.
- Set prices: a line can carry a price per set (LKG, UKG, Pre-primary 350 · 1st to 5th 370 · 6th to 10th 400). Quantity per set is optional and only used on an invoice.

**Purchase Requests**
- New layout: left pane (Pending / Awaiting delivery / Received / Rejected / All with counts), table list, and **View Details** opening a popup with the same approval chain (GM → Finance → Admin), payment, invoice, dispatch and receive steps. The approval logic is unchanged.

## v167 — Dashboard, full-width screens, purchase request numbers, Material module (migration_115)

Run `supabase/migration_115.sql` (adds `purchase_requests.request_no` with a sequence — existing requests are numbered oldest first — and `estimate_settings.dress_types`).

- **Dashboard:** “Materials received at factory” now sits beside “Sales this month” and shows only the material details (item, category, vendor, quantity received, date).
- **Full screen:** the app no longer stops at a fixed width; header and pages use the whole window.
- **Purchase Requests:** every request has a number (PR-0001 …) shown in the table, in the details popup title, in Approvals and searchable. The left pane uses the app navy.
- **CRM & Sales → Material (new tab):** add fabric types (Mars, NJS, Locosto …) with vendor, colours, rate per kg / metre and a fabric price for each dress type. Add your own dress types (e.g. Frock) — each gets a price column here and a cost column in Estimate Rates.
- **Price Estimate:** each line has a “Fabric from” switch — **Inventory** or **Material** — and the fabric list shows only that source. Dress types added in Material appear in the Garment list.

## v168 — Cost settings in Material, material ticker, new Action Tracker (no migration)

- **CRM & Sales → Material** now also holds “Cost per piece, by garment (₹)” and “Extras, fabric per piece & margins” (moved from Inventory & Procurement → Estimate Rates, which keeps only the fabric rates).
- **Dashboard:** “Material received at the factory” is a scrolling strip like the alerts (green). Click it for the full list. Pauses on hover.
- **Action Tracker** redesigned: filter row (status chips To Do / In Progress / Done / Can’t Do, due date, assignee, type, search), table with Lead no., Customer, Description, Created by, Assigned to, Status, Due date (overdue highlighted), Date completed, page size + pager. The ⌄ button opens the same update / complete / edit / delete panel as before. On phones each action is a card.
- **Overview charts under the table:** Data filters tile, rings (Completed, Open, Overdue, Due today), actions by month with number of assignees, by type, by lead stage, open actions by due date, leaderboard. Click a ring or bar to filter the table.

## v169 — every screen fits laptop and phone (no migration)

- Walked every module and sub-tab as Admin, Sales, PM, HR, Finance, GM and TL at phone width (390 px) and tablet width (768 px), and Admin at laptop width (1366 px), looking for anything wider than the screen. Found and fixed: HR → Attendance toolbar, Approvals → Delete requests buttons.
- 20 data tables that could push the page wider are now inside their own horizontal scroll (Quality, Quality Gates, Retail, Reports, Customers, Fabric History, Output, Actual Cost, Daily Report, KPI scorecard …).
- Forms that squeezed 3–5 fields into one row on a phone now stack (Quality Gates length check, Order Agreement, Offer Letter, Sales targets, Retail lines, Quotation item rows and set prices).
- Purchase Requests on a phone: status filters become a swipeable row and each request is a card (table on laptops).
- App-wide: fields are 16 px on phones (no zoom when you tap), images/canvases never exceed the screen, long words wrap, page can no longer scroll sideways on a phone.

## v170 — Action Tracker: print and “Can’t do” (no migration)

- **Print** button in the Action Tracker prints the list exactly as filtered on screen (all pages of it), with the company letterhead, the filters used, and columns Lead no., Customer, Action, Assigned to, Status, Due, Done date / Can’t-do reason.
- **Can’t do:** open an action (arrow) → “Can’t do” → write the reason → it moves to the Can’t Do status (orange) and drops out of the default To Do / In Progress list. The reason shows on the action and on the printout. “Reopen” puts it back to To Do.

## v171 — Action reassign + Morning meeting report (no migration)
- **Action Tracker:** an open action can be reassigned from one salesperson to another (Reassign button on the action); a note "Reassigned from X to Y" is added to its history. "Reassign actions" in the toolbar moves all open actions of one person (or unassigned) to another.
- **Dashboard → Morning meeting report** (admin / HR / GM / PM): one click gathers live data and opens a printable A4 report: open orders by stage (Not Started, Cutting, Stitching, Finishing, Ironing), escalated and late orders, cutting vs stitching mismatches, approvals pending, quality pending approval, yesterday's pieces and orders vs the day before and the same day last week, purchase requests by status, CRM action tracker (overdue / today / next 7 days / per person), and blank lines for meeting notes.
- Mismatch rules (heuristic): stitched > cut; output with no cutting entry; cut short of order once in Stitching+; cut > 5% over order; size completed > cut.
- Files: `src/components/MorningReport.jsx`, `src/lib/morningReport.js`, `ActionTracker.jsx`, `Dashboard.jsx`.

## v172 — Morning report lists every open action (no migration)
- Section 8 (CRM & Sales — action tracker) now lists **all open actions** (To Do + In Progress) in the same table as the Action Tracker printout: #, Lead no., Customer, Action, Assigned to, Status, Due (with days late), Done / reason column to fill in. Per-person counts stay above the table.

## v173 — Admin-only "Force close" for old orders (migration_116)
- Orders → **Force close…** (visible to role Admin only; HR/GM/PM do not see it and the database refuses them). Opens a box that requires remarks (min 5 characters), then sets the order to **Completed** without QC approval, dispatch approval or the late-order RCA.
- Stored on the order: `force_closed`, `force_close_remarks`, `force_closed_by`, `force_closed_at`; the order row shows "Force closed by … on …: remarks".
- QC and dispatch fields are left untouched (not faked as approved). Run `supabase/migration_116.sql` first.
- (v173 fix) migration_116 now also lets a force close past the "must be Shipped before Completed" gate (`block_ship_without_quality`). Re-run migration_116.sql (safe to run twice).

## v174 — Customer not responding: send the order back to the lead, or mark the lead Lost (migration_117)
- Orders → **Customer not responding…** (Admin/HR/PM/GM; shown only on a Not Started order that came from a lead and whose agreement is not Agreed). Two choices, reason required:
  - **Send back to lead:** order leaves Production; lead returns to Interested (or Quotation Sent if it had a quotation value), and a follow-up action in 3 days is created for the lead's salesperson.
  - **Discard — mark the lead Lost:** order leaves Production, lead set to Lost with the reason, its open actions cancelled. Can be re-opened in Leads.
- A note is added to the lead's activity history. A copy of the removed order is kept in `orders_returned`.
- Blocked if any cutting, progress, assignment, delivery or dispatch lot exists for the order. Run `supabase/migration_117.sql` first.

## v175 — Invoice payment lines + full-sleeve T-shirt (no migration)
- **Invoice (print):** the money summary now reads: Invoice total → **Advance Received** (the first payment on the order only) → **Payments Received** (every later part/full payment, shown only if there are any) → **Total Received** → **Balance Due**. Previously the total received was printed as "Advance Received" and then repeated in the payment table. The payment-details table no longer repeats a total row.
- A fully paid invoice shows "Balance (paid in full) ₹0" and **no due date**.
- Amounts never exceed what is allocated to the invoice (`advance_received`), so totals always add up.
- **Order Spec → T-shirt:** new "Sleeve length" (Half sleeve / Full sleeve (full hands)). The T-shirt picture draws long sleeves with the cuffs, cuff tipping and sleeve stripes at the wrist; the Order print shows the sleeve type; fabric-need estimate uses a longer sleeve for full hands. Stored in the spec JSON (`sleeve_length`), existing orders stay half sleeve.

## v176 — Digital stamp card for the retail shop (migration_118)
- **Customer side (no app):** `/?stamp=1&t=<shop token>` — the table QR. First time: name + mobile → card created and first stamp added. Every later scan adds 1 stamp (max once per day). 5 stamps → card complete → "1 free dress ready" shown on the card. Works on Android and iPhone; the card can be added to the Home Screen (per-customer manifest `/api/stamp-manifest`).
- **Lock-screen reminder:** customer taps "Remind me on my lock screen" (web push). `api/stamp-cron.js` (daily 04:30 UTC, Vercel cron) sends "We miss you! New arrivals are in at T&P…" to customers away more than 90 days (once per 90 days). Uses the existing VAPID keys + `CRON_SECRET`. On iPhone the card must be added to the Home Screen first (iOS 16.4+).
- **Staff side:** Retail → **Stamp card** tab: stats, the QR (print a table card), customer list with **Give free dress** and manual **+ stamp**; Admin/Finance can change stamps needed, reward text, away-days, reminder message, and make a new QR (old printed QR stops working). Shop latitude/longitude/100 m are stored for a future phone-wallet card.
- Not included (needs accounts): Apple Wallet / Google Wallet pass and the "within 100 m of the shop" lock-screen message — a web page cannot read location in the background; that needs a Wallet pass.
- Run `supabase/migration_118.sql` first.

## v177 — Retail: Referral & reward module (migration_119)
- Every customer who visits (stamp card created, or a retail bill with a mobile number) gets a personal referral code (`TP` + 5 characters); existing customers are back-filled. The code shows on the customer's stamp card with a WhatsApp share button.
- **Retail → Referrals:** stats; offer settings (friend discount %, reward ₹ — Admin/Finance); **Referrals** list (referrer, friend, bill, status Waiting for payment → Reward ready → Reward given / Cancelled, "Give ₹100" button); **Customer codes** list with WhatsApp / copy to send each customer their code.
- **New sale:** "Referral" box — enter the friend's mobile + code → Apply → 10% off that first bill (discount field locks). The referrer earns ₹100 when the friend's bill is marked Paid; cancelling the bill cancels the reward. Rules: new customer's first purchase only, one use per friend mobile, not your own code.
- **Using the reward:** when a customer with earned rewards is on New sale (by mobile), a tick box uses ₹100 per reward as discount on the bill (whole rewards only), or staff hand it over from the Referrals list.
- Run `supabase/migration_119.sql` first (after migration_118).

## v178 — Stamp card opens on its own page; login with mobile number (migration_120)
- The stamp card now lives at **`/card`** (vercel rewrite added). The table QR is `/card?t=<token>`; a customer's own link is `/card?c=<code>`. The Home Screen icon opens `/card`, not the ERP login (old `?stamp=1` links still work).
- **Login with the registered mobile number only** (no OTP/password): on the card page without a QR, the customer types the mobile number → `stamp_login` returns their card. A number with no card is told to scan the QR at the shop. New customers still register by scanning the table QR.
- Per-customer manifest scope `/card`; reminder notifications open `/card?c=…`.
- **Reprint the table QR** from Retail → Stamp card (its address changed to `/card?t=…`; the old QR still works too).
- Run `supabase/migration_120.sql`.

## v179 — Old stamp-card Home Screen icons open the card, not the ERP login (no migration)
- If a phone has a saved stamp card, nobody is signed in to the ERP there, and the app is opened from the Home Screen at "/", it now goes straight to `/card`. (Android: the old icon shares storage, so it works without re-adding. iPhone Home Screen apps have separate storage, so those customers use the link below or re-add.)
- The ERP login screen has a button **"Are you a customer? Open your T&P stamp card →"** (`/card`), where the customer logs in with the mobile number.
- `/card` now switches to the stamp-card manifest and "T&P Rewards" title in `index.html` before anything loads, so "Add to Home screen" always installs the card (not the ERP).
- The card page footer has a small "Staff sign in" link back to the ERP.

## v180 — Separate customer login page (no migration)
- Customers and staff no longer share a login page. Staff: the ERP address `/` (email + password, unchanged). Customers: **`/card`** — a "Customer login" page (mobile number only) that opens their stamp card; new customers join by scanning the table QR.
- Removed the "customer" button from the staff login and the "Staff sign in" link from the customer page.
- Retail → Stamp card shows the customer login link (with copy button); the printed table card says "Already a member? Log in at …/card".
- (v179) An old Android Home Screen icon that still opens `/` on a phone with a saved card and no ERP sign-in is sent to `/card`; staff phones with an ERP sign-in are never redirected.

## v181 — Security hardening (migration_121)
**Why:** the public Supabase key sits in every phone's app, and the database allowed *anyone* to create an account (role `user`) and then read most ERP tables (orders, employees, payroll, attendance, invoices…) directly through the API. A hacked customer phone, or any stranger, could do that.
**What changed**
1. **Sign-up is by invitation only** (`handle_new_user`): after the first account, an email must be invited by the Admin in User Management before it can create an account. Everyone else gets "Sign-up is by invitation only". Turn off with `update app_security set invite_only = false;` (not recommended).
2. **Anonymous visitors can call only the customer functions** (`public_*` pages, attendance punch, stamp card). Every other database function is closed to them, and anonymous table access is revoked.
3. **Stamp-card guess protection:** 8 wrong mobile numbers / wrong QR tries in 15 minutes from one phone → blocked for 15 minutes; max 6 new cards per phone per hour.
4. The customer card uses its own anonymous connection (`stampClient`) and never uses an ERP sign-in.
5. **Security headers** (vercel.json): no MIME sniffing, no framing by other sites, HTTPS-only (HSTS), strict referrer, camera/location only for this site.
6. `select * from security_audit();` (Admin, in the SQL editor) lists tables without row-level security, functions callable without signing in, whether invite-only is ON, and accounts with the plain `user` role.
**Do these in the Supabase dashboard (cannot be done from code)**
- Authentication → Providers → Email: turn **on "Confirm email"**; Authentication → Settings: set a **minimum password length of 10**, turn on **leaked-password protection** and **CAPTCHA** if available.
- Authentication → Users: delete any account you do not recognise, then review User Management for unknown staff.
- Settings → API: if the service-role key was ever pasted anywhere public, **rotate it**.
- Content-Security-Policy is NOT added (the app loads Tailwind from a CDN, which a strict policy would break).

## v182 — T&P Compass (migration_122) — yearly product plan
New top-level module **T&P Compass** (Admin, GM, PM, Finance, HR can open it; other roles can be granted it in User Management).
- **Dashboard**: plans / on track / at risk / deviating / RCA due, planned-vs-actual by month, progress by row, "Needs your attention".
- **Year board**: one row per product line, one bar per plan across Jan–Dec; dot = status; thin strip = progress. Phones show the same plans grouped by month.
- **Month** and **All plans & RCA** views (search, filter by row and status, RCA history).
- **Plans**: Admin adds / edits / deletes plans and rows (type a new row name in "…or a new row"). Admin, GM and PM update progress, status and notes (each change is logged). Finance and HR view only.
- **Deviation**: expected progress is a straight line from start date to end date. Behind by 10+ points = At risk; 25+ = Deviating (thresholds in `compass_settings`); past the end date and not 100% = Deviating. A deviating plan shows "RCA due"; it cannot be marked Done until an RCA is submitted (checked in the app, not in the database). An RCA may carry a revised target date; the plan is then measured against that date.
- The 2027 plan is pre-loaded by the migration (53 monthly plans in 11 rows) and is editable.
- Progress is entered by hand; it is not linked to orders or output yet.

## v183 — New look, reminders, smart desk, calculation fixes (migration_123)
- **Layout**: left navy sidebar with every module (Dashboard, Floor Display, Production, HR, CRM & Sales, Inventory, Finance, Retail, T&P Compass, Approvals, Reports, User Management); on phones a menu drawer plus a 4-item bottom bar. Nothing was removed or moved between modules.
- **Search / ask (Ctrl+K or the bar at the top)**: opens any module, and answers "Who is absent today?", "Orders due this week", "Late orders", "Output today" from your own data.
- **Dashboard → Today panel**: greeting, reminder cards, and a Smart desk (late orders, orders needing a higher daily rate than they are making, yesterday vs same weekday last week, Compass plans off course). All worked out in the browser from your data; no outside AI service, nothing leaves T&P.
- **Reminders** (Admin: Dashboard → Reminders):
  1. Attendance not marked after 10:00 (HR, Admin).
  2. No work assigned after 10:30: open orders but no assignment today, or an assignment with no Team Leader (Admin, GM, PM).
  3. Hourly output missing: each finished hour (9–18, 10 minutes grace) with no output row for an order assigned today (Admin, GM, PM, Team Leaders).
  Times, hours, who gets each, Sundays/holidays and the repeat interval are editable. Shown as Dashboard cards and as push alerts on phones that turned on the bell.
- **Push scheduler (free)**: `.github/workflows/reminders.yml` calls `/api/reminders-cron` every 20 minutes (08:30–19:30 IST, Mon–Sat). In GitHub → Settings → Secrets and variables → Actions add `APP_URL` (https://your-app.vercel.app) and `CRON_SECRET` (same value as in Vercel). It is not added to vercel.json because the hosting plan may only allow daily cron jobs. Without it, reminders still show as cards when the app is open.
- **Calculation fixes**: (1) `addCalendarDays` moved every projected completion date one day earlier on devices set to Indian time; (2) Dashboard "Orders in progress" also counted Not Started orders, now "Open orders" with the split shown; (3) Dashboard re-ran about ten queries on every database change anywhere in the app, now at most once every 2 seconds.

## v184 — Sundays off, reports in the Today panel, fabric search in Order Spec (no migration)
- **Sundays and public holidays are not working days**: the order projection (Production → Planner, "projected completion date" and on-time check) now skips them (`addWorkingDays` in `src/lib/helpers.js`). The Smart desk already skipped Sundays; the reminders skip Sundays and holidays.
- **Morning meeting report and Day-end report** now live in the Today panel at the top of the Dashboard (same reports, same buttons; removed from lower down the page).
- **Order Spec → fabric / item match**: click the match box to open a search over the WHOLE inventory (fabric type, colour or GSM; suggested matches are listed first). A fabric of a different type can now be chosen by hand and its stock is used for the check. Accessories have the same search.

## v185 — Voice search and voice answers (no migration)
- A **mic button** next to the search bar (and inside the Ctrl+K box) listens and acts on what you say: "open pending approvals", "attendance", "assign work", "purchase requests", "late orders", "who is absent today", "orders due this week", "output today", or any module name. Answers to questions are also read aloud (speaker button turns that off).
- Free: uses the browser's built-in speech recognition and speech synthesis, no account or key (`src/lib/voice.js`). Chrome / Edge / Android Chrome work best; Safari support is partial; the mic is hidden where the browser has no speech recognition.
- Privacy note: Chrome and Edge send the audio to the browser maker's speech service to turn it into text. Nothing is sent to T&P's database; the factory data used to answer stays in the app.
- Recognition is set to Indian English. Telugu / Hindi spoken commands are not included (they would need a reviewed list of Telugu / Hindi command words).

## v186 — Machine service alert, minimizable day-end report, new report icon (no migration)
- **Machine service alert** (Sales Team → Action Tracker, shown to admin / HR / GM / PM): from the **25th to the last day of every month** (28/29/30/31 handled automatically) a banner lists every machine line from Inventory → Machines that has no service date in the current month. It turns red on the last two days. Admin / GM / PM can tap **Serviced** on a line, or **Mark all serviced today**; this writes today's date into the machine's existing *Last service date* (the same field you edit in Inventory). When every line is done the banner turns green and the list closes. The minimize arrow hides the list for the rest of that month on that device. Logic in `src/lib/machineService.js`.
- **Day-end report**: a **Minimize / Open** button on the card (remembered on that device). Minimized, it shows just the title, date and generated time.
- **New icon** for the day-end report (`src/components/ReportIcon.jsx`): navy tile (same navy as the app) with a white report sheet, rising bars and a gold tick.

## v188 — Menu opens a second pane (UI only, no migration; replaces the Home screen of v187)
- The separate **Home** screen is removed. Instead, click a module in the left menu (for example **Production Management**) and a **second pane** slides out beside the menu listing that module's screens in groups. Click a screen to open it; the pane then closes by itself. It also closes on Esc or a click outside, and "Open <module>" at its top opens the module as before.
- Dashboard and Floor Display have no screens inside, so they open directly.
- Phones: tapping a module in the menu drawer expands its screens underneath; picking one opens it and closes the drawer.
- Shows only the screens your role can open. Group lists and role rules: `src/lib/homeCatalog.js` (add new screens there to have them listed).

## v189 — Favourites (migration_124)
- Open the left menu, click a module, and tap the **star** beside a screen (or beside "Open <module>"). Tap again to remove. Up to 12 per person.
- **My favourites** card at the top of each person's Dashboard: one click opens the module or screen. Anything the person can no longer open is simply left out.
- Favourites belong to the person and follow them to any phone or computer (`user_favorites`, each person sees only their own). If migration_124 has not been run yet, favourites still work but are kept in that browser only; they are not copied to the database later.

## v190 — Purchase requests redesign, Purchases report, exports (no migration)
- **Purchase requests (Inventory & Procurement → Purchase Requests)**: the wide table is gone. Left: a list of request cards (number, date like "23 Dec 2026", item, order, amount, status). Right (laptop / desktop): the full details of the selected request on the same screen — quantity, amount, vendor, order, funding, requester, the three approvals with who/when, and the four fulfilment steps with their action buttons. On a phone: tap a card to open the details. Status chips with counts sit on top.
- **Export all purchase orders**: PDF, Excel and PowerPoint buttons above the list. Excel has every detail (29 columns: approvals, payment, invoice, transport, received…); PDF and PowerPoint use a compact set of columns that fits the page.
- **New report — Reports & Analytics → Purchases** (admin, finance): choose any period (this month by default, last 6 / 12 months, financial year, custom…). Shows purchased amount, orders served, revenue from these items, revenue per ₹1 spent; graphs of purchases vs revenue by month, revenue per ₹1 by order, and spend by category; tables of every item with the order it was used for, a by-order table and a month-by-month table. Download as PDF / PowerPoint / Excel.
- **How revenue per item is worked out** (`src/lib/purchaseReport.js`): the order's invoiced revenue (proforma excluded) × the item's share of all approved purchases for that order. Only approved purchases count; the purchase day is the day of the last approval. Purchases without an order carry no revenue; orders without an invoice yet show no revenue. It is an allocation, not a measured sale of the item.
- The report is limited to admin and finance because invoices are visible only to them.

## v191 — Purchase request captures full details; goods received fills itself; fabric inventory fix

**Run `supabase/migration_125.sql` first** (adds `purchase_requests.spec`, makes `receive_purchase_request` take fabric details from the request, adds `repair_fabric_receipt`).

- New purchase request now asks the full details: Fabric (type, colour, GSM, bought in kg or metres), Collar & Cuffs (kind, size, colour, tipping), Accessories (stock category, size), Machine (model, type), Spare parts (part, machine).
- Goods received at factory: for requests made this way the form shows what will be added to Inventory (read-only) and asks only **Quantity received** and **Notes (damage, shortage, remarks)**. Fabric is matched to the existing line (type + colour + GSM) or created, in kg or metres as ordered.
- Bug fixed: the old form posted 0 kg / 0 m when kg/metres were left blank, so received fabric (e.g. Dot Net White 29.5) never reached Inventory. The old form (for requests made before v191) now defaults to the received quantity.
- Admin/GM/PM see an amber banner on Purchase Requests listing received fabric that added no stock, each with a **Fix** button (quantity, kg/m, pick the existing fabric line or create one).

## v192 — Phone: top bar (search + voice) no longer hidden under the status bar
The page uses the full screen (`viewport-fit=cover`), so on iPhones with a notch / Dynamic Island the header sat under the clock. The header, the phone menu drawer and the bottom tab bar now add the device safe-area padding. No migration.

## v193-style icons (shipped in v192 zip) — illustrated icons for every sub-module
New `src/components/SubIcon.jsx`: ~55 hand-drawn SVG illustrations on a soft rounded tile (clipboard + shirts for Orders, fabric roll + scissors for Cutting, clipboard + team for Order Assignment, banknote for Payroll, truck for Vendors, etc.). The picture is picked from the screen's name. Used in: module sub-tab rows (ModuleShell: Production, HR, Inventory, Sales, Approvals, Reports, Compass, AI), Finance & Accounts tabs, Retail tabs and the left-menu flyout. Screens with no matching picture fall back to their old line icon. No migration.

## v193 — Laptop: opened screens use the full window
On laptops, picking a screen from the left menu flyout (or a dashboard shortcut / favourite / search result) hides the left pane. The top bar then shows a back arrow (goes back one step, finally to the Dashboard) and the three-line menu button, which opens the same slide-out menu as on phones. Choosing Dashboard from that menu restores the left pane. Phones are unchanged (bottom tab bar kept). No migration.

## v194 — Purchase requests: date filter + sorting
New bar above the status chips: Created = All dates / A month (month picker, defaults to the current month) / Date range (From–To), and Sort = date newest/oldest, amount high→low/low→high. Uses the day the request was created (India time). Status counts, the list and the PDF/Excel/PowerPoint export follow the chosen dates and order. No migration.

## v195 — Payments & Invoices: month / date-range filter + sort
Shared `src/components/DateFilter.jsx` (All dates / A month / Date range + sort).
- Finance → Payments: filter by payment date; shows a "Payments received — <period>" table (date, order, mode, amount) with the period total, and the order list narrows to orders that received money in that period.
- Finance → Invoices: filter by invoice (issue) date; tab counts and the list follow it, with count and total of the filtered invoices; sort by date or amount.
No migration.

## v196 — Customer-link import now includes sizes; no more duplicate students (migration_126)
**Run `supabase/migration_126.sql`.**
- Customer order link (Measurements tab): the template, export and import now carry every garment's size and measurement columns, same as the in-app sheet. `public_import_students` saves them (only items that exist in Measurement items).
- Importing again never adds the same student twice: a student with the same name + class + section (roll no equal or blank) is updated with the new sizes. Applies to the customer link; the in-app import now also compares with the live database list (not the possibly stale screen) before adding.
- Measurements (staff): "Merge N duplicate students" button appears when a school has repeated students (e.g. the empty customer-uploaded entry + the measured one). It keeps the entry with most sizes, copies across missing sizes, removes the extras.

## v197 — Measurements: search + active orders only; search added to more lists
- Measurements: search box above the order picker (order no. / school / status). Completed orders are hidden; tick "Show completed orders (N)" to see them. Not-started and in-progress orders stay. The first active order opens by default.
- Search added to lists that had none: Sales Team expense claims (admin table and "my claims"), Planner (rates + pipeline), Customer Insights (feedback + delay reasons), Order Profitability. Every other list already had search (orders, inventory, finance, HR, payroll, leads, customers, purchase requests, etc.); small reference tables (size charts) and print views were left alone. No migration.

## v198 — GST on purchase requests; KPI dashboards for the Production Manager and General Manager (migration_127)
**Run `supabase/migration_127.sql`.**
- Purchase requests: choose GST per request (No GST, 0, 5, 12, 18, 28 or any other rate) and whether the typed amount is before or including GST. Shows before-GST / GST / total; optional vendor GSTIN. `amount` stays the TOTAL payable, so approvals, Expenditures and payments are unchanged. New columns `base_amount`, `gst_percent`, `gst_amount`, `vendor_gstin`. Request list/detail and the PDF / Excel / PowerPoint exports show GST. No rate is pre-selected (old requests stay "no GST recorded").
- Dashboard → "KPI Dashboard" icon, shown only to the Production Manager (role pm) and General Manager (role gm) — not Admin or anyone else. Opens a full page (Back returns to the Dashboard).
  - Production Manager: 10 KPIs from the Production Manager guide (on-time delivery, production achievement, cutting damage, quality rejection, rework, labour productivity, machine utilisation, cost vs estimate, order completion on plan, material shortages), an "Actions for you" list (overdue / at-risk orders, GM assignments to accept, cutting entries and quality reviews to approve, dispatch lots, late purchases, low fabric) with Open buttons, 6-month graphs, an order-by-order delivery-risk table.
  - General Manager: CRM & Sales follow-ups due today and overdue at the top, 11 responsibility KPIs (revenue vs target, margin, delivery, production, quality, customer rating, productivity, stock risk, cost control, collections, overdue follow-ups), money tiles and graphs (invoiced / collected / spent, outstanding by order), sales pipeline, attendance, customer satisfaction, purchases waiting for approval, and an action list.
  - Tap any KPI for its graph, the orders/items behind it and what to do. PM/GM/Admin can change a KPI's target there (saved in `kpi_targets`, keys pm_* / gm_*).
  - Cost sheets and money figures are Finance-only tables, so they come through two new functions: `role_kpi_cost()` (Admin/GM/PM) and `gm_kpi_finance()` (Admin/GM). Without migration_127 those tiles show a "run migration_127" note and everything else still works.
  - Limits: machine utilisation is an estimate (operators working ÷ working machines — machine run-time isn't recorded); "inventory accuracy" needs a stock-count feature, so stock risk (low fabric + late deliveries) is shown instead; the GM can only open CRM screens if the GM has access to that module.

## v199 — KPI dashboard changes (no migration)
- Production Manager KPI dashboard: "Production cost vs estimate" removed (now 9 KPIs; the cost-sheet panel is gone).
- The General Manager now gets the same Production KPI dashboard from the Dashboard icon (Production Manager and General Manager only).
- The GM KPI dashboard (CRM follow-ups today, revenue, collections, pipeline, etc.) moved to Reports & Analytics → KPIs & insights → "GM KPI Dashboard". Admin only. It still uses migration_127.sql for the money and cost figures.

## v200 — KPI dashboard is the main Dashboard for the Production Manager and General Manager (no migration)
- Production Manager and General Manager: the Dashboard module now opens the Production KPI dashboard directly (Favourites on top). The icon and Back button are gone. Admin, HR and every other role keep the existing dashboard.
- Reports & Analytics → KPIs & insights: "PM KPI Dashboard" and "GM KPI Dashboard", both Admin only.

## v202 — PM / GM dashboard: report buttons + Team Leaders today (built on v200, no migration)
- The v200 KPI dashboard is unchanged. Above it: "Morning meeting report" and "Day-end report" buttons (each opens the report in a window). Below it: "Team Leaders — today's work" (orders, items, priority, output/target, live). v201's tab bar is dropped.

## v203 — Rate cards, quotation from rate card, agreement priced from measurements + product design (migration_128)
**Run `supabase/migration_128.sql`** (after 127).
- CRM & Sales → Orders & pricing → **Rate Card**, with three tabs:
  - **Product Rate Card** — standard selling prices: product, description, unit (set/piece/pair/kg/metre), rate, MOQ (blank = no MOQ), additional charges, bulk-discount tiers (rate once a quantity is reached), the classes it applies to, plus validity dates and GST % on the card. "Start with the T&P example prices" loads ₹350 / 370 / 410 / sports T-shirt / track pant.
  - **Customer-Specific Rate Cards** — negotiated prices for one school; can start as a copy of the standard card. A customer price overrides the standard price for the same product.
  - **Production Cost Sheet** — fabric, stitching, printing, labour, overhead per product, with margin ₹ and % against the rate (also shown against each customer's negotiated price). Admin, Finance, GM and PM only; Sales never gets this table.
  - Who edits: Admin, HR, GM, PM, Sales Manager. Salespeople and Finance can view the cards.
- **Quotation**: new "Fill from rate card" link above the items. Pick products from the customer's card (if any) plus the standard card; they are added as per-set prices (and MOQ / extra charge / bulk rate notes go in the notes). Typing items and prices by hand works exactly as before.
- **Order agreement**: "Calculate from measurements" counts the students per class from the order's Measurements and multiplies by the rate-card price (e.g. Classes 1–5 × ₹370). Lines are editable, extra products can be added, classes with no price are listed. The agreement print/customer page and the order's sales value then use these lines (+ GST). Without lines it works as before.
- **Order agreement now includes the product design** (Order Spec): an extra "Product design & specification" page in the printed agreement and a "Product design" card on the customer's agreement link (illustrations and specification; photos stay private). Untick "Include the product design" to leave it out.
- Class names are read as: LKG/UKG/Nursery/Pre-primary = pre-primary; 1, 1st, Class 5, V, 10th = class numbers 1–12. Anything else is reported as "not priced".
- Not built: printing the rate card itself as a PDF.

## v204 — Saved Price Estimate makes the customer's own rate card (migration_129)
**Run `supabase/migration_129.sql`** (after 128).
- Saving a Price Estimate that has a customer name creates (or updates) that customer's rate card "Estimate — <customer>" under CRM & Sales → Rate Card → Customer-Specific. Each estimate line becomes a product: a single price becomes a per-piece product; set prices ("1st to 5th 370") become per-set products with the class range read from the label (LKG/UKG/Pre-primary = pre-primary).
- It is an ordinary customer card, so it can be edited (prices, MOQ, bulk tiers, classes, add/remove products). Saving or editing an estimate again for the same customer replaces only the prices from that estimate and the same products; other products and hand edits on the card are left alone.
- Quotation → "Fill from rate card" and Order agreement → "Calculate from measurements" use the customer's card automatically (their prices first, the standard card for anything not priced).
- Order agreement has a new "Rate card to use" selector: Automatic, the Standard card, or any customer card.
- Salespeople can save estimates and get the card made (done through a function, `save_estimate_rate_card`; they still cannot edit rate cards directly). Cost figures are not copied to the card.

## v205 — Rate card products: several class groups at once, price ↔ discount, bulk discount % (migration_130)
**Run `supabase/migration_130.sql`** (after 129).
- Add / edit product: one product can be priced for **several class groups in one go** (Pre-primary–UKG, 1st–5th, 6th–10th …) — "+ Add another class group". Each group is saved as its own priced line, so the order agreement counts students per group. A class cannot have two prices for the same product (overlaps are refused).
- Each group has **List ₹, Discount %, Final / agreed ₹**, linked both ways: type list + discount → final is worked out; type the price the customer agreed → the discount % is worked out (list ₹247, agreed ₹160 → 35.22 % off). "Same agreed price for all classes" sets one price on every group.
- **Bulk-order discount**: each tier has From quantity and either a **Discount %** (off each group's price) or one **common price for all classes**; a preview shows the resulting price per group. Tiers are shown in the table with their % off.
- The final price is what quotations and agreements use (as before); the list price and discount % are kept for display. Estimate-made cards and older products work unchanged (list = final, no discount).

## v206 — Size ranges on the rate card; agreement prices fixed; design status (migration_131)
**Run `supabase/migration_131.sql`** (after 130).
- Rate card product → each price group now has **Sizes (optional)**: type your own range — `22,23,24,25`, `22-26`, `22.24.26`, `22 to 26` or `S, M, L` — it is tidied (22–26 fills in 22…26). Set the **Garment** (T-shirt / Shirt / Pant / Short / Skirt; picked automatically from the product name). Price groups may be by class, by size, or both (e.g. Classes 1–5, sizes 22–26 = ₹150; sizes 28–32 = ₹170). A class/size can only have one price per product.
- Order agreement "Calculate from measurements" counts students per class and, for size-priced groups, only those whose **measured size** (for that garment) is in the range.
- **Fix – prices not showing**: cards made from a Price Estimate hold per-piece products (no classes) and were skipped, leaving the agreement empty. They are now matched to the order's items by garment (T-shirt/Pant/Short/Skirt, best match on the product wording) and priced with the order quantity. The agreement now prices itself when opened (nothing saved yet) and whenever you pick another rate card, and always says why when nothing matches.
- **Order spec on the agreement**: the form now shows "Product design on file: …" or a warning when the order has no saved design (Order Spec must be saved for it to print). The Print button waits until the design has loaded.
- A price typed above the list price becomes the new list price (no negative discount). Quotation picker / agreement product list show the class and size range of each line.

## v207 — Simpler measurement sheet with a Remarks column (migration_132)
**Run `supabase/migration_132.sql`** (after 131).
- Measurements → "Blank template" and the customer link's "Download blank template" / "Export student list" now contain only: Student name, Class, Section, Roll no, one **size** column per garment (Shirt, T-Shirt, Pant, Short, Skirt, Coat), and **Remarks**. The many individual measurement columns (Length, Shoulder, Chest, Waist, Sleeve …, the coloured ones) are no longer in the customer sheet — they are taken at the school and can still be entered in the app.
- **Remarks** (also read from columns named Notes / Comments / Additional details) is saved with the student (`measurement_students.notes`), shown under the student's name in Measurements, editable in Add/Edit student, imported from Excel (new "Remarks" choice in the column mapper) and included in the Excel export. The customer upload on the order link saves it too (migration_132 updates the two customer functions).
- The staff "Export Excel" keeps the full sheet (with the measurement columns) plus Remarks at the end. Old sheets that still have the measurement columns import exactly as before.

## v208 — Standard measurement chart + garments per order (migration_133)
**Run `supabase/migration_133.sql`** (after 132).
- **Garments & measurements** (unchanged) now has a **Size chart** button per garment: for each size (22, 24, 26 … or S, M, L) type the standard Length / Shoulder / Chest etc. These values fill automatically for every student with that size (shown as the grey value in the student form, and in Export Excel). Typing a value for one student still overrides the chart.
- **Garments for this order**: tick which garments (T-Shirt, Pant, Short, Skirt …) an order uses. Only those appear in the student form, the Blank template, and the customer link's template/export. None ticked = all garments (as before). A garment that already has sizes on the order stays visible.
- The Excel sheet is: Student name, Class, Section, Roll no, one **size** column per chosen garment, Remarks. No Length/Shoulder/Chest columns.
- **Old sheets still import**: the customer link and the staff import read every garment and measurement column, whether or not the garment is ticked for the order.

## v209 — Action tracker reports show every update (no migration)
- **Print** (CRM → Action tracker → Print): new "Updates (latest first)" column listing each update's date, progress %, note and who wrote it (latest 6, then "+ N earlier").
- **Morning meeting report**, section 8 (CRM & Sales — action tracker): the last column now shows the latest updates for each open action instead of being blank.

## v210 — Business Numbers report + hourly output value (no migration)
Reports & analytics → KPIs & insights → **Business Numbers** (admin, finance); also the **"Business numbers & hourly output"** tab inside **KPI Dashboard** (admin / finance).
Six formulas, with a month/quarter/year/custom range:
1. **Profit margin** = Profit ÷ Sales × 100 (sales = invoices, profit = invoices − expenditures, same as Finance & Profitability).
2. **Break-even** = Fixed costs ÷ (Price − Cost per sale), in pieces. Fixed = expenditure categories ticked as fixed (default Salary, Rent, Utilities, Machinery, Maintenance) + loan repayments; price and cost per piece come from invoiced pieces.
3. **Cash flow** = Money in − Money out (customer payments + investments − expenditures − loan repayments), by month.
4. **Customer cost vs value**: cost to win = sales/marketing spend (ticked categories, default Commission, + approved sales expense claims) ÷ new customers (first order in the period); worth = average revenue per customer × profit margin.
5. **Return on spend** = (Earned − Spent) ÷ Spent × 100.
6. **Hourly worth** = What you want to earn ÷ Hours you work (enter the monthly amount in Settings; otherwise shows profit per working hour). Working days = Mon–Sat minus public holidays; paid hours per day default 9.
**Hourly output value**: stitched pieces per hour (hourly production entries) × selling price (agreed rate, else the order's invoiced average) versus the salary of all active employees for one hour (monthly base salary ÷ working hours). Charts by day and by hour of the day; "₹ of output for every ₹1 of wages".
Settings (hours/day, wanted earning, fixed and sales categories) are remembered in the browser.

## v211 — Several T-shirt / Pant styles in one order spec (no migration)
Order spec → under T-shirt (and Pant) there is now **"+ Add another T-shirt style"** / **"+ Add another Pant style"**. A new style starts as a copy of the main one, so only the colour (and anything else that differs) needs changing. Each style has an **"Applies to"** field (e.g. Class 1–5 / Class 6–10), its own picture, colours, fabric, notes, photo and size-wise quantity.
- Fabric and accessories (collar sets, buttons, zips, thread, labels, poly bags…) are worked out **per style**, labelled with the "Applies to" text, and added to the stock check and purchase request.
- The cutting plan row for the order item holds the **total of all styles** (so it still matches the order quantity); each style's own sizes are kept in the spec and printed on the job card.
- Job card, order agreement spec page and the customer's "Product design" card show every style.
- Quality Gates and the Cutting plan card still show the main style's picture.

## v212 — Policy documents folder in HR & Workforce (no migration)
HR & Workforce → **Policy Documents** (visible to every role) opens a folder with four PDFs: the full **T&P Code of Conduct and Policy Handbook** (21 pages), and separately the **Code of Conduct**, **Prevention of Sexual Harassment (POSH)** and **Leave Policy**, plus a "Leave at a glance" table. Files are static PDFs in `public/policies/` — to publish a revised policy, replace the PDF with the same name and redeploy.
Content covers: core principles, equal opportunity, diverse & inclusive workplace, dignity & respect, dress code, human rights, child & forced labour, freedom of association, health/safety/security, right to privacy, POSH, anti-bribery & corruption, gifts & hospitality (allowed within limits), anti-money laundering, anti-slavery, conflicts of interest, casual / earned / flexi / sick / maternity leave and leave without pay.
Numbers that were not given and were proposed (please review): gift limits Rs 2,000 per occasion / Rs 5,000 per party per year, 2 flexi holidays, encashment = basic ÷ 26, effective date 1 Jan 2027.

### v212 addition — Gratuity
New **T&P Gratuity Policy** PDF (also Part E of the handbook, now 24 pages) and a **Gratuity calculator** on HR & Workforce → Policy Documents (`src/lib/gratuity.js`): wages ÷ 26 × 15 × counted years (part-year over 6 months counts as a full year), eligible after 5 years (no minimum on death/disablement), cap Rs 20 lakh. Admin/HR can pick an employee to prefill joining date and base salary (basic + DA should be entered if different).

### v212 addition — Employee Rules
New **Employee Rules, Discipline and Grievance** PDF (Part F of the handbook, now 32 pages; also its own file): do's and don'ts, attendance, department responsibilities, machine safety, quality, property, confidentiality, mobile phones, 4-level discipline, grievance, management responsibilities, recognition. Text is the owner's own, reproduced as supplied.

## v213 — Schools, organizations and cricket teams in Measurements (migration_134)
Measurements → each order has **This list is for a: School / Organization / Cricket team** (default School). It changes the wording (Student/Employee/Player, Class/Department/Team, Roll no/Employee ID/Jersey no, Section hidden for the last two), the Excel template and export columns, and the customer measurement link. Cricket template: `Team Name | Player Name | Jersey No | Jersey size | Lower size | Remarks`. Choosing Cricket team ticks the garments **Jersey** and **Lower** (added by migration_134) if none are ticked yet. Header matching also understands Team / Player Name / Jersey No / Employee ID / Department, so a team's own sheet (e.g. the CVM Jersey Sizes file) imports directly. Jersey numbers are kept as text (0007 stays 0007); a player name used in two teams stays as two players.
Run **migration_134.sql** after migration_133. Verified in the mock harness only: the CVM sheet (as CSV) imports as 84 players in 6 teams. Real .xlsx reading by exceljs, the customer link and printing were not tested.

## v214 — Communication module (chat, calling, meetings)
New top-level module **Communication** (everyone can open it).
- **Online status:** a green dot beside everyone who is logged in right now (People tab, chat list, group members, call lists).
- **Chats:** one-to-one or group. Start a group from "New group", or press "Add people" inside a one-to-one chat (it makes a new group with the extra people). Group admins add/remove members and rename the group. Unread counts show on the Chats tab and on a floating Chat button.
- **Calling:** voice or video, one-to-one or group, from a chat or from People. Others get a ringing pop-up (Accept/Decline, rings 45 s). "Add people" inside a running call rings more people. The call stays up while you move around the app (Minimise).
- **Meetings:** schedule a title, date/time, duration, voice/video, and invite everyone or chosen people. Join opens 10 minutes before the start; attendees get a banner (and a browser notification if they tapped "Alerts").
- **Database:** `supabase/migration_135.sql` (run after migration_134). Tables chat_rooms / chat_members / chat_messages / chat_calls / chat_call_invites / chat_meetings / chat_meeting_attendees. All locked from anon; members-only RLS; functions are signed-in only. Online status and call signalling use PRIVATE Realtime channels named `tp-…`.
- **Supabase setting needed:** Project Settings → Realtime → enable "Allow public access" OFF / "Realtime Authorization" ON, otherwise private channels are refused and the app will say calling is not enabled.
- **Optional TURN server** for calls that fail on some mobile networks: set `VITE_TURN_URL`, `VITE_TURN_USER`, `VITE_TURN_PASS` in Vercel.
- Limits: calls are a peer-to-peer mesh, best up to about 6 people. Ringing and calls only work while the app is open (no phone push for calls yet).

## v215 — Transport module (live auto tracking)
- New module **Transport** (all employees can open it). Free map: Leaflet + OpenStreetMap (no account/API key; loaded from cdnjs when the map opens). Each popup has an "Open in Google Maps" link.
- Admin / GM / PM / HR add autos (name, registration no., route/direction, colour) and choose the **driver**. Many autos and many routes are supported; filter by route; optional "route driven" history (1–24 h); "Follow selected auto".
- The driver opens the T&P app on their phone, goes to Transport and presses **Start sharing location**. Green = live (report within 90 s), amber = last seen, grey = off.
- Database: `supabase/migration_136.sql` (run after migration_135). Positions can only be written by the assigned driver (or a manager) through `transport_report`; everyone signed in can read; anon has no access.
- Sharing keeps running while the driver moves around the app, resumes when the app is reopened (if the phone already allowed location), and asks the screen to stay awake. Browsers pause location when the app is closed or the screen is locked — see caveats.
- `vercel.json`: Permissions-Policy now allows the microphone for this site (`microphone=(self)`); it was blocking v214 voice/video calls.

## v216 — Transport: tracking with the phone locked
A web page cannot read GPS once the screen locks, so background tracking uses the free **Traccar Client** app on the driver's phone.
- `api/transport-ingest.js` receives the phone's reports (Traccar's query/form and JSON formats) and calls `transport_ingest` with the service key. Needs `SUPABASE_SERVICE_ROLE_KEY` in Vercel (already used by other API routes).
- `migration_137.sql` (after 136): per-auto secret code (`transport_tokens`, unreadable by normal users), `transport_setup_info`, `transport_reset_token`, `transport_ingest` (service role only).
- Transport screen: driver's "My auto" card and the manager's Edit auto dialog show the Device identifier, Server URL and 10-second frequency to type into Traccar Client. Managers can reset a code.
- Phone setup: allow location "Always", disable battery optimisation for the app, switch Service status on.

## v217 — Transport: "Add auto" dialog was hidden behind the map
The map's internal layers (z-index up to 1000) covered the dialog. The map card now has its own stacking context so dialogs always sit on top.

- Run `supabase/fix_realtime_policies.sql` once if online status/calling does not work (creates the two realtime.messages policies; already part of migration_135 in this build).

## v218 — Access changes
- **Casual leave** removed from the leave request list, the leave balance and the Leave-at-a-glance table; new Casual requests are blocked in the database. Earned, sick and leave-without-pay are unchanged; old Casual requests still display.
- **Retail** is Admin-only. The Admin can tick "Retail" for any user in Users → Module access. Even then, Retail **Configuration** (shop settings, stamp-card and referral settings, QR code) is Admin-only.
- **T&P Compass** is Admin-only and can no longer be granted (existing Compass grants are removed).
- **Product deletes** (products, sizes, photos, own products) by anyone but the Admin go to the Approvals queue and need the Admin's approval (guard from migration_114 + own_products added).
- `supabase/migration_138.sql` (after 137): retail_user() = Admin or Retail-granted; Finance no longer reads retail data; Compass functions Admin-only.

## v219 — Leave: 4 casual + 4 sick a year, Jan–Dec
- Casual leave is back in the leave list: **4 days a year**; Sick leave **4 days a year** (still max 2 a month, certificate above 3 days). Both are credited in full on 1 January, lapse on 31 December and do not carry forward. Leave year = calendar year (1 Jan – 31 Dec).
- `supabase/migration_139.sql` (after 138): sets the two entitlements and removes the casual-leave block from migration_138.
- Policy PDFs (`public/policies/`) rebuilt: leave year, casual, sick, flexi lapse date and the earned-leave year-end encashment month now follow the calendar year. Policy Documents "Leave at a glance" table updated.

## v220 — Casual and sick leave earned monthly
4 casual + 4 sick a year are earned month by month: 4 ÷ 12 = 0.33 day for every **completed** month of the calendar year (1 after 3 months … 4 after 12). Joiners start from the first full month after joining. Balances reset on 1 January; no carry forward. `migration_140.sql` (after 139) switches both to monthly accrual and redefines `leave_accrued`. Policy PDFs and the Leave-at-a-glance table say the same.

## v221 — Fresh leave balances from January 2027
The new leave policy starts on 1 January 2027 and every balance starts fresh: casual and sick are earned from Jan 2027 (v220), earned leave counts days worked from 1 Jan 2027 and nothing is carried in from before 2027 (`leave_el_open` returns 0 for 2027; 2026 cannot be closed; old carry rows deleted). Policy PDFs state the start date. `migration_141.sql` after 140.

## v222 — GST module (Admin and Finance only)
New **GST** tab. Run `supabase/migration_142.sql` after `migration_141.sql`, then deploy.
- **Settings**: business GSTIN, state, Regular (monthly or quarterly/QRMP) or Composition, opening ITC balance and the month the ITC ledger starts from.
- **GSTR-1**: B2B, B2C large (inter-state unregistered above ₹1 lakh), B2C small, HSN summary, documents issued — built from order Invoices (those with a GST type set) and Retail sales. Downloads an Excel workbook laid out like the portal tables.
- **GSTR-3B**: 3.1 outward supplies, 3.2, eligible ITC, set-off (IGST credit first, then CGST/SGST) and cash payable, with a period-by-period ITC ledger and Excel download.
- **Purchases & ITC**: purchase bills with supplier GSTIN/invoice no and IGST/CGST/SGST; can bring in approved Purchase Requests that carry GST.
- **2B & IMS**: upload the GSTR-2B JSON (or a CSV) from the portal; matched with purchase bills (Matched / Mismatch / Possible match / Not in books / Not in 2B); IMS notes; Excel download.
- **Filing tracker**: standard due dates, status, ARN, tax paid, late fee, interest. **Notices**: notice register with reply due dates. **Annual**: GSTR-9 / GSTR-4 year summary.
- The app prepares figures and records filings; it does NOT file on the GST portal (that needs your own login and OTP/DSC).
