import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { supabase, fetchAll, useData, safeAll } from "./common";
import { todayStr } from "../../lib/helpers";
import { KPI_GROUPS, KPIS, scorecardRows, monthRange } from "../../lib/kpiScorecard";
import { Gauge, Donut, Bars, Line } from "./KpiCharts";
import BusinessNumbers from "./BusinessNumbers";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const lastMonths = (mk, n = 6) => Array.from({ length: n }, (_, i) => { let y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - (n - 1 - i); while (m < 1) { m += 12; y -= 1; } return `${y}-${String(m).padStart(2, "0")}`; });
const Tile = ({ title, children, className = "" }) => <div className={`bg-white rounded-xl border border-stone-200 shadow-sm p-4 ${className}`}><div className="text-sm font-bold text-stone-800 mb-2">{title}</div>{children}</div>;

const fmt = (v, dp = 1) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
const prevYearMonth = (mk) => `${Number(mk.slice(0, 4)) - 1}-${mk.slice(5, 7)}`;

// Apparel-manufacturing KPI scorecard: month + KPI-group filters, Total / Target met / Target missed tiles, and an MTD / PY / YTD table.
function Scorecard({ profile }) {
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
    <div className="rounded-xl overflow-hidden border-2 border-[#2e3f8a] bg-[#f4f6fc]" data-testid="kpi-scorecard">
      <div className="bg-[#2e3f8a] text-white text-center py-3 px-4"><h2 className="text-xl md:text-2xl font-extrabold">Apparel Manufacturing KPI Dashboard</h2></div>
      {state.error && <p className="p-4 text-sm text-rose-600">Couldn't build the dashboard. {state.error}</p>}
      {!state.data && !state.error && <p className="p-4 text-sm text-stone-500">Building dashboard…</p>}
      {state.data && (() => {
        const all = scorecardRows(state.data, month, targets);
        const rows = all.filter((r) => !groups.length || groups.includes(r.group)).map((r, i) => ({ ...r, n: i + 1 }));
        const met = rows.filter((r) => r.mtdOk === true).length, missed = rows.filter((r) => r.mtdOk === false).length;
        const th = "px-3 py-2 text-left align-bottom font-bold text-white bg-[#2e3f8a]";
        return (
          <div className="p-3 md:p-4">
            <div className="flex gap-3 flex-wrap items-stretch mb-4">
              <div className="rounded-xl bg-[#2e3f8a] text-white px-4 py-3 min-w-[190px]">
                <div className="font-bold text-sm text-white">Month</div>
                <input type="month" value={month} max={todayStr().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" className="mt-1 w-full bg-white text-stone-900 border border-stone-300 rounded-md px-2 py-1 text-sm font-semibold" />
              </div>
              <div className="rounded-xl bg-[#2e3f8a] text-white px-4 py-3 min-w-[230px] relative" ref={box}>
                <div className="font-bold text-sm text-white">KPI Group</div>
                <button onClick={() => setOpen(!open)} className="mt-1 w-full bg-white text-stone-900 border border-stone-300 rounded-md px-2 py-1 text-sm font-semibold flex justify-between items-center" aria-label="KPI Group">
                  {groups.length ? `${groups.length} selected` : "All"} <ChevronDown size={14} />
                </button>
                {open && (
                  <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white text-stone-900 border border-stone-300 rounded-md shadow-lg p-2 text-sm" data-testid="group-list">
                    <label className="flex items-center gap-2 py-0.5 font-bold"><input type="checkbox" checked={!groups.length} onChange={() => setGroups([])} /> All</label>
                    {KPI_GROUPS.map((g) => <label key={g} className="flex items-center gap-2 py-0.5 font-semibold"><input type="checkbox" checked={groups.includes(g)} onChange={() => toggle(g)} /> {g}</label>)}
                  </div>
                )}
              </div>
              <div className="rounded-xl bg-[#2e3f8a] text-white flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold" data-testid="kpi-total">{rows.length}</div><div className="font-bold text-sm">Total KPIs</div></div>
              <div className="rounded-xl bg-white border-2 border-green-500 border-l-8 flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold text-green-700" data-testid="kpi-met">{met}</div><div className="font-bold text-sm text-green-700">MTD Target Meet</div></div>
              <div className="rounded-xl bg-white border-2 border-red-400 border-l-8 flex-1 min-w-[130px] text-center py-3"><div className="text-4xl font-extrabold text-red-600" data-testid="kpi-missed">{missed}</div><div className="font-bold text-sm text-red-600">MTD Target Missed</div></div>
            </div>

            <div className="overflow-x-auto bg-white rounded-lg border border-stone-300">
              <table className="w-full text-sm whitespace-nowrap">
                <thead>
                  <tr>
                    <th className={th}>#</th><th className={th}>KPI Group</th><th className={th}>KPI Name</th><th className={th}>Unit</th><th className={th} title="UTB = upper the better, LTB = lower the better">Type</th>
                    <th className={th + " text-right"}>Actual CY MTD</th><th className={th + " text-right"}>Target CY MTD</th><th className={th + " text-right"}>Actual vs Target (MTD)</th>
                    <th className={th + " text-right"}>PY MTD</th><th className={th + " text-right"}>CY vs PY (MTD)</th>
                    <th className={th + " text-right"}>Actual CY YTD</th><th className={th + " text-right"}>Target CY YTD</th><th className={th + " text-right"}>Actual vs Target (YTD)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-b border-stone-100" data-kpi-row={r.key}>
                      <td className="px-3 py-2 text-stone-500">{r.n}</td><td className="px-3 py-2">{r.group}</td><td className="px-3 py-2 font-medium">{r.name}</td><td className="px-3 py-2 text-stone-500">{r.unit}</td><td className="px-3 py-2 text-stone-500">{r.type}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef1fb]">{fmt(r.mtd, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef1fb]">
                        {edit === r.key ? <input autoFocus type="number" step="any" defaultValue={r.target} className="w-20 border border-stone-400 rounded px-1 text-right" onBlur={(e) => saveTarget(r, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                          : canEdit ? <button className="underline decoration-dotted" title="Click to change the target" onClick={() => setEdit(r.key)}>{fmt(r.target, r.dp)}</button> : fmt(r.target, r.dp)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono bg-[#eef1fb]"><Arrow ok={r.mtdOk}>{r.mtdPct === null ? "" : `${fmt(r.mtdPct, 0)}%`}</Arrow></td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(r.py, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono"><Arrow ok={r.pyOk}>{r.vsPy === null ? "" : `${fmt(Math.abs(r.vsPy), 0)}%`}</Arrow></td>
                      <td className="px-3 py-2 text-right font-mono bg-[#e3e8f7]">{fmt(r.ytd, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#e3e8f7]">{fmt(r.target, r.dp)}</td>
                      <td className="px-3 py-2 text-right font-mono bg-[#e3e8f7]"><Arrow ok={r.ytdOk}>{r.ytdPct === null ? "" : `${fmt(r.ytdPct, 0)}%`}</Arrow></td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={13} className="px-4 py-6 text-center text-stone-400">No KPIs in the selected groups.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-stone-500 mt-2">CY = this year, PY = same month last year, MTD = the selected month, YTD = 1 January to the end of the month. UTB = upper the better, LTB = lower the better. ▲ green = target met (or improved on last year), ▼ red = missed. {canEdit ? "Click a target to change it. " : ""}"—" means there is no data for that period. Safety and stock-ageing KPIs are not shown because the app doesn't record them as month figures.</p>

            {(() => {
              const months = lastMonths(month), labels = months.map((m) => MON[Number(m.slice(5, 7)) - 1]);
              const k = Object.fromEntries(KPIS.map((x) => [x.key, x]));
              const series = (key) => months.map((m) => k[key].calc(state.data, monthRange(m)));
              const row = Object.fromEntries(all.map((r) => [r.key, r]));
              const withData = all.filter((r) => r.mtdOk !== null);
              const achieved = withData.length ? (withData.filter((r) => r.mtdOk).length / withData.length) * 100 : 0;
              const pcs = months.map((m) => { const r = monthRange(m); const x = state.data.progress.filter((p) => p.date >= r.from && p.date <= r.to); return x.length ? x.reduce((s, p) => s + Number(p.quantity || 0), 0) : null; });
              const rev = months.map((m) => { const r = monthRange(m); return state.data.invs.filter((i) => i.issue_date >= r.from && i.issue_date <= r.to).reduce((s, i) => s + Number(i.amount || 0), 0); });
              const exp = months.map((m) => { const r = monthRange(m); return state.data.exps.filter((e) => e.expense_date >= r.from && e.expense_date <= r.to).reduce((s, e) => s + Number(e.amount || 0), 0); });
              const big = (v, unit, dp = 1) => <div className="text-right"><div className="text-3xl font-extrabold text-stone-900">{v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: dp })}<span className="text-base font-semibold text-stone-500">{v === null || v === undefined ? "" : unit}</span></div></div>;
              const dot = (r) => r.mtdOk === null ? "#d1d5db" : r.mtdOk ? "#16a34a" : (r.mtd !== null && r.target > 0 && Math.abs(r.mtd - r.target) / r.target <= 0.1) ? "#f59e0b" : "#dc2626";
              return (
                <div className="mt-4 space-y-4" data-testid="kpi-graphs">
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Tile title="Overall target achievement"><div className="flex flex-col items-center"><Gauge value={achieved} /><div className="text-3xl font-extrabold -mt-1">{Math.round(achieved)}%</div><div className="text-[11px] text-stone-500">of KPIs meeting target this month</div></div></Tile>
                    <Tile title="Production efficiency (pieces / day)"><Line values={series("pcs_day")} labels={labels} target={row.pcs_day.target} />{big(row.pcs_day.mtd, "", 0)}</Tile>
                    <Tile title="Defect rate (%)"><Bars values={series("defect")} labels={labels} color="#16a34a" fmt={(n) => `${Math.round(n * 10) / 10}%`} />{big(row.defect.mtd, "%")}</Tile>
                    <Tile title="On-time delivery"><div className="flex items-center justify-between gap-2"><Donut value={row.on_time.mtd} color="#2e3f8a" size={104} />{big(row.on_time.mtd, "%")}</div></Tile>
                    <Tile title="Production output (pieces)"><div className="flex items-end justify-between gap-2"><Bars values={pcs} labels={labels} w={130} /><div className="text-right text-3xl font-extrabold">{pcs[5] === null ? "—" : pcs[5].toLocaleString("en-IN")}<div className="text-xs font-normal text-stone-500">pieces</div></div></div></Tile>
                    <Tile title="Attendance rate"><div className="flex items-center justify-between gap-2"><Donut value={row.attendance.mtd} color="#16a34a" size={104} />{big(row.attendance.mtd, "%")}</div></Tile>
                    <Tile title="Orders due, still open"><div className="flex items-center justify-between"><Line values={series("past_due")} labels={labels} target={0} w={110} h={60} />{big(row.past_due.mtd, "")}</div></Tile>
                    <Tile title="Revenue vs expenses (₹ thousand)"><div className="flex gap-2 items-end"><Bars values={rev.map((v) => v / 1000)} labels={labels} color="#2e3f8a" w={80} showLabels={false} fmt={(n) => `₹${Math.round(n)}k`} /><Bars values={exp.map((v) => v / 1000)} labels={labels} color="#f59e0b" w={80} showLabels={false} fmt={(n) => `₹${Math.round(n)}k`} /></div><div className="text-[11px] text-stone-500 mt-1"><span style={{ color: "#2e3f8a" }}>■</span> Revenue &nbsp; <span style={{ color: "#f59e0b" }}>■</span> Expenses</div></Tile>
                  </div>
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="bg-white rounded-xl border border-stone-200 shadow-sm overflow-hidden">
                      <div className="bg-[#2e3f8a] text-white font-bold text-sm px-4 py-2">KPI SUMMARY</div>
                      <div className="overflow-x-auto max-w-full"><table className="w-full text-sm"><thead><tr className="text-xs text-stone-500"><th className="text-left px-4 py-1.5 font-medium">KPI</th><th className="text-right px-2 font-medium">Target</th><th className="text-right px-2 font-medium">Actual</th><th className="text-center px-3 font-medium">Status</th></tr></thead>
                        <tbody>{rows.map((r) => <tr key={r.key} className="border-t border-stone-100"><td className="px-4 py-1.5">{r.name}</td><td className="text-right px-2 font-mono">{r.type === "LTB" ? "≤ " : ""}{fmt(r.target, r.dp)}{r.unit === "%" ? "%" : ""}</td><td className="text-right px-2 font-mono">{fmt(r.mtd, r.dp)}{r.mtd !== null && r.unit === "%" ? "%" : ""}</td><td className="text-center px-3"><span className="inline-block w-3 h-3 rounded-full" style={{ background: dot(r) }} title={r.mtdOk === null ? "No data" : r.mtdOk ? "Target met" : "Missed"} /></td></tr>)}</tbody></table></div>
                    </div>
                    <div className="bg-white rounded-xl border border-stone-200 shadow-sm p-4">
                      <div className="text-sm font-bold text-stone-800 mb-2">DEFECT RATE TREND (%)</div>
                      <Line values={series("defect")} labels={labels} target={row.defect.target} axes w={520} h={230} />
                      <div className="text-[11px] text-stone-500">Dashed line = target. Last 6 months ending {labels[5]}.</div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })()}
    </div>
  );
}

// KPI Dashboard: the apparel scorecard, plus (admin / finance) the six business numbers and the hourly output value
export default function KpiScorecard({ profile }) {
  const [view, setView] = useState("scorecard");
  const canNumbers = ["admin", "finance"].includes(profile?.role);
  if (!canNumbers) return <Scorecard profile={profile} />;
  return (
    <div className="space-y-4">
      <div className="subtab-bar">
        {[["scorecard", "KPI scorecard"], ["numbers", "Business numbers & hourly output"]].map(([id, l]) => (
          <button key={id} onClick={() => setView(id)} className={`subtab ${view === id ? "subtab-active" : ""}`} data-testid={`kpi-view-${id}`}>{l}</button>
        ))}
      </div>
      {view === "scorecard" ? <Scorecard profile={profile} /> : <BusinessNumbers />}
    </div>
  );
}
