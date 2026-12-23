import { useCallback, useEffect, useMemo, useState } from "react";
import { Compass as CompassIcon, Plus, ChevronLeft, ChevronRight, LayoutDashboard, CalendarRange, ListChecks, AlertTriangle, Trash2 } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, inputCls, Btn, StatCard, SearchBox, matchQ } from "./ui";
import ModuleShell from "./ModuleShell";
import ChartCanvas from "./ChartCanvas";
import { todayStr } from "../lib/helpers";
import { MONTHS, LINE_COLORS, STATUS_META, monthOf, dmy, monthRange, planStatus, summarize, assignLanes } from "../lib/compass";

const NAVY = "#2f3f87";
const lineColor = (lines, name) => LINE_COLORS[(lines.find((l) => l.name === name) || {}).color] || LINE_COLORS.gray;

function Badge({ s }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${s.cls}`}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: s.dot }} />
      {s.label}
      {s.rcaDue && <span className="ml-1 text-rose-700">· RCA due</span>}
    </span>
  );
}

function ProgressBar({ s }) {
  return (
    <div className="relative h-2 rounded-full bg-stone-100 overflow-hidden" title={`Actual ${s.progress}% · expected ${s.expected}%`}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${s.progress}%`, background: s.dot }} />
      {s.key !== "done" && s.key !== "cancelled" && <div className="absolute inset-y-0 w-0.5 bg-stone-700" style={{ left: `${Math.min(99, s.expected)}%` }} />}
    </div>
  );
}

