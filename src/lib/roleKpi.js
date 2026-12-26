// KPI dashboards for the Production Manager (pm) and the General Manager (gm).
// Everything is calculated from the app's own tables — nothing is typed in. Targets can be changed (kpi_targets table, keys pm_* / gm_*).
// type: "UTB" = higher is better, "LTB" = lower is better.
import { fetchAll } from "./fetchAll";
import { addCalendarDays, isWorkingDay, orderItemsRequired } from "./helpers";

const safe = async (build) => { try { return await fetchAll(build); } catch { return []; } };
const num = (x) => Number(x) || 0;
const sum = (rows, f) => rows.reduce((s, r) => s + num(f(r)), 0);
const div = (a, b) => (b > 0 ? a / b : null);
const pctOf = (a, b) => (b > 0 ? (a / b) * 100 : null);
const done = (s) => s === "Completed" || s === "Shipped";
const closed = (s) => done(s) || s === "Rejected by Customer";
const mOf = (d) => String(d || "").slice(0, 7);
const sumSizes = (o) => Object.values(o || {}).reduce((s, v) => s + num(v), 0);
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (mk) => MON[Number(mk.slice(5, 7)) - 1];
export const lastMonths = (mk, n = 6) => Array.from({ length: n }, (_, i) => { let y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - (n - 1 - i); while (m < 1) { m += 12; y -= 1; } return `${y}-${String(m).padStart(2, "0")}`; });
export const fmtINR = (n) => { const a = Math.abs(num(n)); const s = n < 0 ? "-" : ""; if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`; if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)} L`; return `${s}₹${Math.round(a).toLocaleString("en-IN")}`; };
export const fmtVal = (k, v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : k.unit === "₹" ? fmtINR(v) : `${Number(v).toLocaleString("en-IN", { minimumFractionDigits: k.dp ?? 0, maximumFractionDigits: k.dp ?? 0 })}${k.unit === "%" ? "%" : ""}`);

// ============================================================ data
export async function loadRoleKpiData(supabase, kind, today) {
  const months = lastMonths(today.slice(0, 7), 6);
  const from = `${months[0]}-01`;
  const fromTs = `${from}T00:00:00`;
  const base = await Promise.all([
    safe(() => supabase.from("orders").select("id, order_number, customer_name, status, due_date, planned_start_date, planned_end_date, order_date, items, created_at").order("id")),
    safe(() => supabase.from("order_progress").select("order_id, date, quantity, item_description").gte("date", from).order("id")),
    safe(() => supabase.from("order_deliveries").select("order_id, date, quantity").order("id")),
    safe(() => supabase.from("order_assignments").select("id, order_id, item_description, work_date, target_qty, priority, pm_status, tl_status, tl_employee_id").gte("work_date", from).order("id")),
    safe(() => supabase.from("cutting_entries").select("id, order_id, cut_date, sizes, status").gte("cut_date", from).order("id")),
    safe(() => supabase.from("cutting_damage").select("order_id, damage_date, total").gte("damage_date", from).order("id")),
    safe(() => supabase.from("quality_inspections").select("order_id, decision, inspected_qty, defective_qty, created_at").gte("created_at", fromTs).order("id")),
    safe(() => supabase.from("quality_gate_checks").select("order_id, gate, decision, created_at").gte("created_at", fromTs).order("id")),
    safe(() => supabase.from("quality_flow_log").select("order_id, created_at").gte("created_at", fromTs).order("id")),
    safe(() => supabase.from("attendance").select("employee_id, date, status").gte("date", from).order("id")),
    safe(() => supabase.from("employees").select("id, name, role, status").order("id")),
    safe(() => supabase.from("order_labor").select("employee_id, work_date, order_id").gte("work_date", from).order("id")),
    safe(() => supabase.from("inventory_machines").select("quantity, working_condition").order("id")),
    safe(() => supabase.from("inventory_fabric").select("id, fabric_type, color, stock_kg, stock_meters, exhausted_at").order("id")),
    safe(() => supabase.from("purchase_requests").select("id, request_no, category, item, amount, status, created_at, gm_approved_at, finance_approved_at, admin_approved_at, received_at, expected_arrival, order_id, vendor, requested_by_name").order("created_at", { ascending: false }).limit(500)),
    safe(() => supabase.from("kpi_targets").select("kpi_key, target")),
    supabase.rpc("role_kpi_cost", { p_limit: 40 }).then((r) => (r.error ? { error: r.error.message, rows: [] } : { rows: r.data || [] })).catch((e) => ({ error: String(e), rows: [] })),
  ]);
  const [orders, progress, dels, assigns, cuts, damage, insp, gates, flows, att, emps, labor, machines, fabrics, prs, tg, cost] = base;
  const d = { orders, progress, dels, assigns, cuts, damage, insp, gates, flows, att, emps, labor, machines, fabrics, prs, cost, months, today,
    targets: Object.fromEntries(tg.map((t) => [t.kpi_key, num(t.target)])) };
  if (kind === "pm") {
    const [lots, flow, cutSubmitted] = await Promise.all([
      safe(() => supabase.from("dispatch_lots").select("id, order_id, lot_no, status").in("status", ["Pending QC", "Pending PM"]).order("id")),
      safe(() => supabase.from("order_flow").select("order_id, pm_review_status, gate2_status, first_piece_status").order("order_id")),
      safe(() => supabase.from("cutting_entries").select("id, order_id, item_description, cut_date, status").eq("status", "Submitted").order("id")),
    ]);
    Object.assign(d, { lots, flow, cutSubmitted });
  } else {
    const [leads, actions, quotes, sales, feedback, lots, leaves, rpc] = await Promise.all([
      safe(() => supabase.from("sales_leads").select("id, lead_number, company_name, lead_type, status, estimated_value, quotation_value, next_followup_date, salesperson_id, created_at, expected_order_date").order("id")),
      safe(() => supabase.from("lead_actions").select("id, lead_id, action, due_date, assigned_to, status, kind").eq("status", "Open").order("due_date")),
      safe(() => supabase.from("lead_quotations").select("id, status, total, quote_date").gte("quote_date", from).order("id")),
      safe(() => supabase.from("sales_targets").select("employee_id, month, target, achieved").gte("month", months[0]).order("id")),
      safe(() => supabase.from("order_feedback").select("order_id, ratings, would_reorder, delivery_timing, issues, submitted_at").gte("submitted_at", fromTs).order("id")),
      safe(() => supabase.from("dispatch_lots").select("id, order_id, lot_no, status").eq("status", "Pending GM").order("id")),
      safe(() => supabase.from("leave_requests").select("id, employee_id, start_date, status").eq("status", "Pending").order("id")),
      supabase.rpc("gm_kpi_finance", { p_months: 6 }).then((r) => (r.error ? { error: r.error.message } : { data: r.data })).catch((e) => ({ error: String(e) })),
    ]);
    Object.assign(d, { leads, actions, quotes, sales, feedback, lots, leaves, fin: rpc.data || null, finError: rpc.error || null });
  }
  return d;
}

