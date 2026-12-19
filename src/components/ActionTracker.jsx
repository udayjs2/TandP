import { useEffect, useMemo, useState } from "react";
import { Plus, Check, RotateCcw, Pencil, Trash2, X, ListChecks } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import SearchSelect from "./SearchSelect";
import { todayStr } from "../lib/helpers";
import { isSalesPerson } from "../lib/orgRoles";

// Action tracker: what has to be done next on each lead, by whom and by when. Follow-ups logged on a lead land here automatically;
// actions can also be added by hand, on the lead or here.
const dmy = (d) => (d ? d.split("-").reverse().join("-") : "—");
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

function dueInfo(a, today) {
  if (a.status !== "Open") return { text: a.status === "Done" ? "Done" : "Cancelled", cls: "bg-emerald-100 text-emerald-800" };
  if (!a.due_date) return { text: "No date", cls: "bg-stone-100 text-stone-600" };
  if (a.due_date < today) { const days = Math.round((new Date(today) - new Date(a.due_date)) / 86400000); return { text: `Overdue ${days}d`, cls: "bg-rose-100 text-rose-800" }; }
  if (a.due_date === today) return { text: "Today", cls: "bg-amber-100 text-amber-800" };
  return { text: dmy(a.due_date), cls: "bg-sky-100 text-sky-800" };
}

