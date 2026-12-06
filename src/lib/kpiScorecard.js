// KPI scorecard definitions. Each KPI reads real app data for a date range; targets are defaults the admin can change.
// type: "UTB" = higher is better ("upper the better"), "LTB" = lower is better.
const sum = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
const inR = (d, r) => !!d && d >= r.from && d <= r.to;
const div = (a, b) => (b > 0 ? a / b : null);
const done = (s) => ["Completed", "Shipped"].includes(s);

export const KPIS = [
  { key: "pcs_day", group: "Production Efficiency", name: "Pieces stitched per working day", unit: "pcs", type: "UTB", target: 300, dp: 0,
    calc: (d, r) => { const rows = d.progress.filter((p) => inR(p.date, r) && Number(p.quantity) > 0); return div(sum(rows, (p) => p.quantity), new Set(rows.map((p) => p.date)).size); } },
  { key: "pcs_operator", group: "Production Efficiency", name: "Pieces per operator per day", unit: "pcs", type: "UTB", target: 40, dp: 0,
    calc: (d, r) => { const rows = d.ops.filter((o) => inR(o.work_date, r) && Number(o.quantity) > 0); return div(sum(rows, (o) => o.quantity), new Set(rows.map((o) => `${o.employee_id}|${o.work_date}`)).size); } },
  { key: "defect", group: "Quality", name: "Defect rate", unit: "%", type: "LTB", target: 3, dp: 1,
    calc: (d, r) => { const x = d.insp.filter((i) => inR((i.created_at || "").slice(0, 10), r)); const v = div(sum(x, (i) => i.defective_qty), sum(x, (i) => i.inspected_qty)); return v === null ? null : v * 100; } },
  { key: "qc_pass", group: "Quality", name: "QC approval rate", unit: "%", type: "UTB", target: 90, dp: 1,
    calc: (d, r) => { const x = d.insp.filter((i) => inR((i.created_at || "").slice(0, 10), r)); return x.length ? (x.filter((i) => i.decision === "Approved").length / x.length) * 100 : null; } },
  { key: "fabric_waste", group: "Cost Management", name: "Fabric in rejected cutting", unit: "%", type: "LTB", target: 3, dp: 1,
    calc: (d, r) => { const x = d.cuts.filter((c) => inR(c.cut_date, r)); const v = div(sum(x.filter((c) => c.status === "Rejected"), (c) => c.fabric_kg_used), sum(x, (c) => c.fabric_kg_used)); return v === null ? null : v * 100; } },
  { key: "exp_rev", group: "Cost Management", name: "Expenses as % of invoiced revenue", unit: "%", type: "LTB", target: 85, dp: 1,
    calc: (d, r) => { const v = div(sum(d.exps.filter((e) => inR(e.expense_date, r)), (e) => e.amount), sum(d.invs.filter((i) => inR(i.issue_date, r)), (i) => i.amount)); return v === null ? null : v * 100; } },
  { key: "attendance", group: "Employee Performance", name: "Attendance rate", unit: "%", type: "UTB", target: 92, dp: 1,
    calc: (d, r) => { const x = d.att.filter((a) => inR(a.date, r)); const days = new Set(x.map((a) => a.date)).size; const pres = sum(x, (a) => (a.status === "Present" ? 1 : a.status === "Half Day" ? 0.5 : 0)); const v = div(pres, days * d.empCount); return v === null ? null : v * 100; } },
  { key: "on_time", group: "Delivery", name: "On-time delivery rate", unit: "%", type: "UTB", target: 90, dp: 1,
    calc: (d, r) => { const rows = d.orders.filter((o) => done(o.status) && o.due_date && d.lastDel[o.id] && inR(d.lastDel[o.id], r)); return rows.length ? (rows.filter((o) => d.lastDel[o.id] <= o.due_date).length / rows.length) * 100 : null; } },
  { key: "past_due", group: "Delivery", name: "Orders due in the period still open", unit: "orders", type: "LTB", target: 0, dp: 0,
    calc: (d, r) => d.orders.filter((o) => o.due_date && inR(o.due_date, r) && !done(o.status) && o.status !== "Rejected by Customer").length },
  { key: "collect", group: "Finance", name: "Collection efficiency", unit: "%", type: "UTB", target: 90, dp: 1,
    calc: (d, r) => { const v = div(sum(d.pays.filter((p) => inR(p.payment_date, r)), (p) => p.amount), sum(d.invs.filter((i) => inR(i.issue_date, r)), (i) => i.amount)); return v === null ? null : v * 100; } },
  { key: "lead_conv", group: "Sales", name: "Lead conversion", unit: "%", type: "UTB", target: 20, dp: 1,
    calc: (d, r) => { const x = d.leads.filter((l) => inR((l.created_at || "").slice(0, 10), r)); return x.length ? (x.filter((l) => l.status === "Won").length / x.length) * 100 : null; } },
];
export const KPI_GROUPS = [...new Set(KPIS.map((k) => k.group))];
// true = target met, null = no data
export const meets = (k, actual, target) => (actual === null || actual === undefined ? null : k.type === "UTB" ? actual >= target : actual <= target);
export const monthRange = (mk) => ({ from: `${mk}-01`, to: `${mk}-${String(new Date(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0).getDate()).padStart(2, "0")}` });
export function scorecardRows(d, mk, targets = {}) {
  const y = Number(mk.slice(0, 4)), mm = mk.slice(5, 7);
  const mtd = monthRange(mk), py = monthRange(`${y - 1}-${mm}`), ytd = { from: `${y}-01-01`, to: mtd.to };
  return KPIS.map((k, i) => {
    const target = targets[k.key] ?? k.target;
    const a = k.calc(d, mtd), p = k.calc(d, py), yy = k.calc(d, ytd);
    return { ...k, n: i + 1, target, mtd: a, py: p, ytd: yy, mtdOk: meets(k, a, target), ytdOk: meets(k, yy, target),
      mtdPct: a !== null && target > 0 ? (a / target) * 100 : null, ytdPct: yy !== null && target > 0 ? (yy / target) * 100 : null,
      vsPy: a !== null && p !== null && p !== 0 ? ((a - p) / Math.abs(p)) * 100 : null,
      pyOk: a !== null && p !== null && a !== p ? (k.type === "UTB" ? a > p : a < p) : null };
  });
}