// ============================================================ shared helpers
function prep(d) {
  const lastDel = {};
  d.dels.forEach((x) => { if (x.date > (lastDel[x.order_id] || "")) lastDel[x.order_id] = x.date; });
  const produced = {}, pg = {};
  d.progress.forEach((p) => {
    produced[p.order_id] = (produced[p.order_id] || 0) + num(p.quantity);
    const k = `${p.order_id}|${p.date}`; const o = (pg[k] = pg[k] || { total: 0, byItem: {} });
    o.total += num(p.quantity); o.byItem[p.item_description] = (o.byItem[p.item_description] || 0) + num(p.quantity);
  });
  const orderById = Object.fromEntries(d.orders.map((o) => [o.id, o]));
  const activeEmp = d.emps.filter((e) => (e.status || "Active") !== "Inactive");
  const machineCount = sum(d.machines.filter((m) => (m.working_condition || "Working") === "Working"), (m) => m.quantity) || 0;
  return { ...d, lastDel, produced, pg, orderById, empCount: activeEmp.length, machineCount };
}
const orderLabel = (o) => (o ? `${o.order_number || "—"} — ${o.customer_name || ""}` : "—");

// operator-days on the given dates: people assigned to orders (Order labour); if none are recorded, staff marked present
const crewDays = (d, days) => {
  const crew = new Set(d.labor.filter((l) => days.includes(l.work_date)).map((l) => `${l.employee_id}|${l.work_date}`)).size;
  return crew || d.att.filter((a) => days.includes(a.date) && (a.status === "Present" || a.status === "Half Day")).length;
};
// ---- calculators, each for one month key
const C = {
  on_time: (d, m) => { const r = d.orders.filter((o) => done(o.status) && o.due_date && d.lastDel[o.id] && mOf(d.lastDel[o.id]) === m); return r.length ? (r.filter((o) => d.lastDel[o.id] <= o.due_date).length / r.length) * 100 : null; },
  prod_ach: (d, m) => {
    const groups = {};
    d.assigns.filter((a) => mOf(a.work_date) === m && a.work_date <= d.today && a.pm_status === "Accepted" && a.tl_status !== "Declined" && num(a.target_qty) > 0)
      .forEach((a) => { const k = `${a.order_id}|${a.work_date}`; (groups[k] = groups[k] || []).push(a); });
    let planned = 0, actual = 0;
    Object.entries(groups).forEach(([k, list]) => {
      planned += sum(list, (a) => a.target_qty);
      const g = d.pg[k]; if (!g) return;
      actual += list.some((a) => !a.item_description) ? g.total : [...new Set(list.map((a) => a.item_description))].reduce((s, it) => s + (g.byItem[it] || 0), 0);
    });
    return pctOf(actual, planned);
  },
  cut_waste: (d, m) => pctOf(sum(d.damage.filter((x) => mOf(x.damage_date) === m), (x) => x.total), sum(d.cuts.filter((c) => mOf(c.cut_date) === m && c.status !== "Rejected"), (c) => sumSizes(c.sizes)) + sum(d.damage.filter((x) => mOf(x.damage_date) === m), (x) => x.total)),
  defect: (d, m) => { const x = d.insp.filter((i) => mOf(i.created_at) === m); return pctOf(sum(x, (i) => i.defective_qty), sum(x, (i) => i.inspected_qty)); },
  rework: (d, m) => pctOf(d.flows.filter((f) => mOf(f.created_at) === m).length, d.gates.filter((g) => mOf(g.created_at) === m).length + d.insp.filter((i) => mOf(i.created_at) === m).length),
  productivity: (d, m) => {
    const rows = d.progress.filter((p) => mOf(p.date) === m && num(p.quantity) > 0 && isWorkingDay(p.date));
    const days = [...new Set(rows.map((p) => p.date))];
    if (!days.length) return null;
    return div(sum(rows, (p) => p.quantity), crewDays(d, days));
  },
  machine_util: (d, m) => {
    const rows = d.progress.filter((p) => mOf(p.date) === m && num(p.quantity) > 0 && isWorkingDay(p.date));
    const days = [...new Set(rows.map((p) => p.date))];
    if (!days.length || !d.machineCount) return null;
    const crew = crewDays(d, days);
    return crew ? Math.min(100, ((crew / days.length) / d.machineCount) * 100) : null;
  },
  completion: (d, m) => { const r = d.orders.filter((o) => { const pe = o.planned_end_date || o.due_date; return pe && mOf(pe) === m && pe <= d.today && o.status !== "Rejected by Customer"; }); return r.length ? (r.filter((o) => done(o.status) && d.lastDel[o.id] && d.lastDel[o.id] <= (o.planned_end_date || o.due_date)).length / r.length) * 100 : null; },
  attendance: (d, m) => { const x = d.att.filter((a) => mOf(a.date) === m && isWorkingDay(a.date)); const days = new Set(x.map((a) => a.date)).size; return pctOf(sum(x, (a) => (a.status === "Present" ? 1 : a.status === "Half Day" ? 0.5 : 0)), days * d.empCount); },
  rating: (d, m) => { const x = d.feedback.filter((f) => mOf(f.submitted_at) === m); const v = x.flatMap((f) => Object.values(f.ratings || {}).map(Number).filter((n) => n > 0)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; },
  lead_conv: (d, m) => { const x = d.leads.filter((l) => mOf(l.created_at) === m); return x.length ? (x.filter((l) => ["Won", "Order Created"].includes(l.status)).length / x.length) * 100 : null; },
};
const series = (fn, d) => d.months.map((m) => fn(d, m));
const tone = (k, v, target) => (v === null || v === undefined ? "none" : (k.type === "UTB" ? v >= target : v <= target) ? "good" : (k.type === "UTB" ? v >= target * 0.8 : v <= target * 1.25) ? "warn" : "bad");

// ============================================================ shared open-order analysis
function orderRisks(d) {
  const open = d.orders.filter((o) => !closed(o.status));
  const lastWeek = addCalendarDays(d.today, -7);
  const rateByOrder = {};
  d.progress.forEach((p) => { if (p.date > lastWeek && p.date <= d.today) rateByOrder[p.order_id] = (rateByOrder[p.order_id] || 0) + num(p.quantity); });
  return open.map((o) => {
    const req = orderItemsRequired(o.items || []), got = d.produced[o.id] || 0, left = Math.max(0, req - got);
    let days = 0; if (o.due_date && o.due_date > d.today) for (let t = d.today; t < o.due_date; ) { t = addCalendarDays(t, 1); if (isWorkingDay(t)) days++; }
    const rate = (rateByOrder[o.id] || 0) / 6;
    const overdue = !!o.due_date && o.due_date < d.today;
    const need = days > 0 ? left / days : left;
    const risk = overdue ? "Overdue" : !o.due_date ? "No due date" : left > 0 && days === 0 ? "Due today" : left > 0 && need > Math.max(rate, 1) * 1.1 ? "At risk" : "On track";
    return { id: o.id, label: orderLabel(o), status: o.status, due: o.due_date, req, got, left, pct: req ? Math.min(100, (got / req) * 100) : null, needPerDay: need, ratePerDay: rate, daysLeft: days, risk };
  }).sort((a, b) => ({ Overdue: 0, "Due today": 1, "At risk": 2, "No due date": 3, "On track": 4 }[a.risk] - { Overdue: 0, "Due today": 1, "At risk": 2, "No due date": 3, "On track": 4 }[b.risk]) || String(a.due).localeCompare(String(b.due)));
}
const costSummary = (d) => {
  const rows = (d.cost?.rows || []).map((r) => ({ ...r, estimate: num(r.estimate), actual: num(r.actual), over: num(r.actual) - num(r.estimate) })).filter((r) => r.estimate > 0);
  return { rows, est: sum(rows, (r) => r.estimate), act: sum(rows, (r) => r.actual), error: d.cost?.error || null };
};
const stockLines = (d) => d.fabrics.filter((f) => !f.exhausted_at && num(f.stock_kg) < 10 && num(f.stock_meters) < 10);
const lateDeliveries = (d) => d.prs.filter((r) => r.status === "Approved" && !r.received_at && r.expected_arrival && r.expected_arrival < d.today);

// ============================================================ Production Manager
const PM_DEFS = [
  { key: "pm_on_time", group: "Delivery", name: "On-time delivery", unit: "%", type: "UTB", target: 90, dp: 1, fn: C.on_time, hint: "Orders delivered on or before the due date, by month of delivery." },
  { key: "pm_prod_ach", group: "Production", name: "Production achievement", unit: "%", type: "UTB", target: 90, dp: 1, fn: C.prod_ach, hint: "Pieces made versus the targets planned in Order Assignment (accepted assignments up to today)." },
  { key: "pm_cut_waste", group: "Cutting", name: "Cutting damage (fabric wastage)", unit: "%", type: "LTB", target: 2, dp: 1, fn: C.cut_waste, hint: "Damaged pieces logged in cutting ÷ (pieces cut + damaged)." },
  { key: "pm_defect", group: "Quality", name: "Quality rejection", unit: "%", type: "LTB", target: 3, dp: 1, fn: C.defect, hint: "Defective ÷ inspected pieces in Quality inspections." },
  { key: "pm_rework", group: "Quality", name: "Rework rate", unit: "%", type: "LTB", target: 10, dp: 1, fn: C.rework, hint: "Orders sent back a stage ÷ quality checks (gates + inspections)." },
  { key: "pm_productivity", group: "Workforce", name: "Labour productivity", unit: "pcs", type: "UTB", target: 40, dp: 0, fn: C.productivity, hint: "Pieces per operator per day (operators assigned to orders; attendance if none are assigned)." },
  { key: "pm_machine", group: "Workforce", name: "Machine utilisation", unit: "%", type: "UTB", target: 80, dp: 0, fn: C.machine_util, hint: "Operators working per day ÷ working machines in Inventory (an estimate — machine run-time is not recorded)." },
  { key: "pm_cost", group: "Cost", name: "Production cost vs estimate", unit: "%", type: "LTB", target: 100, dp: 0, fn: null, hint: "Actual cost ÷ cost sheet for the latest orders with a cost sheet (100% = on budget)." },
  { key: "pm_completion", group: "Delivery", name: "Order completion on plan", unit: "%", type: "UTB", target: 90, dp: 1, fn: C.completion, hint: "Orders whose planned end fell in the month and finished by that date." },
  { key: "pm_shortage", group: "Materials", name: "Material shortages", unit: "lines", type: "LTB", target: 0, dp: 0, fn: null, hint: "Fabric lines under 10 kg and 10 m, plus approved purchases not delivered by their expected date." },
];

export function pmDashboard(raw) {
  const d = prep(raw), { today } = d, mk = today.slice(0, 7);
  const risks = orderRisks(d), cost = costSummary(d), low = stockLines(d), late = lateDeliveries(d);
  const kpis = PM_DEFS.map((k, i) => {
    const target = d.targets[k.key] ?? k.target;
    let value, ser;
    if (k.key === "pm_cost") { value = cost.est > 0 ? (cost.act / cost.est) * 100 : null; ser = null; }
    else if (k.key === "pm_shortage") { value = low.length + late.length; ser = null; }
    else { ser = series(k.fn, d); value = ser[ser.length - 1]; }
    return { ...k, n: i + 1, target, value, series: ser, tone: tone(k, value, target) };
  });
  const todayRows = d.assigns.filter((a) => a.work_date === today && a.pm_status === "Accepted" && a.tl_status !== "Declined");
  const todayDone = (() => { const g = d.pg; let s = 0; const seen = new Set(); todayRows.forEach((a) => { const k = `${a.order_id}|${a.work_date}`; if (seen.has(k)) return; seen.add(k); s += g[k]?.total || 0; }); return s; })();
  const todayTarget = sum(todayRows, (a) => a.target_qty);
  const present = d.att.filter((a) => a.date === today && (a.status === "Present" || a.status === "Half Day")).length;
  const noOutput = [...new Set(todayRows.map((a) => a.order_id))].filter((id) => !(d.pg[`${id}|${today}`]?.total > 0)).map((id) => orderLabel(d.orderById[id]));
  const notStartedSoon = d.orders.filter((o) => o.status === "Not Started" && o.due_date && o.due_date >= today && o.due_date <= addCalendarDays(today, 7));
  const pendingAssign = d.assigns.filter((a) => a.pm_status === "Pending PM");
  const lotsPm = d.lots.filter((l) => l.status === "Pending PM");
  const reviews = d.flow.filter((f) => f.pm_review_status === "Pending");
  const actions = [
    { id: "overdue", sev: "bad", count: risks.filter((r) => r.risk === "Overdue").length, text: "orders are past their due date", kpi: "pm_on_time", go: ["production", "orders"], items: risks.filter((r) => r.risk === "Overdue").map((r) => `${r.label} — due ${r.due}, ${r.left} pcs left`) },
    { id: "risk", sev: "warn", count: risks.filter((r) => r.risk === "At risk" || r.risk === "Due today").length, text: "orders are at risk of missing the delivery date (need more pieces per day than the team is making)", kpi: "pm_prod_ach", go: ["production", "assignment"], items: risks.filter((r) => r.risk === "At risk" || r.risk === "Due today").map((r) => `${r.label} — needs ${Math.ceil(r.needPerDay)} pcs/day, team makes ${Math.round(r.ratePerDay)}`) },
    { id: "nostart", sev: "warn", count: notStartedSoon.length, text: "orders are due within 7 days but not started", kpi: "pm_completion", go: ["production", "orders"], items: notStartedSoon.map((o) => `${orderLabel(o)} — due ${o.due_date}`) },
    { id: "pendassign", sev: "info", count: pendingAssign.length, text: "assignments from the GM wait for your acceptance", kpi: "pm_prod_ach", go: ["production", "assignment"], items: [] },
    { id: "nooutput", sev: "warn", count: noOutput.length, text: "planned orders have no output logged today", kpi: "pm_prod_ach", go: ["production", "output"], items: noOutput },
    { id: "cutreview", sev: "info", count: d.cutSubmitted.length, text: "cutting entries wait for your review", kpi: "pm_cut_waste", go: ["production", "cutting"], items: d.cutSubmitted.slice(0, 8).map((c) => `${orderLabel(d.orderById[c.order_id])} — ${c.item_description}`) },
    { id: "qreview", sev: "info", count: reviews.length, text: "completed orders wait for your quality review", kpi: "pm_rework", go: ["production", "quality"], items: reviews.map((f) => orderLabel(d.orderById[f.order_id])) },
    { id: "lots", sev: "info", count: lotsPm.length, text: "dispatch lots wait for your approval", kpi: "pm_on_time", go: ["approvals", "approvals"], items: lotsPm.map((l) => `${orderLabel(d.orderById[l.order_id])} — lot ${l.lot_no}`) },
    { id: "late", sev: "bad", count: late.length, text: "approved purchases are late (expected date passed, not received)", kpi: "pm_shortage", go: ["inventory", "purchase"], items: late.map((r) => `PR-${String(r.request_no || 0).padStart(4, "0")} ${r.item} — expected ${r.expected_arrival}`) },
    { id: "lowstock", sev: "warn", count: low.length, text: "fabric lines are running low (under 10 kg and 10 m)", kpi: "pm_shortage", go: ["inventory", "inventory"], items: low.map((f) => `${f.fabric_type}${f.color ? ` ${f.color}` : ""} — ${num(f.stock_kg)} kg / ${num(f.stock_meters)} m`) },
  ].filter((a) => a.count > 0);
  return { kind: "pm", mk, months: d.months, kpis, actions, risks, cost, low, late,
    today: { done: todayDone, target: todayTarget, present, staff: d.empCount, planned: todayRows.length },
    outputSeries: d.months.map((m) => sum(d.progress.filter((p) => mOf(p.date) === m), (p) => p.quantity)),
    statusCounts: countBy(d.orders.filter((o) => !closed(o.status)), (o) => o.status),
    qualityMix: { inspected: sum(d.insp.filter((i) => mOf(i.created_at) === mk), (i) => i.inspected_qty), defective: sum(d.insp.filter((i) => mOf(i.created_at) === mk), (i) => i.defective_qty) },
    attendanceSeries: series(C.attendance, d) };
}
const countBy = (rows, f) => { const o = {}; rows.forEach((r) => { const k = f(r) || "—"; o[k] = (o[k] || 0) + 1; }); return o; };

// ============================================================ General Manager
const GM_DEFS = [
  { key: "gm_revenue", group: "Revenue growth", name: "Revenue vs sales target", unit: "%", type: "UTB", target: 100, dp: 0, hint: "Invoiced revenue this month ÷ the sales targets set for the month." },
  { key: "gm_margin", group: "Profitability", name: "Margin (invoiced − spent)", unit: "%", type: "UTB", target: 15, dp: 1, hint: "(Invoiced revenue − expenditure) ÷ invoiced revenue for the month." },
  { key: "gm_on_time", group: "Order delivery", name: "On-time delivery", unit: "%", type: "UTB", target: 90, dp: 1, fn: C.on_time, hint: "Orders delivered on or before the due date." },
  { key: "gm_prod", group: "Production efficiency", name: "Production achievement", unit: "%", type: "UTB", target: 90, dp: 1, fn: C.prod_ach, hint: "Pieces made versus planned targets." },
  { key: "gm_defect", group: "Quality", name: "Quality rejection", unit: "%", type: "LTB", target: 3, dp: 1, fn: C.defect, hint: "Defective ÷ inspected pieces." },
  { key: "gm_rating", group: "Customer satisfaction", name: "Customer rating (out of 5)", unit: "★", type: "UTB", target: 4, dp: 1, fn: C.rating, hint: "Average of the ratings customers gave in order feedback." },
  { key: "gm_productivity", group: "Employee productivity", name: "Pieces per operator per day", unit: "pcs", type: "UTB", target: 40, dp: 0, fn: C.productivity, hint: "Output ÷ operators working." },
  { key: "gm_inventory", group: "Inventory control", name: "Stock risks", unit: "lines", type: "LTB", target: 0, dp: 0, fn: null, hint: "Fabric lines under 10 kg and 10 m plus late purchase deliveries." },
  { key: "gm_cost", group: "Cost control", name: "Actual cost vs cost sheet", unit: "%", type: "LTB", target: 100, dp: 0, fn: null, hint: "Actual ÷ recorded cost sheet for the latest orders (100% = on budget)." },
  { key: "gm_collect", group: "Collections", name: "Collection efficiency", unit: "%", type: "UTB", target: 90, dp: 0, hint: "Payments received ÷ invoiced in the month." },
  { key: "gm_followups", group: "Sales follow-ups", name: "Overdue CRM follow-ups", unit: "actions", type: "LTB", target: 0, dp: 0, fn: null, hint: "Open lead actions whose due date has passed." },
];

export function gmDashboard(raw) {
  const d = prep(raw), { today } = d, mk = today.slice(0, 7), prevMk = d.months[d.months.length - 2];
  const fin = d.fin, fm = Object.fromEntries((fin?.months || []).map((x) => [x.month, x]));
  const finSeries = (f) => d.months.map((m) => (fm[m] ? num(fm[m][f]) : null));
  const rev = finSeries("revenue"), col = finSeries("collected"), exp = finSeries("expenses");
  const target = (m) => sum(d.sales.filter((s) => s.month === m), (s) => s.target);
  const risks = orderRisks(d), cost = costSummary(d), low = stockLines(d), late = lateDeliveries(d);
  const leadById = Object.fromEntries(d.leads.map((l) => [l.id, l]));
  const empById = Object.fromEntries(d.emps.map((e) => [e.id, e]));
  const openLead = (l) => !["Won", "Lost", "Order Created"].includes(l.status);
  // CRM follow-ups: lead actions (and leads' next follow-up dates) that fall today or earlier
  const actToday = d.actions.filter((a) => a.due_date === today).map((a) => ({ lead: leadById[a.lead_id]?.company_name || "Lead", text: a.action, who: empById[a.assigned_to]?.name || empById[leadById[a.lead_id]?.salesperson_id]?.name || "" }));
  const leadsWithActToday = new Set(d.actions.filter((a) => a.due_date === today).map((a) => a.lead_id));
  const leadToday = d.leads.filter((l) => openLead(l) && l.next_followup_date === today && !leadsWithActToday.has(l.id)).map((l) => ({ lead: l.company_name, text: `Follow-up planned (${l.status})`, who: empById[l.salesperson_id]?.name || "" }));
  const followToday = [...actToday, ...leadToday];
  const actOver = d.actions.filter((a) => a.due_date && a.due_date < today).map((a) => ({ lead: leadById[a.lead_id]?.company_name || "Lead", text: a.action, due: a.due_date, who: empById[a.assigned_to]?.name || "" }));
  const overLeadIds = new Set(d.actions.filter((a) => a.due_date && a.due_date < today).map((a) => a.lead_id));
  const leadOver = d.leads.filter((l) => openLead(l) && l.next_followup_date && l.next_followup_date < today && !overLeadIds.has(l.id)).map((l) => ({ lead: l.company_name, text: `Follow-up was planned for ${l.next_followup_date}`, due: l.next_followup_date, who: empById[l.salesperson_id]?.name || "" }));
  const followOver = [...actOver, ...leadOver];
  const openLeads = d.leads.filter(openLead);
  const pipeline = ["New", "Contacted", "Interested", "Quotation Sent"].map((s) => [s, d.leads.filter((l) => l.status === s).length]);
  const pipeValue = sum(openLeads, (l) => num(l.quotation_value) || num(l.estimated_value));
  const quotesM = d.quotes.filter((q) => mOf(q.quote_date) === mk);
  const prGm = d.prs.filter((r) => r.status === "Pending" && !r.gm_approved_at);
  const prWait = d.prs.filter((r) => r.status === "Approved" && !r.received_at);
  const feedM = d.feedback.filter((f) => mOf(f.submitted_at) === mk);
  const issues = d.feedback.filter((f) => String(f.issues || "").trim());
  const present = d.att.filter((a) => a.date === today && (a.status === "Present" || a.status === "Half Day")).length;
  const marked = d.att.filter((a) => a.date === today).length;
  const monthRev = rev[rev.length - 1], monthExp = exp[exp.length - 1], monthCol = col[col.length - 1];
  const kpis = GM_DEFS.map((k, i) => {
    const tgt = d.targets[k.key] ?? k.target; let value, ser;
    if (k.key === "gm_revenue") { ser = d.months.map((m, j) => { const t = target(m); return t > 0 && rev[j] !== null ? (rev[j] / t) * 100 : null; }); value = ser[ser.length - 1]; }
    else if (k.key === "gm_margin") { ser = d.months.map((m, j) => (rev[j] > 0 ? ((rev[j] - exp[j]) / rev[j]) * 100 : null)); value = ser[ser.length - 1]; }
    else if (k.key === "gm_collect") { ser = d.months.map((m, j) => (rev[j] > 0 ? (col[j] / rev[j]) * 100 : null)); value = ser[ser.length - 1]; }
    else if (k.key === "gm_inventory") { value = low.length + late.length; ser = null; }
    else if (k.key === "gm_cost") { value = cost.est > 0 ? (cost.act / cost.est) * 100 : null; ser = null; }
    else if (k.key === "gm_followups") { value = followOver.length; ser = null; }
    else { ser = series(k.fn, d); value = ser[ser.length - 1]; }
    return { ...k, n: i + 1, target: tgt, value, series: ser, tone: tone(k, value, tgt) };
  });
  const lotsGm = d.lots;
  const leavesP = d.leaves;
  const actions = [
    { id: "follow_today", sev: "info", count: followToday.length, text: "CRM follow-ups are planned for today", kpi: "gm_followups", go: ["sales", "actions"], items: followToday.map((f) => `${f.lead} — ${f.text}${f.who ? ` (${f.who})` : ""}`) },
    { id: "follow_over", sev: "bad", count: followOver.length, text: "CRM follow-ups are overdue", kpi: "gm_followups", go: ["sales", "actions"], items: followOver.slice(0, 12).map((f) => `${f.lead} — ${f.text} (due ${f.due})`) },
    { id: "pr_gm", sev: "info", count: prGm.length, text: "purchase requests wait for your approval", kpi: "gm_inventory", go: ["inventory", "purchase"], items: prGm.map((r) => `PR-${String(r.request_no || 0).padStart(4, "0")} ${r.item} — ${fmtINR(r.amount)}`) },
    { id: "lots", sev: "info", count: lotsGm.length, text: "dispatch lots wait for your approval", kpi: "gm_on_time", go: ["approvals", "approvals"], items: lotsGm.map((l) => `${orderLabel(d.orderById[l.order_id])} — lot ${l.lot_no}`) },
    { id: "overdue", sev: "bad", count: risks.filter((r) => r.risk === "Overdue").length, text: "orders are past their due date", kpi: "gm_on_time", go: ["production", "orders"], items: risks.filter((r) => r.risk === "Overdue").map((r) => `${r.label} — due ${r.due}, ${r.left} pcs left`) },
    { id: "risk", sev: "warn", count: risks.filter((r) => r.risk === "At risk" || r.risk === "Due today").length, text: "orders may miss their delivery date", kpi: "gm_prod", go: ["production", "orders"], items: risks.filter((r) => r.risk === "At risk" || r.risk === "Due today").map((r) => `${r.label} — needs ${Math.ceil(r.needPerDay)} pcs/day, team makes ${Math.round(r.ratePerDay)}`) },
    { id: "outstanding", sev: "warn", count: (fin?.outstanding || []).length, text: `customers owe ${fmtINR(fin?.outstanding_total || 0)} (largest balances)`, kpi: "gm_collect", go: null, items: (fin?.outstanding || []).map((o) => `${o.order_number} ${o.customer_name} — ${fmtINR(o.balance)}`) },
    { id: "late", sev: "bad", count: late.length, text: "approved purchases are late", kpi: "gm_inventory", go: ["inventory", "purchase"], items: late.map((r) => `PR-${String(r.request_no || 0).padStart(4, "0")} ${r.item} — expected ${r.expected_arrival}`) },
    { id: "lowstock", sev: "warn", count: low.length, text: "fabric lines are running low", kpi: "gm_inventory", go: ["inventory", "inventory"], items: low.map((f) => `${f.fabric_type}${f.color ? ` ${f.color}` : ""} — ${num(f.stock_kg)} kg / ${num(f.stock_meters)} m`) },
    { id: "leaves", sev: "info", count: leavesP.length, text: "leave requests are pending", kpi: null, go: ["hr", "leave-requests"], items: leavesP.map((l) => `${empById[l.employee_id]?.name || "Employee"} — from ${l.start_date}`) },
  ].filter((a) => a.count > 0);
  return { kind: "gm", mk, months: d.months, kpis, actions, risks, cost, low, late, fin, finError: d.finError,
    money: { rev, col, exp, month: { revenue: monthRev, expenses: monthExp, collected: monthCol, prevRevenue: rev[rev.length - 2] ?? null, profit: monthRev !== null && monthRev !== undefined ? monthRev - (monthExp || 0) : null }, outstanding: fin?.outstanding_total ?? null },
    crm: { today: followToday, overdue: followOver, pipeline, pipeValue, openLeads: openLeads.length, newThisMonth: d.leads.filter((l) => mOf(l.created_at) === mk).length, quotesSent: quotesM.length, quotesAccepted: quotesM.filter((q) => q.status === "Accepted").length, quoteValue: sum(quotesM, (q) => q.total), convSeries: series(C.lead_conv, d), target: target(mk), achieved: sum(d.sales.filter((s) => s.month === mk), (s) => s.achieved) },
    production: { outputSeries: d.months.map((m) => sum(d.progress.filter((p) => mOf(p.date) === m), (p) => p.quantity)), statusCounts: countBy(d.orders.filter((o) => !closed(o.status)), (o) => o.status), open: risks.length },
    people: { present, marked, staff: d.empCount, attendanceSeries: series(C.attendance, d), leaves: leavesP.length },
    quality: { defectSeries: series(C.defect, d), feedbackCount: feedM.length, reorderYes: feedM.filter((f) => f.would_reorder === "Yes").length, issues: issues.length, ratingSeries: series(C.rating, d) },
    purchases: { pendingGm: prGm.length, pendingGmValue: sum(prGm, (r) => r.amount), awaiting: prWait.length, awaitingValue: sum(prWait, (r) => r.amount) },
    prevMk };
}

export const PM_KEYS = PM_DEFS.map((k) => k.key);
export const GM_KEYS = GM_DEFS.map((k) => k.key);