function Row({ a, lead, empName, note, onChanged, showLead, today }) {
  const [mode, setMode] = useState(null); // "done" | "edit"
  const [outcome, setOutcome] = useState("");
  const [f, setF] = useState({ action: a.action, due: a.due_date || "", who: a.assigned_to || "" });
  const [err, setErr] = useState("");
  const di = dueInfo(a, today);
  const upd = async (patch) => { const { error } = await supabase.from("lead_actions").update(patch).eq("id", a.id); if (error) return setErr(error.message); setMode(null); setErr(""); onChanged(); };
  const done = () => upd({ status: "Done", outcome: outcome.trim() || null, done_at: new Date().toISOString() });
  const del = async () => { if (!confirm("Delete this action?")) return; const { error } = await supabase.from("lead_actions").delete().eq("id", a.id); if (error) setErr(error.message); else onChanged(); };
  return (
    <div className="py-2.5 border-t border-stone-100 first:border-0" data-testid="action-row">
      <div className="flex items-start gap-2 flex-wrap">
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${di.cls}`} data-testid="action-due">{di.text}</span>
        <div className="flex-1 min-w-[12rem]">
          {mode === "edit" ? (
            <div className="flex flex-wrap gap-2 items-end">
              <input className={inputCls + " flex-1 min-w-[12rem]"} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} aria-label="Action" />
              <input type="date" className={inputCls + " w-auto"} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} aria-label="Due date" />
              <Btn onClick={() => f.action.trim() && upd({ action: f.action.trim(), due_date: f.due || null })}>Save</Btn>
              <Btn variant="ghost" onClick={() => setMode(null)}><X size={13} /></Btn>
            </div>
          ) : <div className={`text-sm ${a.status !== "Open" ? "text-stone-500 line-through decoration-stone-300" : "font-medium"}`}>{a.action}</div>}
          <div className="text-[11px] text-stone-500 mt-0.5">
            {showLead && lead && <><b className="text-stone-700">{lead.company_name}</b> <span className="text-stone-400">{lead.lead_number} · {lead.status}</span> · </>}
            {empName ? `Owner ${empName}` : "No owner"}{a.due_date && a.status === "Open" ? ` · due ${dmy(a.due_date)}` : ""}
            {a.status === "Done" && <> · done {a.done_at ? dmy(a.done_at.slice(0, 10)) : ""}{a.done_by_name ? ` by ${a.done_by_name}` : ""}{a.outcome ? ` — ${a.outcome}` : ""}</>}
          </div>
          {showLead && note && a.status === "Open" && <div className="text-[11px] text-stone-400 mt-0.5 italic truncate max-w-xl">Last note ({dmy(note.activity_date)}): {note.notes || note.requirements || note.customer_response}</div>}
        </div>
        {mode !== "edit" && (
          <div className="flex items-center gap-1.5 shrink-0">
            {a.status === "Open" ? <Btn variant="ghost" onClick={() => setMode(mode === "done" ? null : "done")}><Check size={13} /> Done</Btn> : <Btn variant="ghost" onClick={() => upd({ status: "Open", outcome: null, done_at: null, done_by_name: null })}><RotateCcw size={13} /> Reopen</Btn>}
            <button className="text-stone-400 hover:text-indigo-700 p-1" onClick={() => { setF({ action: a.action, due: a.due_date || "", who: a.assigned_to || "" }); setMode("edit"); }} aria-label="Edit action"><Pencil size={14} /></button>
            <button className="text-stone-400 hover:text-rose-600 p-1" onClick={del} aria-label="Delete action"><Trash2 size={14} /></button>
          </div>
        )}
      </div>
      {mode === "done" && (
        <div className="flex gap-2 mt-2 flex-wrap items-center">
          <input className={inputCls + " flex-1 min-w-[12rem]"} placeholder="What happened? (optional)" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome" data-testid="action-outcome" />
          <Btn onClick={done}>Mark done</Btn>
        </div>
      )}
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
    </div>
  );
}

function AddForm({ lead, leads, salespeople, profile, onSaved, onCancel }) {
  const [f, setF] = useState({ lead: lead?.id || "", action: "", due: addDays(todayStr(), 1), who: "" });
  const [err, setErr] = useState("");
  const target = lead || leads?.find((l) => l.id === f.lead);
  const save = async () => {
    if (!target) return setErr("Choose the lead.");
    if (!f.action.trim()) return setErr("Write the action.");
    const { error } = await supabase.from("lead_actions").insert({ lead_id: target.id, action: f.action.trim(), due_date: f.due || null, assigned_to: f.who || target.salesperson_id || null, created_by_name: profile?.name || null });
    if (error) return setErr(error.message);
    setF({ ...f, action: "" }); setErr(""); onSaved();
  };
  return (
    <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-3 mb-3" data-testid="action-add">
      <div className="grid sm:grid-cols-2 gap-x-3">
        {!lead && <Field label="Lead"><SearchSelect testid="add-lead" value={f.lead} onChange={(v) => setF({ ...f, lead: v })} placeholder="Search lead / company…" options={(leads || []).map((l) => ({ id: l.id, label: `${l.company_name} (${l.lead_number})` }))} /></Field>}
        <Field label="Action"><input className={inputCls} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} placeholder="e.g. Send revised quotation" aria-label="New action" data-testid="add-action" /></Field>
        <Field label="Due date"><input type="date" className={inputCls} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} aria-label="New due date" /></Field>
        <Field label="Owner"><select className={inputCls} value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} aria-label="Owner"><option value="">Lead's salesperson</option>{salespeople.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      </div>
      {err && <p className="text-xs text-rose-600 mb-1">{err}</p>}
      <div className="flex gap-2"><Btn onClick={save} data-testid="add-save"><Plus size={14} /> Add action</Btn><Btn variant="ghost" onClick={onCancel}>Cancel</Btn></div>
    </div>
  );
}

// Section shown inside a lead
export function LeadActions({ lead, profile, salespeople, onChanged }) {
  const today = todayStr();
  const [rows, setRows] = useState([]);
  const [adding, setAdding] = useState(false);
  const load = async () => { const { data } = await supabase.from("lead_actions").select("*").eq("lead_id", lead.id).order("created_at", { ascending: false }); setRows(data || []); };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [lead.id, lead.last_activity_at]);
  const sorted = [...rows].sort((a, b) => (a.status === "Open" ? 0 : 1) - (b.status === "Open" ? 0 : 1) || String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")));
  const changed = () => { load(); onChanged?.(); };
  return (
    <div className="mb-4" data-testid="lead-actions">
      <div className="flex items-center justify-between mb-1.5">
        <div className="text-xs font-semibold uppercase text-stone-500">Action tracker ({rows.filter((r) => r.status === "Open").length} open)</div>
        <button className="text-xs text-indigo-700 hover:underline" onClick={() => setAdding(!adding)}>{adding ? "Close" : "+ Add action"}</button>
      </div>
      {adding && <AddForm lead={lead} salespeople={salespeople} profile={profile} onSaved={() => { load(); }} onCancel={() => setAdding(false)} />}
      <div className="border border-stone-200 rounded-lg px-3">
        {sorted.map((a) => <Row key={a.id} a={a} today={today} empName={salespeople.find((s) => s.id === a.assigned_to)?.name} onChanged={changed} />)}
        {!sorted.length && <p className="text-xs text-stone-400 py-2">No actions yet. A follow-up date on a logged visit adds one automatically.</p>}
      </div>
    </div>
  );
}

// CRM & Sales -> Action Tracker
export default function ActionTracker({ profile }) {
  const today = todayStr();
  const [actions, setActions] = useState([]);
  const [leads, setLeads] = useState([]);
  const [emps, setEmps] = useState([]);
  const [notes, setNotes] = useState({});
  const [view, setView] = useState("open");
  const [sp, setSp] = useState("");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState("");

  const load = async () => {
    const [a, l, e, n] = await Promise.all([
      supabase.from("lead_actions").select("*").order("due_date", { ascending: true, nullsFirst: false }).limit(2000),
      supabase.from("sales_leads").select("id, lead_number, company_name, status, salesperson_id"),
      supabase.from("employees").select("id, name, role, status").order("name"),
      supabase.from("lead_activities").select("lead_id, kind, notes, requirements, customer_response, activity_date, created_at").order("activity_date", { ascending: false }).order("created_at", { ascending: false }).limit(1500),
    ]);
    if (a.error) setErr(`${a.error.message} (run migration_112.sql)`); else setErr("");
    setActions(a.data || []); setLeads(l.data || []); setEmps(e.data || []);
    const latest = {}; (n.data || []).forEach((x) => { if (!latest[x.lead_id] && (x.notes || x.requirements || x.customer_response)) latest[x.lead_id] = x; });
    setNotes(latest);
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("lead-actions").on("postgres_changes", { event: "*", schema: "public", table: "lead_actions" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, []);

  const leadOf = useMemo(() => Object.fromEntries(leads.map((l) => [l.id, l])), [leads]);
  const empName = (id) => emps.find((e) => e.id === id)?.name;
  const salespeople = emps.filter((e) => isSalesPerson(e.role) && e.status !== "Inactive");
  const open = actions.filter((a) => a.status === "Open");
  const overdue = open.filter((a) => a.due_date && a.due_date < today);
  const dueToday = open.filter((a) => a.due_date === today);
  const week = open.filter((a) => a.due_date && a.due_date > today && a.due_date <= addDays(today, 7));
  const doneWeek = actions.filter((a) => a.status === "Done" && a.done_at && a.done_at.slice(0, 10) >= addDays(today, -7));
  const views = { open: ["Open", open.length], overdue: ["Overdue", overdue.length], today: ["Due today", dueToday.length], week: ["Next 7 days", week.length], done: ["Done", actions.filter((a) => a.status === "Done").length], all: ["All", actions.length] };
  const base = { open, overdue, today: dueToday, week, done: actions.filter((a) => a.status === "Done"), all: actions }[view];
  const t = q.trim().toLowerCase();
  const shown = base.filter((a) => (!sp || a.assigned_to === sp) && (!t || `${a.action} ${leadOf[a.lead_id]?.company_name || ""} ${leadOf[a.lead_id]?.lead_number || ""}`.toLowerCase().includes(t)))
    .sort((a, b) => (view === "done" ? String(b.done_at || "").localeCompare(String(a.done_at || "")) : String(a.due_date || "9999").localeCompare(String(b.due_date || "9999"))));
  const kpi = (label, v, cls) => <Card className="p-3"><div className="text-[11px] uppercase tracking-wide text-stone-500">{label}</div><div className={`text-2xl font-bold ${cls || ""}`}>{v}</div></Card>;

  return (
    <div className="space-y-4" data-testid="action-tracker">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpi("Overdue", overdue.length, overdue.length ? "text-rose-700" : "")}{kpi("Due today", dueToday.length, dueToday.length ? "text-amber-700" : "")}{kpi("Next 7 days", week.length)}{kpi("Done in last 7 days", doneWeek.length, "text-emerald-700")}
      </div>
      <Card className="p-4">
        <div className="flex items-center gap-2 flex-wrap mb-3">
          <div className="font-semibold flex items-center gap-1.5 mr-2"><ListChecks size={16} /> Action tracker</div>
          {Object.entries(views).map(([k, [lbl, n]]) => <button key={k} onClick={() => setView(k)} data-testid={`view-${k}`} className={`px-2.5 py-1 rounded-full text-xs border ${view === k ? "bg-indigo-700 text-white border-indigo-700" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}`}>{lbl} ({n})</button>)}
          <div className="flex-1" />
          <input className={inputCls + " w-44"} placeholder="Search action / lead…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search actions" />
          <select className={inputCls + " w-auto"} value={sp} onChange={(e) => setSp(e.target.value)} aria-label="Owner filter"><option value="">All owners</option>{salespeople.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <Btn onClick={() => setAdding(!adding)}><Plus size={14} /> Add action</Btn>
        </div>
        {adding && <AddForm leads={leads.filter((l) => !["Won", "Lost"].includes(l.status))} salespeople={salespeople} profile={profile} onSaved={load} onCancel={() => setAdding(false)} />}
        {shown.map((a) => <Row key={a.id} a={a} lead={leadOf[a.lead_id]} showLead today={today} empName={empName(a.assigned_to)} note={notes[a.lead_id]} onChanged={load} />)}
        {!shown.length && <p className="text-sm text-stone-400 py-3">Nothing here.</p>}
      </Card>
    </div>
  );
}
