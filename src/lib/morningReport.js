// Daily morning meeting report: everything the managers need to walk through at the start of the day.
// buildMorningReport(raw, today) is pure (no database calls) so it can be tested with plain data.
export const OPEN_STAGES = ["Not Started", "Cutting", "Stitching", "Finishing", "Ironing"];
const CLOSED = ["Completed", "Shipped", "Rejected by Customer"];
const num = (v) => Number(v) || 0;
const sumVals = (o) => Object.values(o || {}).reduce((t, v) => t + num(v), 0);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const orderQty = (o) => (o.items || []).reduce((t, i) => t + num(i.quantity), 0);

export function buildMorningReport(raw, today) {
  const orders = raw.orders || [];
  const byId = Object.fromEntries(orders.map((o) => [o.id, o]));
  const label = (o) => (o ? `${o.order_number} — ${o.customer_name}` : "—");
  const cutting = (raw.cutting || []).filter((c) => c.status !== "Rejected");
  const progress = raw.progress || [];

  // totals per order (cut, produced) and per order+item
  const cutBy = {}, doneBy = {}, cutItem = {}, doneItem = {}, sizeCut = {}, sizeDone = {};
  cutting.forEach((c) => {
    const k = `${c.order_id}|${norm(c.item_description)}`; const t = sumVals(c.sizes);
    cutBy[c.order_id] = (cutBy[c.order_id] || 0) + t; cutItem[k] = (cutItem[k] || 0) + t;
    Object.entries(c.sizes || {}).forEach(([s, v]) => { sizeCut[`${k}|${s}`] = (sizeCut[`${k}|${s}`] || 0) + num(v); });
    Object.entries(c.completed_sizes || {}).forEach(([s, v]) => { sizeDone[`${k}|${s}`] = (sizeDone[`${k}|${s}`] || 0) + num(v); });
  });
  progress.forEach((p) => { const k = `${p.order_id}|${norm(p.item_description)}`; doneBy[p.order_id] = (doneBy[p.order_id] || 0) + num(p.quantity); doneItem[k] = (doneItem[k] || 0) + num(p.quantity); });

  // 1. open orders by stage
  const open = orders.filter((o) => !CLOSED.includes(o.status)).map((o) => {
    const due = o.due_date || null; const left = due ? daysBetween(today, due) : null; const qty = orderQty(o);
    return { id: o.id, label: label(o), order_number: o.order_number, customer: o.customer_name, status: o.status, qty, cut: cutBy[o.id] || 0, done: doneBy[o.id] || 0, due, daysLeft: left, late: left != null && left < 0, quality: o.quality_status || "" };
  }).sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
  const byStage = Object.fromEntries(OPEN_STAGES.map((s) => [s, open.filter((o) => o.status === s)]));

  // 2. escalated: alerts the system has escalated + orders past their delivery date
  const escalatedAlerts = (raw.alerts || []).filter((a) => a.escalated).map((a) => ({ kind: a.kind, order: a.order_number || "", message: a.message, hours: num(a.age_hours) }));
  const overdueOrders = open.filter((o) => o.late);

  // 3. cut vs stitched mismatches (open orders only)
  const mismatches = [];
  orders.filter((o) => !CLOSED.includes(o.status)).forEach((o) => {
    const advanced = ["Stitching", "Finishing", "Ironing"].includes(o.status);
    (o.items || []).forEach((it) => {
      const k = `${o.id}|${norm(it.description)}`; const ord = num(it.quantity), cut = cutItem[k] || 0, done = doneItem[k] || 0;
      const add = (issue, detail) => mismatches.push({ order: label(o), item: it.description || "—", issue, detail, ordered: ord, cut, done });
      if (done > cut && cut > 0) add("Stitched more than cut", `${done - cut} more pieces stitched/finished than were cut`);
      else if (done > 0 && cut === 0) add("Output with no cutting entry", `${done} pieces logged but nothing is recorded as cut`);
      if (advanced && ord > 0 && cut > 0 && cut < ord) add("Cut short of the order", `${ord - cut} pieces still to be cut but the order is in ${o.status}`);
      if (ord > 0 && cut > ord * 1.05) add("Cut more than ordered", `${cut - ord} extra pieces cut (${Math.round(((cut - ord) / ord) * 100)}% over)`);
      Object.keys(sizeDone).filter((x) => x.startsWith(`${k}|`)).forEach((x) => { const s = x.slice(k.length + 1); if (sizeDone[x] > (sizeCut[x] || 0)) add(`Size ${s}: completed more than cut`, `${sizeDone[x]} completed vs ${sizeCut[x] || 0} cut`); });
    });
  });

  // 4. approvals waiting
  const emp = Object.fromEntries((raw.emps || []).map((e) => [e.id, e.name]));
  const approvals = [
    ...(raw.leave || []).map((r) => ({ type: "Leave", title: `${emp[r.employee_id] || "—"} — ${r.leave_type} leave`, detail: `${r.start_date} → ${r.end_date}`, since: String(r.created_at || "").slice(0, 10) })),
    ...(raw.submittedCutting || []).map((c) => ({ type: "Cutting entry", title: `${label(byId[c.order_id])}`, detail: `${c.item_description} · ${sumVals(c.sizes)} pieces cut ${c.cut_date || ""}`, since: String(c.created_at || "").slice(0, 10) })),
    ...(raw.purchase || []).filter((r) => r.status === "Pending").map((r) => ({ type: "Purchase request", title: `${prNo(r)} · ${r.category}: ${r.item}`, detail: `₹${num(r.amount).toLocaleString("en-IN")}${r.vendor ? ` · ${r.vendor}` : ""} · waiting for ${!r.gm_approved_at ? "General Manager" : !r.finance_approved_at ? "Finance" : "Admin"}`, since: String(r.created_at || "").slice(0, 10) })),
    ...(raw.lots || []).map((l) => ({ type: "Dispatch lot", title: label(byId[l.order_id]), detail: `${l.status}`, since: String(l.requested_at || "").slice(0, 10) })),
    ...(raw.assignments || []).map((a) => ({ type: "Work assignment", title: label(byId[a.order_id]), detail: `for ${a.work_date || "—"} · waiting for Production Manager`, since: String(a.work_date || "") })),
    ...(raw.extra || []).map((x) => ({ type: "Extra request", title: label(byId[x.order_id]), detail: x.notes || x.reason || "extra requirement", since: String(x.created_at || "").slice(0, 10) })),
    ...orders.filter((o) => o.quality_status === "Approved" && !CLOSED.includes(o.status) && ["Pending PM", "Pending GM"].includes(o.dispatch_status)).map((o) => ({ type: "Order dispatch", title: label(o), detail: `${o.dispatch_status}`, since: "" })),
  ];
  const approvalCounts = {}; approvals.forEach((a) => { approvalCounts[a.type] = (approvalCounts[a.type] || 0) + 1; });

  // 5. quality waiting for approval
  const near = (o) => ["Stitching", "Finishing", "Ironing"].includes(o.status);
  const quality = {
    pending: open.filter((o) => near(o) && o.quality !== "Approved" && o.quality !== "Rejected"),
    rejected: open.filter((o) => o.quality === "Rejected"),
    awaitingDispatch: orders.filter((o) => !CLOSED.includes(o.status) && o.quality_status === "Approved" && ["Pending PM", "Pending GM"].includes(o.dispatch_status)).map((o) => ({ label: label(o), step: o.dispatch_status })),
  };

  // 6. yesterday's progress vs the day before and the same day last week
  const y = addDays(today, -1), dayRows = (d) => progress.filter((p) => p.date === d);
  const dayStat = (d) => { const rows = dayRows(d); const per = {}; rows.forEach((p) => { per[p.order_id] = (per[p.order_id] || 0) + num(p.quantity); }); const live = Object.entries(per).filter(([, q]) => q > 0); return { date: d, pieces: live.reduce((t, [, q]) => t + q, 0), orders: live.length, per: live.map(([id, q]) => ({ label: label(byId[id]), pieces: q })).sort((a, b) => b.pieces - a.pieces) }; };
  const yest = dayStat(y), prevDay = dayStat(addDays(y, -1)), lastWeek = dayStat(addDays(y, -7));
  const cmp = (a, b) => ({ diff: a.pieces - b.pieces, pct: b.pieces > 0 ? Math.round(((a.pieces - b.pieces) / b.pieces) * 100) : null, ordersDiff: a.orders - b.orders });
  const yesterday = { yest, prevDay, lastWeek, vsDay: cmp(yest, prevDay), vsWeek: cmp(yest, lastWeek) };

  // 7. purchase requests
  const pr = raw.purchase || [];
  const received3 = pr.filter((r) => r.received_at && r.received_at >= addDays(today, -3));
  const purchase = {
    counts: { Pending: pr.filter((r) => r.status === "Pending").length, "Awaiting delivery": pr.filter((r) => r.status === "Approved" && !r.received_at).length, "Received (last 3 days)": received3.length, Rejected: pr.filter((r) => r.status === "Rejected" && String(r.created_at || "").slice(0, 10) >= addDays(today, -7)).length },
    pending: pr.filter((r) => r.status === "Pending").map((r) => ({ no: prNo(r), item: `${r.category}: ${r.item}`, amount: num(r.amount), vendor: r.vendor || "", step: !r.gm_approved_at ? "GM" : !r.finance_approved_at ? "Finance" : "Admin" })),
    awaiting: pr.filter((r) => r.status === "Approved" && !r.received_at).map((r) => ({ no: prNo(r), item: `${r.category}: ${r.item}`, amount: num(r.amount), vendor: r.vendor || "", eta: r.expected_arrival || "", paid: !!r.paid_at })),
    received: received3.map((r) => ({ no: prNo(r), item: `${r.category}: ${r.item}`, qty: `${r.received_qty ?? r.quantity ?? ""} ${r.unit || ""}`.trim(), date: r.received_at })),
  };

  // 8. CRM action tracker
  const leadById = Object.fromEntries((raw.leads || []).map((l) => [l.id, l]));
  const openAct = (raw.actions || []).filter((a) => a.status === "Open" || a.status === "In Progress");
  const upsBy = {}; (raw.actionUpdates || []).forEach((u) => { (upsBy[u.action_id] = upsBy[u.action_id] || []).push(u); });
  const mapA = (a) => ({ ups: (upsBy[a.id] || []).slice(0, 5), lead: leadById[a.lead_id]?.lead_number || "", customer: leadById[a.lead_id]?.company_name || "—", action: a.action, who: emp[a.assigned_to] || "Not assigned", due: a.due_date || "", status: a.status === "In Progress" ? "In Progress" : "To Do", late: a.due_date && a.due_date < today ? daysBetween(a.due_date, today) : 0 });
  const sortDue = (x, y2) => String(x.due || "9999").localeCompare(String(y2.due || "9999"));
  const actions = {
    overdue: openAct.filter((a) => a.due_date && a.due_date < today).map(mapA).sort(sortDue),
    today: openAct.filter((a) => a.due_date === today).map(mapA),
    week: openAct.filter((a) => a.due_date && a.due_date > today && a.due_date <= addDays(today, 7)).map(mapA).sort(sortDue),
    open: openAct.length,
    all: openAct.map(mapA).sort((a, b) => (a.status === b.status ? 0 : a.status === "In Progress" ? -1 : 1) || sortDue(a, b)),
  };
  const who = {}; openAct.forEach((a) => { const n = emp[a.assigned_to] || "Not assigned"; const w = (who[n] = who[n] || { name: n, open: 0, overdue: 0 }); w.open++; if (a.due_date && a.due_date < today) w.overdue++; });
  actions.byPerson = Object.values(who).sort((a, b) => b.overdue - a.overdue || b.open - a.open);

  return { today, yesterdayDate: y, open, byStage, escalatedAlerts, overdueOrders, mismatches, approvals, approvalCounts, quality, yesterday, purchase, actions };
}
function prNo(r) { return r?.request_no ? `PR-${String(r.request_no).padStart(4, "0")}` : "PR-—"; }
