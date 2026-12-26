import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, RefreshCw, Gauge as GaugeIcon, ChevronRight, Pencil } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, WideModal, inputCls, Btn } from "./ui";
import ChartCanvas from "./ChartCanvas";
import { Line, Bars, Donut } from "./reports/KpiCharts";
import { todayStr } from "../lib/helpers";
import { loadRoleKpiData, pmDashboard, gmDashboard, fmtVal, fmtINR, monthLabel } from "../lib/roleKpi";

const TONE = { good: "#16a34a", warn: "#f59e0b", bad: "#dc2626", none: "#9ca3af" };
const TONE_BG = { good: "bg-emerald-50 border-emerald-200", warn: "bg-amber-50 border-amber-200", bad: "bg-rose-50 border-rose-200", none: "bg-stone-50 border-stone-200" };
const TONE_TXT = { good: "text-emerald-700", warn: "text-amber-700", bad: "text-rose-700", none: "text-stone-400" };
const TONE_WORD = { good: "On target", warn: "Near target", bad: "Needs action", none: "No data yet" };
const SEV = { bad: "bg-rose-500", warn: "bg-amber-500", info: "bg-sky-500" };
const NAVY = "#2f3f87";

// horizontal bars: rows = [{label, value, color?, note?}]
function HBars({ rows, fmt = (n) => String(Math.round(n)), empty = "Nothing to show yet." }) {
  if (!rows.length) return <p className="text-sm text-stone-400 py-4">{empty}</p>;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="space-y-1.5" data-testid="hbars">
      {rows.map((r, i) => (
        <div key={i} className="text-xs">
          <div className="flex justify-between gap-2"><span className="truncate text-stone-700">{r.label}</span><span className="font-mono text-stone-600 whitespace-nowrap">{fmt(r.value)}{r.note ? ` · ${r.note}` : ""}</span></div>
          <div className="h-2 rounded-full bg-stone-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.max(2, (Math.abs(r.value) / max) * 100)}%`, background: r.color || NAVY }} /></div>
        </div>
      ))}
    </div>
  );
}

function Panel({ title, sub, children, className = "", testid }) {
  return <Card className={`p-4 min-w-0 ${className}`} data-testid={testid}><div className="mb-2"><h3 className="font-semibold text-sm text-stone-800">{title}</h3>{sub && <p className="text-[11px] text-stone-500">{sub}</p>}</div>{children}</Card>;
}

function KpiCard({ k, months, onOpen }) {
  const labels = months.map(monthLabel);
  return (
    <button type="button" onClick={() => onOpen(k)} data-testid="kpi-card" data-kpi={k.key} data-tone={k.tone}
      className={`text-left rounded-xl border p-3.5 transition hover:shadow-md ${TONE_BG[k.tone]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="text-[10px] uppercase tracking-wide text-stone-500">{k.group}</div><div className="text-sm font-semibold text-stone-800 leading-snug">{k.name}</div></div>
        <span className="text-[10px] font-semibold rounded-full px-2 py-0.5 text-white whitespace-nowrap" style={{ background: TONE[k.tone] }}>{TONE_WORD[k.tone]}</span>
      </div>
      <div className="flex items-end justify-between gap-2 mt-2">
        <div>
          <div className={`text-3xl font-bold font-mono ${TONE_TXT[k.tone]}`} data-testid="kpi-value">{fmtVal(k, k.value)}</div>
          <div className="text-[11px] text-stone-500">Target {k.type === "LTB" ? "≤" : "≥"} {fmtVal(k, k.target)}</div>
        </div>
        <div className="w-[46%] min-w-[90px]">{k.series && k.series.some((v) => v !== null) ? <Line values={k.series} labels={labels} color={TONE[k.tone] === TONE.none ? NAVY : TONE[k.tone]} target={k.target} w={170} h={56} fmt={(n) => fmtVal(k, n)} /> : <div className="text-[10px] text-stone-400 text-right leading-tight">{k.value === null || k.value === undefined ? "Needs data — tap to see how it is measured" : "Click for details"}</div>}</div>
      </div>
    </button>
  );
}

function RiskTable({ rows, limit = 12 }) {
  const style = { Overdue: "bg-rose-600 text-white", "Due today": "bg-rose-500 text-white", "At risk": "bg-amber-500 text-white", "On track": "bg-emerald-100 text-emerald-800", "No due date": "bg-stone-100 text-stone-600" };
  if (!rows.length) return <p className="text-sm text-stone-400 py-3">No open orders.</p>;
  return (
    <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="risk-table">
      <thead className="text-[10px] uppercase text-stone-500 text-left"><tr><th className="py-1 pr-2">Order</th><th className="pr-2">Due</th><th className="pr-2 w-40">Progress</th><th className="pr-2 text-right">Needs/day</th><th className="pr-2 text-right">Making/day</th><th>Status</th></tr></thead>
      <tbody className="divide-y divide-stone-100">
        {rows.slice(0, limit).map((r) => (
          <tr key={r.id}><td className="py-1.5 pr-2 font-medium">{r.label}</td><td className="pr-2 whitespace-nowrap">{r.due || "—"}</td>
            <td className="pr-2"><div className="h-2 rounded-full bg-stone-100 overflow-hidden"><div className="h-full bg-indigo-700" style={{ width: `${r.pct ?? 0}%` }} /></div><div className="text-[10px] text-stone-500">{r.got}/{r.req || "?"} pcs</div></td>
            <td className="pr-2 text-right font-mono">{r.left > 0 ? Math.ceil(r.needPerDay) : "—"}</td><td className="pr-2 text-right font-mono">{Math.round(r.ratePerDay)}</td>
            <td><span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 whitespace-nowrap ${style[r.risk]}`}>{r.risk}</span></td></tr>
        ))}
      </tbody></table>{rows.length > limit && <p className="text-[11px] text-stone-400 mt-1">Showing {limit} of {rows.length} open orders.</p>}</div>
  );
}