// ---------- add / edit a plan, or update its progress ----------
function PlanModal({ plan, year, lines, canManage, canUpdate, today, settings, rcas, profile, onClose, onSaved, onRca }) {
  const isNew = !plan;
  const [f, setF] = useState(() => plan ? { ...plan } : { line: lines[0]?.name || "", title: "", start_date: `${year}-01-01`, end_date: `${year}-01-31`, owner: "", notes: "", progress: 0, status: "Open" });
  const [newLine, setNewLine] = useState("");
  const [note, setNote] = useState("");
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (plan) supabase.from("compass_progress_log").select("*").eq("plan_id", plan.id).order("at", { ascending: false }).limit(8).then(({ data }) => setLog(data || [])); }, [plan]);
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const st = plan ? planStatus({ ...plan, progress: f.progress, status: f.status }, today, settings, rcas) : null;
  const current = plan ? planStatus(plan, today, settings, rcas) : null; // the plan as saved, before this edit

  const save = async () => {
    setErr("");
    const line = newLine.trim() || f.line;
    if (canManage && (!f.title.trim() || !line)) return setErr("Enter the plan name and choose its row.");
    if (canManage && f.end_date < f.start_date) return setErr("The end date cannot be before the start date.");
    const progress = Math.max(0, Math.min(100, Number(f.progress) || 0));
    if (!isNew && f.status === "Done" && plan.status !== "Done" && current.key === "deviating" && !current.hasRca) return setErr("This plan is deviating. Submit the RCA first, then mark it Done.");
    setBusy(true);
    try {
      if (newLine.trim() && canManage && !lines.some((l) => l.name === line)) {
        const { error } = await supabase.from("compass_lines").insert({ name: line, color: "blue", sort: (Math.max(0, ...lines.map((l) => l.sort)) || 0) + 10 });
        if (error) throw error;
      }
      const finalProgress = f.status === "Done" ? 100 : progress;
      if (isNew) {
        const { error } = await supabase.from("compass_plans").insert({ year, line, title: f.title.trim(), start_date: f.start_date, end_date: f.end_date, owner: f.owner || null, notes: f.notes || null, progress: finalProgress, status: f.status, created_by: profile?.name || null });
        if (error) throw error;
      } else {
        const patch = canManage
          ? { line, title: f.title.trim(), start_date: f.start_date, end_date: f.end_date, owner: f.owner || null, notes: f.notes || null, progress: finalProgress, status: f.status }
          : { notes: f.notes || null, progress: finalProgress, status: f.status };
        const { error } = await supabase.from("compass_plans").update(patch).eq("id", plan.id);
        if (error) throw error;
        if (finalProgress !== Number(plan.progress) || note.trim()) await supabase.from("compass_progress_log").insert({ plan_id: plan.id, progress: finalProgress, note: note.trim() || null, by_name: profile?.name || null });
      }
      onSaved();
    } catch (e) { setErr(e.message || "Could not save."); setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm("Delete this plan permanently?")) return;
    const { error } = await supabase.from("compass_plans").delete().eq("id", plan.id);
    if (error) return setErr(error.message);
    onSaved();
  };

  return (
    <Modal title={isNew ? `Add a plan · ${year}` : plan.title} onClose={onClose}>
      {!isNew && st && (
        <div className="mb-3 space-y-1.5">
          <div className="flex items-center justify-between"><Badge s={st} /><span className="text-xs text-stone-500">Expected today {st.expected}% · behind by {st.gap} pts</span></div>
          <ProgressBar s={st} />
        </div>
      )}
      {(canManage || isNew) && (
        <>
          <Field label="Plan name"><input className={inputCls} value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Women's wear introduction" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Row">
              <select className={inputCls} value={f.line} onChange={(e) => set("line", e.target.value)}>{lines.map((l) => <option key={l.name}>{l.name}</option>)}</select>
            </Field>
            <Field label="…or a new row"><input className={inputCls} value={newLine} onChange={(e) => setNewLine(e.target.value)} placeholder="New row name" /></Field>
            <Field label="Start date"><input type="date" className={inputCls} value={f.start_date} onChange={(e) => set("start_date", e.target.value)} /></Field>
            <Field label="End date"><input type="date" className={inputCls} value={f.end_date} onChange={(e) => set("end_date", e.target.value)} /></Field>
          </div>
          <Field label="Owner"><input className={inputCls} value={f.owner || ""} onChange={(e) => set("owner", e.target.value)} placeholder="Who is responsible" /></Field>
        </>
      )}
      {!isNew && !canManage && <p className="text-xs text-stone-500 mb-2">{plan.line} · {dmy(plan.start_date)} to {dmy(plan.end_date)}{plan.owner ? ` · ${plan.owner}` : ""}</p>}
      {(canUpdate || isNew) && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Progress: ${f.progress}%`}>
              <input type="range" min="0" max="100" step="5" value={f.status === "Done" ? 100 : f.progress} onChange={(e) => set("progress", Number(e.target.value))} className="w-full" disabled={f.status === "Done"} />
            </Field>
            <Field label="Status">
              <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value)}><option>Open</option><option>Done</option><option>Cancelled</option></select>
            </Field>
          </div>
          <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} /></Field>
          {!isNew && <Field label="What changed? (saved in the progress history)"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></Field>}
        </>
      )}
      {!canUpdate && !isNew && plan.notes && <p className="text-sm text-stone-700 mb-2">{plan.notes}</p>}
      {log.length > 0 && (
        <div className="mt-2 border-t border-stone-100 pt-2">
          <p className="text-xs font-medium text-stone-500 mb-1">Progress history</p>
          {log.map((l) => <p key={l.id} className="text-xs text-stone-600">{dmy(String(l.at).slice(0, 10))} · {Number(l.progress)}%{l.note ? ` · ${l.note}` : ""}{l.by_name ? ` · ${l.by_name}` : ""}</p>)}
        </div>
      )}
      {err && <p className="text-sm text-rose-700 mt-2">{err}</p>}
      <div className="flex flex-wrap justify-between gap-2 mt-4">
        <div className="flex gap-2">
          {!isNew && canManage && <Btn variant="danger" onClick={remove}><Trash2 size={14} /> Delete</Btn>}
          {!isNew && canUpdate && (current.key === "deviating" || current.key === "risk") && <Btn variant="ghost" onClick={() => onRca(plan)}><AlertTriangle size={14} /> {current.hasRca ? "Add another RCA" : "Write RCA"}</Btn>}
        </div>
        <div className="flex gap-2">
          <Btn variant="ghost" onClick={onClose}>{canUpdate || isNew ? "Cancel" : "Close"}</Btn>
          {(canUpdate || isNew) && <Btn onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Btn>}
        </div>
      </div>
    </Modal>
  );
}

// ---------- root cause analysis ----------
const CAUSES = ["Fabric or material delayed", "Manpower shortage", "Machine breakdown", "Customer or school delay", "Measurements or approvals late", "Design or sample changes", "Cash or purchase delay", "Planning was too tight", "Other"];
function RcaModal({ plan, st, profile, onClose, onSaved }) {
  const [f, setF] = useState({ cause: CAUSES[0], why: "", prevention: "", owner: plan.owner || "", new_target: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const save = async () => {
    if (f.why.trim().length < 5) return setErr("Explain why it happened.");
    if (f.new_target && f.new_target < plan.start_date) return setErr("The new target cannot be before the start date.");
    setBusy(true);
    const { error } = await supabase.from("compass_rca").insert({ plan_id: plan.id, cause: f.cause, why: f.why.trim(), prevention: f.prevention.trim() || null, owner: f.owner || null, new_target: f.new_target || null, progress_at_time: st.progress, expected_at_time: st.expected, by_name: profile?.name || null });
    if (error) { setErr(error.message); setBusy(false); return; }
    onSaved();
  };
  return (
    <Modal title={`Root cause analysis · ${plan.title}`} onClose={onClose}>
      <p className="text-xs text-stone-600 mb-3">Planned {st.expected}%, actual {st.progress}% — {st.gap} points behind.</p>
      <Field label="Main cause"><select className={inputCls} value={f.cause} onChange={(e) => set("cause", e.target.value)}>{CAUSES.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Why did it happen?"><textarea className={inputCls} rows={3} value={f.why} onChange={(e) => set("why", e.target.value)} /></Field>
      <Field label="What will stop it happening again?"><textarea className={inputCls} rows={2} value={f.prevention} onChange={(e) => set("prevention", e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Owner of the fix"><input className={inputCls} value={f.owner} onChange={(e) => set("owner", e.target.value)} /></Field>
        <Field label="Revised target date (optional)"><input type="date" className={inputCls} value={f.new_target} onChange={(e) => set("new_target", e.target.value)} /></Field>
      </div>
      {err && <p className="text-sm text-rose-700">{err}</p>}
      <div className="flex justify-end gap-2 mt-3"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={busy}>{busy ? "Saving…" : "Submit RCA"}</Btn></div>
    </Modal>
  );
}

// ---------- tabs ----------
function YearBoard({ d }) {
  const { plans, lines, year, today, settings, rcas, open, canManage, onAdd } = d;
  const byLine = useMemo(() => lines.map((l) => ({ l, items: assignLanes(plans.filter((p) => p.line === l.name)) })).filter((r) => r.items.length || canManage), [lines, plans, canManage]);
  const nowMonth = today.startsWith(String(year)) ? monthOf(today) : 0;
  const sOf = (p) => planStatus(p, today, settings, rcas);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <YearPicker d={d} />
        {canManage && <Btn onClick={onAdd} style={{ background: NAVY }}><Plus size={14} /> Add plan</Btn>}
      </div>
      <Card className="p-3 hidden md:block overflow-x-auto">
        <div className="min-w-[860px]">
          <div className="grid gap-[3px] mb-1" style={{ gridTemplateColumns: "130px repeat(12, minmax(0, 1fr))" }}>
            <div />
            {MONTHS.map((m, i) => <div key={m} className="text-center text-[11px] py-1.5 rounded text-white" style={{ background: NAVY, outline: nowMonth === i + 1 ? "2px solid #fbbf24" : "none" }}>{m}</div>)}
          </div>
          {byLine.map(({ l, items }) => {
            const lanes = Math.max(1, ...items.map((x) => x.lane + 1));
            const c = LINE_COLORS[l.color] || LINE_COLORS.gray;
            return (
              <div key={l.name} className="grid gap-[3px] mb-1 items-stretch" style={{ gridTemplateColumns: "130px repeat(12, minmax(0, 1fr))", gridTemplateRows: `repeat(${lanes}, minmax(36px, auto))` }}>
                <div className="text-xs font-medium text-stone-800 flex items-center pr-2 leading-tight" style={{ gridColumn: 1, gridRow: `1 / span ${lanes}` }}>{l.name}</div>
                {items.map(({ p, lane, s, e }) => {
                  const st = sOf(p);
                  return (
                    <button key={p.id} onClick={() => open(p)} title={`${p.title} · ${dmy(p.start_date)} to ${dmy(p.end_date)} · ${st.label} ${st.progress}%`}
                      className="relative rounded-md px-1.5 pt-1 pb-2 text-[10.5px] leading-tight text-left flex items-start gap-1 overflow-hidden hover:brightness-95"
                      style={{ gridColumn: `${s + 1} / ${e + 2}`, gridRow: lane + 1, background: c.bg, color: c.fg }}>
                      <span className="w-2 h-2 rounded-full shrink-0 mt-[2px]" style={{ background: st.dot }} />
                      <span className="min-w-0 break-words" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{p.title}</span>
                      {st.key !== "notstarted" && st.key !== "cancelled" && <span className="absolute left-0 bottom-0" style={{ height: 3, width: `${st.progress}%`, background: st.dot }} />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        <Legend />
      </Card>
      <div className="md:hidden space-y-2">
        {MONTHS.map((m, i) => {
          const mm = monthRange(year, i + 1);
          const list = plans.filter((p) => p.start_date <= mm.end && p.end_date >= mm.start);
          if (!list.length) return null;
          return (
            <Card key={m} className="p-3">
              <p className="text-xs font-semibold mb-1.5" style={{ color: NAVY }}>{m} {year}</p>
              {list.map((p) => { const st = sOf(p); const c = lineColor(lines, p.line); return (
                <button key={p.id} onClick={() => open(p)} className="w-full text-left flex items-center gap-2 py-1.5 border-t border-stone-100 first:border-0">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: st.dot }} />
                  <span className="flex-1 min-w-0"><span className="block text-sm truncate">{p.title}</span><span className="block text-[11px] px-1.5 rounded w-fit" style={{ background: c.bg, color: c.fg }}>{p.line}</span></span>
                  <span className="text-xs font-mono text-stone-600">{st.progress}%</span>
                </button>); })}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-stone-500 mt-2">
      {["ontrack", "risk", "deviating", "notstarted"].map((k) => <span key={k} className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: STATUS_META[k].dot }} />{STATUS_META[k].label}</span>)}
      <span>Click a bar to update progress or edit it</span>
    </div>
  );
}

function YearPicker({ d }) {
  const { years, year, setYear } = d;
  return (
    <div className="flex items-center gap-1">
      <button className="p-1.5 rounded hover:bg-stone-100" onClick={() => setYear(year - 1)} aria-label="Previous year"><ChevronLeft size={16} /></button>
      <span className="font-semibold text-sm w-14 text-center">{year}</span>
      <button className="p-1.5 rounded hover:bg-stone-100" onClick={() => setYear(year + 1)} aria-label="Next year"><ChevronRight size={16} /></button>
      {!years.includes(year) && <span className="text-xs text-stone-500 ml-2">No plans yet for {year}</span>}
    </div>
  );
}

function MonthView({ d }) {
  const { plans, lines, year, today, settings, rcas, open } = d;
  const [m, setM] = useState(today.startsWith(String(year)) ? monthOf(today) : 1);
  useEffect(() => { setM(today.startsWith(String(year)) ? monthOf(today) : 1); }, [year]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = monthRange(year, m);
  const list = plans.filter((p) => p.start_date <= r.end && p.end_date >= r.start);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2"><YearPicker d={d} />
        <div className="flex items-center gap-1 ml-2">
          <button className="p-1.5 rounded hover:bg-stone-100" onClick={() => setM((x) => (x === 1 ? 12 : x - 1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
          <span className="font-semibold text-sm w-24 text-center">{MONTHS[m - 1]} {year}</span>
          <button className="p-1.5 rounded hover:bg-stone-100" onClick={() => setM((x) => (x === 12 ? 1 : x + 1))} aria-label="Next month"><ChevronRight size={16} /></button>
        </div>
      </div>
      {!list.length && <Card className="p-6 text-sm text-stone-500 text-center">Nothing planned in {MONTHS[m - 1]} {year}.</Card>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {list.map((p) => { const st = planStatus(p, today, settings, rcas); const c = lineColor(lines, p.line); return (
          <Card key={p.id} className="p-3 space-y-2 cursor-pointer hover:bg-stone-50" onClick={() => open(p)}>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm font-medium truncate">{p.title}</p><span className="text-[11px] px-1.5 rounded" style={{ background: c.bg, color: c.fg }}>{p.line}</span></div><Badge s={st} /></div>
            <ProgressBar s={st} />
            <p className="text-[11px] text-stone-500">{dmy(p.start_date)} to {dmy(st.end)} · actual {st.progress}% · expected {st.expected}%{p.owner ? ` · ${p.owner}` : ""}</p>
          </Card>); })}
      </div>
    </div>
  );
}

function PlanList({ d }) {
  const { plans, lines, today, settings, rcas, open, onRca } = d;
  const [q, setQ] = useState(""); const [line, setLine] = useState(""); const [stat, setStat] = useState("");
  const rows = plans.map((p) => ({ p, s: planStatus(p, today, settings, rcas) }))
    .filter(({ p, s }) => (!line || p.line === line) && (!stat || s.key === stat) && matchQ(q, p.title, p.line, p.owner || ""));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <YearPicker d={d} />
        <SearchBox value={q} onChange={setQ} placeholder="Search plans…" className="w-52" />
        <select className={`${inputCls} !w-auto`} value={line} onChange={(e) => setLine(e.target.value)}><option value="">All rows</option>{lines.map((l) => <option key={l.name}>{l.name}</option>)}</select>
        <select className={`${inputCls} !w-auto`} value={stat} onChange={(e) => setStat(e.target.value)}><option value="">All statuses</option>{Object.entries(STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-white" style={{ background: NAVY }}>{["Row", "Plan", "Dates", "Progress", "Status", "Owner", ""].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ p, s }) => (
              <tr key={p.id} className="border-t border-stone-100 hover:bg-stone-50">
                <td className="px-3 py-2 text-xs">{p.line}</td>
                <td className="px-3 py-2"><button className="text-left font-medium text-stone-900 hover:underline" onClick={() => open(p)}>{p.title}</button></td>
                <td className="px-3 py-2 text-xs text-stone-600 whitespace-nowrap">{dmy(p.start_date)} – {dmy(s.end)}</td>
                <td className="px-3 py-2 w-40"><ProgressBar s={s} /><span className="text-[11px] text-stone-500">{s.progress}% of {s.expected}% due</span></td>
                <td className="px-3 py-2"><Badge s={s} /></td>
                <td className="px-3 py-2 text-xs">{p.owner || "–"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {(s.key === "deviating" || s.key === "risk") && d.canUpdate && <Btn variant="ghost" onClick={() => onRca(p)}>RCA</Btn>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-stone-500">No plans match.</td></tr>}
          </tbody>
        </table>
      </Card>
      <RcaHistory d={d} />
    </div>
  );
}

function RcaHistory({ d }) {
  const { rcas, plans } = d;
  const mine = rcas.filter((r) => plans.some((p) => p.id === r.plan_id));
  if (!mine.length) return null;
  return (
    <Card className="p-4">
      <p className="text-sm font-semibold mb-2">Root cause analyses</p>
      <div className="space-y-2">
        {mine.map((r) => { const p = plans.find((x) => x.id === r.plan_id); return (
          <div key={r.id} className="border-t border-stone-100 pt-2 first:border-0 first:pt-0 text-sm">
            <p className="font-medium">{p?.title} <span className="text-xs font-normal text-stone-500">· {r.cause} · {dmy(String(r.at).slice(0, 10))}{r.by_name ? ` · ${r.by_name}` : ""}</span></p>
            <p className="text-stone-700">{r.why}</p>
            {r.prevention && <p className="text-xs text-stone-600">Fix: {r.prevention}{r.owner ? ` (${r.owner})` : ""}{r.new_target ? ` · revised target ${dmy(r.new_target)}` : ""}</p>}
          </div>); })}
      </div>
    </Card>
  );
}

function CompassDashboard({ d }) {
  const { plans, lines, year, today, settings, rcas, open, onRca, canUpdate } = d;
  const sum = useMemo(() => summarize(plans, today, settings, rcas), [plans, today, settings, rcas]);
  const monthly = MONTHS.map((_, i) => {
    const rows = sum.rows.filter((r) => monthOf(r.p.start_date) === i + 1 && r.s.key !== "notstarted");
    const avg = (f) => (rows.length ? Math.round(rows.reduce((a, r) => a + f(r), 0) / rows.length) : 0);
    return { planned: avg((r) => r.s.expected), actual: avg((r) => r.s.progress) };
  });
  const perLine = lines.map((l) => { const rows = sum.rows.filter((r) => r.p.line === l.name && r.s.key !== "notstarted"); return { name: l.name, actual: rows.length ? Math.round(rows.reduce((a, r) => a + r.s.progress, 0) / rows.length) : 0, n: rows.length }; }).filter((x) => x.n > 0);
  const attention = sum.rows.filter((r) => r.s.key === "deviating" || r.s.key === "risk").sort((a, b) => b.s.gap - a.s.gap).slice(0, 8);
  const yearPct = sum.total ? Math.round(sum.rows.reduce((a, r) => a + r.s.progress, 0) / sum.total) : 0;
  return (
    <div className="space-y-4">
      <YearPicker d={d} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard label="Plans" value={sum.total} sub={`${sum.done} done · ${sum.notstarted} not started`} />
        <StatCard label="On track" value={sum.ontrack} tone="good" />
        <StatCard label="At risk" value={sum.risk} tone="warn" />
        <StatCard label="Deviating" value={sum.deviating} tone="bad" />
        <StatCard label="RCA due" value={sum.rcaDue} tone={sum.rcaDue ? "bad" : "slate"} sub={`Year ${yearPct}% complete`} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-3"><ChartCanvas height={260} spec={{ type: "bar", title: "Planned vs actual progress by month (%)", labels: MONTHS, series: [{ name: "Planned so far", values: monthly.map((m) => m.planned) }, { name: "Actual", values: monthly.map((m) => m.actual) }], format: (n) => `${Math.round(n)}%` }} /></Card>
        <Card className="p-3"><ChartCanvas height={260} spec={{ type: "bar", title: "Actual progress by row (%)", labels: perLine.map((x) => x.name.replace(" (own brand)", "")), series: [{ name: "Actual", values: perLine.map((x) => x.actual) }], format: (n) => `${Math.round(n)}%` }} /></Card>
      </div>
      <Card className="p-4">
        <p className="text-sm font-semibold mb-2">Needs your attention</p>
        {!attention.length && <p className="text-sm text-stone-500">Nothing is behind plan today.</p>}
        {attention.map(({ p, s }) => (
          <div key={p.id} className="flex items-center gap-3 py-2 border-t border-stone-100 first:border-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.dot }} />
            <button className="flex-1 min-w-0 text-left" onClick={() => open(p)}><span className="block text-sm truncate">{p.line}: {p.title}</span><span className="block text-[11px] text-stone-500">Planned {s.expected}%, actual {s.progress}% · {dmy(p.start_date)} to {dmy(s.end)}</span></button>
            <Badge s={s} />
            {canUpdate && s.key === "deviating" && <Btn variant="ghost" onClick={() => onRca(p)}>{s.hasRca ? "Add RCA" : "Write RCA"}</Btn>}
          </div>
        ))}
      </Card>
      <RcaHistory d={d} />
    </div>
  );
}

// ---------- module ----------
export default function Compass({ profile, initial }) {
  const role = profile?.role;
  const canManage = role === "admin";
  const canUpdate = ["admin", "gm", "pm"].includes(role);
  const today = todayStr();
  const [year, setYear] = useState(Number(today.slice(0, 4)) < 2027 ? 2027 : Number(today.slice(0, 4)));
  const [lines, setLines] = useState([]); const [allPlans, setAllPlans] = useState([]); const [rcas, setRcas] = useState([]); const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const [modal, setModal] = useState(null); // {kind:'plan', plan} | {kind:'rca', plan}

  const load = useCallback(async () => {
    const [a, b, c, e] = await Promise.all([
      supabase.from("compass_lines").select("*").order("sort"), supabase.from("compass_plans").select("*").order("start_date"),
      supabase.from("compass_rca").select("*").order("at", { ascending: false }), supabase.from("compass_settings").select("*").eq("id", 1).maybeSingle(),
    ]);
    const bad = [a, b, c, e].find((r) => r.error);
    if (bad) setError(/relation|does not exist|schema cache/i.test(bad.error.message) ? "The Compass tables are not set up yet. Run migration_122.sql in the Supabase SQL editor, then reload." : bad.error.message);
    else setError("");
    setLines(a.data || []); setAllPlans(b.data || []); setRcas(c.data || []); setSettings(e.data || {});
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const ch = supabase.channel("compass-live").on("postgres_changes", { event: "*", schema: "public", table: "compass_plans" }, load).on("postgres_changes", { event: "*", schema: "public", table: "compass_rca" }, load).subscribe();
    return () => supabase.removeChannel(ch);
  }, [load]);

  const plans = useMemo(() => allPlans.filter((p) => p.year === year), [allPlans, year]);
  const years = useMemo(() => [...new Set(allPlans.map((p) => p.year))], [allPlans]);
  const stFor = (p) => planStatus(p, today, settings, rcas);
  const d = {
    plans, lines, year, setYear, years, today, settings, rcas, canManage, canUpdate,
    open: (p) => setModal({ kind: "plan", plan: p }), onAdd: () => setModal({ kind: "plan", plan: null }), onRca: (p) => setModal({ kind: "rca", plan: p }),
  };
  const done = () => { setModal(null); load(); };

  if (loading) return <p className="text-sm text-stone-500">Loading Compass…</p>;
  if (error) return <Card className="p-4 text-sm text-rose-700">{error}</Card>;
  const tabs = [
    { id: "dash", label: "Dashboard", icon: LayoutDashboard, render: () => <CompassDashboard d={d} /> },
    { id: "board", label: "Year board", icon: CompassIcon, render: () => <YearBoard d={d} /> },
    { id: "month", label: "Month", icon: CalendarRange, render: () => <MonthView d={d} /> },
    { id: "list", label: "All plans & RCA", icon: ListChecks, render: () => <PlanList d={d} /> },
  ];
  return (
    <>
      <ModuleShell title="T&P Compass" subtitle="The yearly product plan: what is planned each month, how far along it is, and where we are off course." tabs={tabs} initial={initial} />
      {modal?.kind === "plan" && <PlanModal plan={modal.plan} year={year} lines={lines} canManage={canManage} canUpdate={canUpdate} today={today} settings={settings} rcas={rcas} profile={profile} onClose={() => setModal(null)} onSaved={done} onRca={(p) => setModal({ kind: "rca", plan: p })} />}
      {modal?.kind === "rca" && <RcaModal plan={modal.plan} st={stFor(modal.plan)} profile={profile} onClose={() => setModal(null)} onSaved={done} />}
    </>
  );
}
