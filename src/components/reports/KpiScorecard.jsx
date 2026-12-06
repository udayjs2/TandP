import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { supabase, fetchAll, useData, safeAll } from "./common";
import { todayStr } from "../../lib/helpers";
import { KPI_GROUPS, scorecardRows, monthRange } from "../../lib/kpiScorecard";

const fmt = (v, dp = 1) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
const prevYearMonth = (mk) => `${Number(mk.slice(0, 4)) - 1}-${mk.slice(5, 7)}`;

// Apparel-manufacturing KPI scorecard: month + KPI-group filters, Total / Target met / Target missed tiles, and an MTD / PY / YTD table.
export default function KpiScorecard({ profile }) {
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [groups, setGroups] = useState([]); // empty = all
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState({});
  const [edit, setEdit] = useState(null);
  const box = useRef(null);
  const canEdit = ["admin", "gm", "pm"].includes(profile?.role);
  const state = useData(async () => {
    const from = monthRange(prevYearMonth(month)).from, to = monthRange(month).to;
    const [progress, ops, insp, cuts, exps, invs, pays, orders, dels, att, leads, emps, tg] = await Promise.all([
      fetchAll(() => supabase.from("order_progress").select("date, quantity").gte("date", from).lte("date", to).order("date")),
      safeAll(() => supabase.from("operation_output").select("employee_id, work_date, quantity").gte("work_date", from).lte("work_date", to).order("work_date")),
      fetchAll(() => supabase.from("quality_inspections").select("decision, inspected_qty, defective_qty, created_at").gte("created_at", from).lte("created_at", `${to}T23:59:59`).order("created_at")),
      fetchAll(() => supabase.from("cutting_entries").select("cut_date, status, fabric_kg_used").gte("cut_date", from).lte("cut_date", to).order("cut_date")),
      fetchAll(() => supabase.from("expenditures").select("expense_date, amount").gte("expense_date", from).lte("expense_date", to).order("expense_date")),
      fetchAll(() => supabase.from("invoices").select("issue_date, amount").neq("invoice_type", "proforma").gte("issue_date", from).lte("issue_date", to).order("issue_date")),
      safeAll(() => supabase.from("order_payments").select("payment_date, amount").gte("payment_date", from).lte("payment_date", to).order("payment_date")),
      fetchAll(() => supabase.from("orders").select("id, status, due_date").order("id")),
      fetchAll(() => supabase.from("order_deliveries").select("order_id, date").order("date")),
      fetchAll(() => supabase.from("attendance").select("employee_id, date, status").gte("date", from).lte("date", to).order("date")),
      safeAll(() => supabase.from("sales_leads").select("status, created_at").gte("created_at", from).lte("created_at", `${to}T23:59:59`).order("created_at")),
      fetchAll(() => supabase.from("employees").select("id, status").order("id")),
      safeAll(() => supabase.from("kpi_targets").select("kpi_key, target")),
    ]);
    const lastDel = {}; dels.forEach((x) => { if (x.date > (lastDel[x.order_id] || "")) lastDel[x.order_id] = x.date; });
    setTargets(Object.fromEntries(tg.map((t) => [t.kpi_key, Number(t.target)])));
    return { progress, ops, insp, cuts, exps, invs, pays, orders, lastDel, att, leads, empCount: emps.filter((e) => (e.status || "Active") === "Active").length || 1 };
  }, month);
  useEffect(() => { const h = (e) => box.current && !box.current.contains(e.target) && setOpen(false); document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);

  const saveTarget = async (k, raw) => {
    setEdit(null);
    const v = Number(raw);
    if (raw === "" || Number.isNaN(v)) return;
    setTargets((t) => ({ ...t, [k.key]: v }));
    const { error } = await supabase.from("kpi_targets").upsert({ kpi_key: k.key, target: v, updated_by: profile?.name || null, updated_at: new Date().toISOString() });
    if (error) alert("Couldn't save the target: " + error.message + "\n(Run migration_83.sql if the kpi_targets table is missing.)");
  };
  const toggle = (g) => setGroups((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  const Arrow = ({ ok, children }) => ok === null || ok === undefined ? <span className="text-stone-400">—</span> : <span className={ok ? "text-green-700" : "text-red-600"}>{ok ? "▲" : "▼"} {children}</span>;
  return (
    <div className="rounded-xl overflow-hidden border-2 border-[#e5b97a] bg-[#fff8ee]" data-testid="kpi-scorecard">
      <div className="bg-[#8f3b3b] text-white text-center py-3 px-4"><h2 className="text-xl md:text-2xl font-extrabold">Apparel Manufacturing KPI Dashboard</h2></div>
      {state.error && <p className="p-4 text-sm text-rose-600">Couldn't build the dashboard. {state.error}</p>}
      {!state.data && !state.error && <p className="p-4 text-sm text-stone-500">Building dashboard…</p>}
      {state.data && (() => {
        const all = scorecardRows(state.data, month, targets);
        const rows = all.filter((r) => !groups.length || groups.includes(r.group)).map((r, i) => ({ ...r, n: i + 1 }));
        const met = rows.filter((r) => r.mtdOk === true).length, missed = rows.filter((r) => r.mtdOk === false).length;
        const th = "px-3 py-2 text-left align-bottom font-bold text-stone-800 border-b border-stone-300";
        return (
          <div className="p-3 md:p-4">
            <div className="flex gap-3 flex-wrap items-stretch mb-4">
              <div className="rounded-xl bg-[#e9b46a] px-4 py-3 min-w-[190px]">
                <div className="font-bold text-sm text-stone-900">Month</div>
                <input type="month" value={month} max={todayStr().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" className="mt-1 w-full bg-white border border-stone-300 rounded-md px-2 py-1 text-sm font-semibold" />
              </div>
              <div className="rounded-xl bg-[#e9b46a] px-4 py-3 min-w-[230px] relative" ref={box}>
                <div className="font-bold text-sm text-stone-900">KPI Group</div>
                <button onClick={() => setOpen(!open)} className="mt-1 w-full bg-white border border-stone-300 rounded-md px-2 py-1 text-sm font-semibold flex justify-between items-center" aria-label="KPI Group">
                  {groups.length ? `${groups.length} selected` : "All"} <ChevronDown size={14} />
                </button>
                {open && (
                  <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-stone-300 rounded-md shadow-lg p-2 text-sm" data-testid="group-list">
                    <label className="flex items-center gap-2 py-0.5 font-bold"><input type="checkbox" checked={!groups.length} onChange={() => setGroups([])} /> All</label>
                    {KPI_GROUPS.map((g) => <label key={g} className="flex items-center gap-2 py-0.5 font-semibold"><input type="checkbox" checked={groups.includes(g)} onChange={() => toggle(g)} /> {g}</label>)}
                  </div>
                )}
              </div>
              <div className="rounded-xl bg-[#e9b46a] flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold" data-testid="kpi-total">{rows.length}</div><div className="font-bold text-sm">Total KPIs</div></div>
              <div className="rounded-xl bg-white border-2 border-green-500 border-l-8 flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold text-green-700" data-testid="kpi-met">{met}</div><div className="font-bold text-sm text-green-700">MTD Target Meet</div></div>
              <div className="rounded-xl bg-white border-2 border-red-400 border-l-8 flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold text-red-600" data-testid="kpi-missed">{missed}</div><div className="font-bold text-sm text-red-600">MTD Target Missed</div></div>
            </div>

            <div className="overflow-x-auto bg-white rounded-lg border border-stone-300">
              <table className="w-full text-sm whitespace-nowrap">
                <thead>
                  <tr>
                    <th className={th}>#</th><th className={th}>KPI Group</th><th className={th}>KPI Name</th><th className={th}>Unit</th><th className={th} title="UTB = upper the better, LTB = lower the better">Type</th>
                    <th className={th + " bg-[#eef5d8] text-right"}>Actual CY MTD</th><th className={th + " bg-[#eef5d8] text-right"}>Target CY MTD</th><th className={th + " bg-[#eef5d8] text-right"}>Actual vs Target (MTD)</th>
                    <th className={th + " text-right"}>PY MTD</th><th className={th + " text-right"}>CY vs PY (MTD)</th>
                    <th className={th + " bg-[#dbe9f9] text-right"}>Actual CY YTD</th><th className={th + " bg-[#dbe9f9] text-right"}>Target CY YTD</th><th className={th + " bg-[#dbe9f9] text-right"}>Actual vs Target (YTD)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-b border-stone-100" data-kpi-row={r.key}>
                      <td className="px-3 py-2 text-stone-500">{r.n}</td><td className="px-3 py-2">{r.group}</td><td className="px-3 py-2 font-medium">{r.name}</td><td className="px-3 py-2 text-stone-500">{r.unit}</td><td className="px-3 py-2 text-stone-500">{r.type}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#f7faea]">{fmt(r.mtd, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#f7faea]">
                        {edit === r.key ? <input autoFocus type="number" step="any" defaultValue={r.target} className="w-20 border border-stone-400 rounded px-1 text-right" onBlur={(e) => saveTarget(r, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                          : canEdit ? <button className="underline decoration-dotted" title="Click to change the target" onClick={() => setEdit(r.key)}>{fmt(r.target, r.dp)}</button> : fmt(r.target, r.dp)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono bg-[#f7faea]"><Arrow ok={r.mtdOk}>{r.mtdPct === null ? "" : `${fmt(r.mtdPct, 0)}%`}</Arrow></td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(r.py, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono"><Arrow ok={r.pyOk}>{r.vsPy === null ? "" : `${fmt(Math.abs(r.vsPy), 0)}%`}</Arrow></td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef4fc]">{fmt(r.ytd, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef4fc]">{fmt(r.target, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef4fc]"><Arrow ok={r.ytdOk}>{r.ytdPct === null ? "" : `${fmt(r.ytdPct, 0)}%`}</Arrow></td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={13} className="px-4 py-6 text-center text-stone-400">No KPIs in the selected groups.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-stone-500 mt-2">CY = this year, PY = same month last year, MTD = the selected month, YTD = 1 January to the end of the month. UTB = upper the better, LTB = lower the better. ▲ green = target met (or improved on last year), ▼ red = missed. {canEdit ? "Click a target to change it. " : ""}"—" means there is no data for that period. Safety and stock-ageing KPIs are not shown because the app doesn't record them as month figures.</p>
          </div>
        );
      })()}
    </div>
  );
}