function ActionCentre({ actions, canGo, go, title, sub }) {
  const [open, setOpen] = useState(null);
  return (
    <Panel title={title} sub={sub} testid="kpi-actions">
      {actions.length === 0 ? <p className="text-sm text-emerald-700">Nothing needs your attention right now.</p> : (
        <ul className="divide-y divide-stone-100">
          {actions.map((a) => (
            <li key={a.id} className="py-2" data-testid="kpi-action" data-action={a.id}>
              <div className="flex items-center gap-2.5">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${SEV[a.sev]}`} />
                <button type="button" className="flex-1 min-w-0 text-left text-sm" onClick={() => setOpen(open === a.id ? null : a.id)}>
                  <span className="font-bold font-mono mr-1.5">{a.count}</span>{a.text}
                </button>
                {a.go && canGo(a.go[0], a.go[1]) && <button type="button" onClick={() => go(a.go[0], a.go[1])} className="text-xs font-medium text-[#2f3f87] border border-[#2f3f87]/30 rounded-lg px-2.5 py-1 hover:bg-indigo-50 whitespace-nowrap inline-flex items-center gap-0.5" data-testid="kpi-action-go">Open <ChevronRight size={12} /></button>}
              </div>
              {open === a.id && a.items.length > 0 && <ul className="mt-1.5 ml-5 text-xs text-stone-600 list-disc pl-4 space-y-0.5">{a.items.slice(0, 12).map((t, i) => <li key={i}>{t}</li>)}{a.items.length > 12 && <li className="list-none text-stone-400">+ {a.items.length - 12} more</li>}</ul>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Summary({ kpis }) {
  const have = kpis.filter((k) => k.tone !== "none");
  const good = have.filter((k) => k.tone === "good").length, warn = have.filter((k) => k.tone === "warn").length, bad = have.filter((k) => k.tone === "bad").length;
  const pct = have.length ? (good / have.length) * 100 : 0;
  return (
    <Card className="p-4 flex items-center gap-4 flex-wrap" data-testid="kpi-summary">
      <div className="relative"><Donut value={pct} color="#16a34a" size={96} /><div className="absolute inset-0 flex items-center justify-center text-sm font-bold">{Math.round(pct)}%</div></div>
      <div className="flex-1 min-w-[180px]"><div className="text-sm font-semibold">KPIs on target</div><div className="text-xs text-stone-500">{good} of {have.length} measured KPIs meet their target{kpis.length - have.length ? ` · ${kpis.length - have.length} have no data yet` : ""}</div></div>
      <div className="flex gap-2 text-center">
        {[["good", good, "On target"], ["warn", warn, "Near"], ["bad", bad, "Off target"]].map(([t, n, l]) => <div key={t} className={`rounded-lg border px-3 py-1.5 ${TONE_BG[t]}`}><div className={`text-xl font-bold font-mono ${TONE_TXT[t]}`}>{n}</div><div className="text-[10px] text-stone-500">{l}</div></div>)}
      </div>
    </Card>
  );
}

export default function RoleKpiDashboard({ kind, profile, go, canGo, onBack }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [rev, setRev] = useState(0);
  const today = todayStr();
  useEffect(() => {
    let alive = true; setLoading(true);
    loadRoleKpiData(supabase, kind, today).then((d) => { if (alive) { setData(d); setErr(""); setLoading(false); } }).catch((e) => { if (alive) { setErr(String(e?.message || e)); setLoading(false); } });
    return () => { alive = false; };
  }, [kind, rev]);
  const dash = useMemo(() => (data ? (kind === "pm" ? pmDashboard(data) : gmDashboard(data)) : null), [data, kind]);
  const title = kind === "pm" ? "Production Manager KPI Dashboard" : "General Manager KPI Dashboard";
  const openK = open && dash ? dash.kpis.find((k) => k.key === open) : null;

  const saveTarget = async (k, raw) => {
    const v = Number(raw); if (raw === "" || Number.isNaN(v)) return;
    const { error } = await supabase.from("kpi_targets").upsert({ kpi_key: k.key, target: v, updated_by: profile?.name || null, updated_at: new Date().toISOString() });
    if (error) return alert(`Couldn't save the target: ${error.message}`);
    setRev((x) => x + 1);
  };

  return (
    <div className="space-y-4" data-testid="role-kpi">
      <div className="flex items-center gap-3 flex-wrap">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-[#2f3f87] border border-stone-300 bg-white rounded-lg px-3 py-1.5 hover:bg-stone-50" data-testid="kpi-back"><ArrowLeft size={15} /> Dashboard</button>
        <div className="min-w-0 basis-full order-last md:basis-0 md:order-none md:flex-1"><h1 className="text-lg md:text-xl font-bold text-[#2f3f87] flex items-center gap-2"><GaugeIcon size={20} /> {title}</h1><p className="text-xs text-stone-500">Live from the app's own data · last 6 months · {today.split("-").reverse().join("/")}</p></div>
        <button type="button" onClick={() => setRev((x) => x + 1)} className="ml-auto md:ml-0 inline-flex items-center gap-1 text-xs border border-stone-300 bg-white rounded-lg px-2.5 py-1.5 hover:bg-stone-50"><RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>
      {err && <div className="rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-sm px-3 py-2">Couldn't load the KPIs: {err}</div>}
      {loading && !dash && <p className="text-sm text-stone-500">Calculating KPIs…</p>}
      {dash && (kind === "pm" ? <PmBody dash={dash} canGo={canGo} go={go} onOpen={(k) => setOpen(k.key)} /> : <GmBody dash={dash} canGo={canGo} go={go} onOpen={(k) => setOpen(k.key)} />)}
      {openK && <KpiDetail k={openK} dash={dash} kind={kind} canGo={canGo} go={go} onClose={() => setOpen(null)} onSave={saveTarget} canEdit={["admin", "gm", "pm"].includes(profile?.role)} />}
    </div>
  );
}

function KpiDetail({ k, dash, kind, canGo, go, onClose, onSave, canEdit }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(String(k.target));
  const labels = dash.months.map(monthLabel);
  const rel = dash.actions.filter((a) => a.kpi === k.key);
  const showRisk = ["pm_on_time", "pm_prod_ach", "pm_completion", "gm_on_time", "gm_prod"].includes(k.key);
  const costRows = dash.cost.rows.slice().sort((a, b) => b.over - a.over).slice(0, 10);
  return (
    <WideModal title={`${k.name}`} onClose={onClose} wide="max-w-3xl">
      <div className="space-y-4" data-testid="kpi-detail">
        <div className="flex items-end gap-4 flex-wrap">
          <div className={`text-4xl font-bold font-mono ${TONE_TXT[k.tone]}`}>{fmtVal(k, k.value)}</div>
          <div className="text-sm text-stone-600">Target {k.type === "LTB" ? "≤" : "≥"} {edit ? (
            <span className="inline-flex items-center gap-1"><input type="number" step="any" className={`${inputCls} !py-0.5 !w-24 !text-sm`} value={val} onChange={(e) => setVal(e.target.value)} data-testid="kpi-target-input" /><button type="button" className="text-xs font-semibold text-white bg-emerald-700 rounded px-2 py-0.5" onClick={() => { onSave(k, val); setEdit(false); }} data-testid="kpi-target-save">Save</button></span>
          ) : (<b>{fmtVal(k, k.target)}{canEdit && <button type="button" onClick={() => setEdit(true)} className="ml-2 text-xs font-normal text-[#2f3f87] underline inline-flex items-center gap-0.5" aria-label="Change target"><Pencil size={11} /> change</button>}</b>)}
          </div>
          <span className="text-[10px] font-semibold rounded-full px-2 py-0.5 text-white" style={{ background: TONE[k.tone] }}>{TONE_WORD[k.tone]}</span>
        </div>
        <p className="text-xs text-stone-500">{k.hint}</p>
        {k.series && k.series.some((v) => v !== null) ? <div><div className="text-xs font-semibold text-stone-600 mb-1">Last 6 months</div><Line values={k.series} labels={labels} color={NAVY} target={k.target} axes w={560} h={210} fmt={(n) => fmtVal(k, n)} /></div> : null}
        {showRisk && <div><div className="text-xs font-semibold text-stone-600 mb-1">Open orders — delivery risk</div><RiskTable rows={dash.risks} /></div>}
        {(k.key === "pm_cost" || k.key === "gm_cost") && (dash.cost.error ? <p className="text-sm text-amber-700">Cost sheets could not be read ({dash.cost.error}). Run migration_127.sql in Supabase.</p> : <div><div className="text-xs font-semibold text-stone-600 mb-1">Actual − cost sheet by order (₹, + means over budget)</div><HBars rows={costRows.map((r) => ({ label: `${r.order_number} ${r.customer_name || ""}`, value: r.over, color: r.over > 0 ? TONE.bad : TONE.good, note: `sheet ${fmtINR(r.estimate)}` }))} fmt={(n) => fmtINR(n)} empty="No orders have a cost sheet yet (Finance → Order Profitability)." /></div>)}
        {(k.key === "pm_shortage" || k.key === "gm_inventory") && (
          <div className="grid sm:grid-cols-2 gap-3">
            <div><div className="text-xs font-semibold text-stone-600 mb-1">Running low (under 10 kg and 10 m)</div>{dash.low.length ? <ul className="text-xs space-y-0.5 list-disc pl-4">{dash.low.map((f) => <li key={f.id}>{f.fabric_type}{f.color ? ` ${f.color}` : ""} — {Number(f.stock_kg) || 0} kg / {Number(f.stock_meters) || 0} m</li>)}</ul> : <p className="text-xs text-stone-400">None.</p>}</div>
            <div><div className="text-xs font-semibold text-stone-600 mb-1">Late deliveries</div>{dash.late.length ? <ul className="text-xs space-y-0.5 list-disc pl-4">{dash.late.map((r) => <li key={r.id}>{r.item} — expected {r.expected_arrival}</li>)}</ul> : <p className="text-xs text-stone-400">None.</p>}</div>
          </div>
        )}
        <div>
          <div className="text-xs font-semibold text-stone-600 mb-1">{rel.length ? "What to do" : "Actions"}</div>
          {rel.length ? <ul className="space-y-2">{rel.map((a) => (
            <li key={a.id} className="text-sm"><div className="flex items-center gap-2"><span className={`w-2.5 h-2.5 rounded-full ${SEV[a.sev]}`} /><span className="flex-1"><b className="font-mono">{a.count}</b> {a.text}</span>{a.go && canGo(a.go[0], a.go[1]) && <button type="button" onClick={() => { onClose(); go(a.go[0], a.go[1]); }} className="text-xs text-[#2f3f87] border border-[#2f3f87]/30 rounded-lg px-2.5 py-1">Open</button>}</div>
              {a.items.length > 0 && <ul className="ml-5 mt-1 text-xs text-stone-600 list-disc pl-4">{a.items.slice(0, 8).map((t, i) => <li key={i}>{t}</li>)}</ul>}</li>))}</ul>
            : <p className="text-sm text-stone-500">No open actions for this KPI.</p>}
        </div>
        <div className="flex justify-end"><Btn variant="ghost" onClick={onClose}>Close</Btn></div>
      </div>
    </WideModal>
  );
}

// ============================================================ Production Manager
function PmBody({ dash, canGo, go, onOpen }) {
  const t = dash.today, pct = t.target > 0 ? Math.min(100, (t.done / t.target) * 100) : 0;
  const status = Object.entries(dash.statusCounts).map(([label, value]) => ({ label, value }));
  const cost = dash.cost;
  const q = dash.qualityMix;
  return (
    <>
      <Summary kpis={dash.kpis} />
      <div className="grid md:grid-cols-3 gap-3">
        <Card className="p-4 md:col-span-2" data-testid="pm-today">
          <div className="text-xs uppercase tracking-wide text-stone-500">Today's production</div>
          <div className="flex items-end gap-3 mt-1"><div className="text-3xl font-bold font-mono text-[#2f3f87]">{t.done}</div><div className="text-sm text-stone-500 pb-1">of {t.target || "—"} pcs planned · {t.planned} assignment{t.planned === 1 ? "" : "s"}</div></div>
          <div className="h-2.5 bg-stone-100 rounded-full overflow-hidden mt-2"><div className="h-full bg-indigo-700" style={{ width: `${pct}%` }} /></div>
        </Card>
        <Card className="p-4"><div className="text-xs uppercase tracking-wide text-stone-500">Present today</div><div className="text-3xl font-bold font-mono text-[#2f3f87] mt-1">{t.present}<span className="text-base text-stone-400">/{t.staff}</span></div><div className="text-xs text-stone-500">staff marked present or half-day</div></Card>
      </div>
      <ActionCentre actions={dash.actions} canGo={canGo} go={go} title="Actions for you" sub="What needs a decision or follow-up now — tap a line to see which orders, tap Open to go there." />
      <div><h2 className="text-sm font-semibold text-stone-700 mb-2">Your 10 KPIs — tap one for the graph, the orders behind it and what to do</h2>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3" data-testid="kpi-grid">{dash.kpis.map((k) => <KpiCard key={k.key} k={k} months={dash.months} onOpen={onOpen} />)}</div></div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Pieces produced per month" sub="All stages logged in Order progress"><Bars values={dash.outputSeries} labels={dash.months.map(monthLabel)} w={420} h={110} fmt={(n) => n.toLocaleString("en-IN")} /></Panel>
        <Panel title="Open orders by stage"><HBars rows={status} empty="No open orders." /></Panel>
        <Panel title="Quality this month" sub="Inspected vs defective pieces"><div className="flex items-center gap-4"><div className="relative"><Donut value={q.inspected ? (q.defective / q.inspected) * 100 : 0} color="#dc2626" size={110} /><div className="absolute inset-0 flex items-center justify-center text-sm font-bold">{q.inspected ? `${((q.defective / q.inspected) * 100).toFixed(1)}%` : "—"}</div></div><div className="text-sm text-stone-600"><div>{q.inspected.toLocaleString("en-IN")} inspected</div><div>{q.defective.toLocaleString("en-IN")} defective</div></div></div></Panel>
        <Panel title="Cost sheet vs actual (latest orders)" sub="Orders with a cost sheet — bars show how much over (+) or under (−) budget">{cost.error ? <p className="text-sm text-amber-700">Not available yet — run migration_127.sql in Supabase.</p> : <HBars rows={cost.rows.slice().sort((a, b) => b.over - a.over).slice(0, 8).map((r) => ({ label: `${r.order_number} ${r.customer_name || ""}`, value: r.over, color: r.over > 0 ? TONE.bad : TONE.good }))} fmt={(n) => fmtINR(n)} empty="No orders have a cost sheet yet." />}</Panel>
        <Panel title="Attendance rate per month" sub="Present ÷ staff on working days (Sundays excluded)"><Line values={dash.attendanceSeries} labels={dash.months.map(monthLabel)} color={NAVY} axes w={420} h={150} fmt={(n) => `${Math.round(n)}%`} /></Panel>
      </div>
      <Panel title="Open orders — will they ship on time?" sub="Needs/day = pieces still to make ÷ working days left; Making/day = what the team made over the last 7 days"><RiskTable rows={dash.risks} /></Panel>
    </>
  );
}

// ============================================================ General Manager
function GmBody({ dash, canGo, go, onOpen }) {
  const m = dash.money, c = dash.crm, labels = dash.months.map(monthLabel);
  const growth = m.month.prevRevenue ? ((m.month.revenue - m.month.prevRevenue) / m.month.prevRevenue) * 100 : null;
  const noFin = !dash.fin;
  const spec = { type: "bar", labels, series: [{ name: "Invoiced", values: m.rev.map((v) => Math.round(v || 0)), color: "#4338ca" }, { name: "Collected", values: m.col.map((v) => Math.round(v || 0)), color: "#059669" }, { name: "Spent", values: m.exp.map((v) => Math.round(v || 0)), color: "#d97706" }], format: (n) => fmtINR(n) };
  return (
    <>
      <Panel title="CRM & Sales — follow-ups planned for today" sub="From Leads and the Action Tracker" testid="gm-followups" className="border-l-4 !border-l-[#2f3f87]">
        <div className="flex items-center gap-4 flex-wrap mb-2">
          <div><div className="text-3xl font-bold font-mono text-[#2f3f87]" data-testid="gm-follow-today-count">{c.today.length}</div><div className="text-[11px] text-stone-500">due today</div></div>
          <div><div className={`text-3xl font-bold font-mono ${c.overdue.length ? "text-rose-600" : "text-emerald-700"}`}>{c.overdue.length}</div><div className="text-[11px] text-stone-500">overdue</div></div>
          <div><div className="text-3xl font-bold font-mono text-stone-700">{c.openLeads}</div><div className="text-[11px] text-stone-500">open leads</div></div>
          {canGo("sales", "actions") && <button type="button" onClick={() => go("sales", "actions")} className="ml-auto text-xs font-medium text-[#2f3f87] border border-[#2f3f87]/30 rounded-lg px-2.5 py-1 inline-flex items-center gap-0.5">Open Action Tracker <ChevronRight size={12} /></button>}
        </div>
        {c.today.length === 0 ? <p className="text-sm text-stone-500">No follow-ups are planned for today.</p> : (
          <ul className="divide-y divide-stone-100 text-sm" data-testid="gm-follow-list">{c.today.map((f, i) => <li key={i} className="py-1.5 flex gap-2"><span className="font-medium">{f.lead}</span><span className="text-stone-600 flex-1">— {f.text}</span>{f.who && <span className="text-xs text-stone-500 whitespace-nowrap">{f.who}</span>}</li>)}</ul>
        )}
      </Panel>
      <Summary kpis={dash.kpis} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="gm-money">
        {[["Revenue this month", noFin ? "—" : fmtINR(m.month.revenue), growth === null ? "invoiced" : `${growth >= 0 ? "▲" : "▼"} ${Math.abs(growth).toFixed(0)}% vs last month`, growth !== null && growth < 0 ? "bad" : "good"],
          ["Profit (invoiced − spent)", noFin || m.month.profit === null ? "—" : fmtINR(m.month.profit), noFin ? "" : `spent ${fmtINR(m.month.expenses)}`, m.month.profit !== null && m.month.profit < 0 ? "bad" : "good"],
          ["Collected this month", noFin ? "—" : fmtINR(m.month.collected), "payments received", "none"],
          ["Customers owe", m.outstanding === null ? "—" : fmtINR(m.outstanding), "invoiced − received", m.outstanding > 0 ? "warn" : "good"]].map(([l, v, s, t]) => (
          <Card key={l} className="p-4"><div className="text-[11px] uppercase tracking-wide text-stone-500">{l}</div><div className={`text-2xl font-bold font-mono mt-1 ${t === "none" ? "text-[#2f3f87]" : TONE_TXT[t]}`}>{v}</div><div className="text-[11px] text-stone-500">{s}</div></Card>))}
      </div>
      {dash.finError && <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-sm px-3 py-2">Money figures need migration_127.sql in Supabase ({dash.finError}).</div>}
      <ActionCentre actions={dash.actions} canGo={canGo} go={go} title="Actions for you" sub="Follow-ups, approvals and problems across the business — tap a line for details, Open to go there." />
      <div><h2 className="text-sm font-semibold text-stone-700 mb-2">Your responsibilities as KPIs — tap one for the graph and details</h2>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3" data-testid="kpi-grid">{dash.kpis.map((k) => <KpiCard key={k.key} k={k} months={dash.months} onOpen={onOpen} />)}</div></div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Money: invoiced, collected, spent" sub="Last 6 months">{noFin ? <p className="text-sm text-stone-400">Run migration_127.sql to see this chart.</p> : <ChartCanvas spec={spec} height={260} />}</Panel>
        <Panel title="Sales pipeline" sub={`Open leads by stage · pipeline value ${fmtINR(c.pipeValue)}`}><HBars rows={c.pipeline.map(([label, value]) => ({ label, value }))} /><div className="grid grid-cols-3 gap-2 text-center text-xs mt-3"><div className="rounded-lg bg-stone-50 border border-stone-200 py-1.5"><div className="font-bold font-mono text-base">{c.newThisMonth}</div>new leads this month</div><div className="rounded-lg bg-stone-50 border border-stone-200 py-1.5"><div className="font-bold font-mono text-base">{c.quotesSent}</div>quotations ({c.quotesAccepted} accepted)</div><div className="rounded-lg bg-stone-50 border border-stone-200 py-1.5"><div className="font-bold font-mono text-base">{fmtINR(c.achieved)}</div>achieved of {fmtINR(c.target)} target</div></div></Panel>
        <Panel title="Pieces produced per month"><Bars values={dash.production.outputSeries} labels={labels} w={420} h={110} fmt={(n) => n.toLocaleString("en-IN")} /></Panel>
        <Panel title="Open orders by stage" sub={`${dash.production.open} open orders`}><HBars rows={Object.entries(dash.production.statusCounts).map(([label, value]) => ({ label, value }))} empty="No open orders." /></Panel>
        <Panel title="Attendance" sub={dash.people.marked ? `Today: ${dash.people.present} present of ${dash.people.staff}` : "Today's attendance is not marked yet"}><Line values={dash.people.attendanceSeries} labels={labels} color={NAVY} axes w={420} h={150} fmt={(n) => `${Math.round(n)}%`} /></Panel>
        <Panel title="Customer satisfaction" sub={`${dash.quality.feedbackCount} feedback form${dash.quality.feedbackCount === 1 ? "" : "s"} this month · ${dash.quality.reorderYes} would reorder · ${dash.quality.issues} with issues reported`}><Line values={dash.quality.ratingSeries} labels={labels} color="#059669" axes w={420} h={150} fmt={(n) => n.toFixed(1)} /></Panel>
        <Panel title="Purchases" sub="Requests and deliveries"><div className="grid grid-cols-2 gap-3 text-center"><div className="rounded-lg bg-stone-50 border border-stone-200 py-3"><div className="text-2xl font-bold font-mono text-[#2f3f87]">{dash.purchases.pendingGm}</div><div className="text-xs text-stone-500">waiting for your approval</div><div className="text-xs font-mono">{fmtINR(dash.purchases.pendingGmValue)}</div></div><div className="rounded-lg bg-stone-50 border border-stone-200 py-3"><div className="text-2xl font-bold font-mono text-[#2f3f87]">{dash.purchases.awaiting}</div><div className="text-xs text-stone-500">approved, awaiting delivery</div><div className="text-xs font-mono">{fmtINR(dash.purchases.awaitingValue)}</div></div></div></Panel>
        <Panel title="Biggest customer balances" sub="Invoiced minus payments received, by order">{dash.fin ? <HBars rows={(dash.fin.outstanding || []).map((o) => ({ label: `${o.order_number} ${o.customer_name || ""}`, value: Number(o.balance), color: TONE.warn }))} fmt={(n) => fmtINR(n)} empty="No pending balances." /> : <p className="text-sm text-stone-400">Run migration_127.sql to see balances.</p>}</Panel>
      </div>
      <Panel title="Open orders — will they ship on time?" sub="Needs/day = pieces still to make ÷ working days left; Making/day = last 7 days"><RiskTable rows={dash.risks} /></Panel>
    </>
  );
}
