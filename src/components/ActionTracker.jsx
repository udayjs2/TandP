import { useEffect, useMemo, useState } from "react";
import { Plus, Check, RotateCcw, Pencil, Trash2, X, ListChecks, Sparkles, MessageSquarePlus } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import SearchSelect from "./SearchSelect";
import { todayStr } from "../lib/helpers";
import { isSalesPerson } from "../lib/orgRoles";
import { extractActions, normKey } from "../lib/leadActions";

// Action tracker: what has to be done next on each lead, by whom, by when, and how far it has got.
// Actions come from (1) follow-up dates on logged visits, (2) to-dos found in the lead's notes, (3) added by hand.
// Progress updates are logged on each action; when it is finished it moves to Completed.
const dmy = (d) => (d ? d.split("-").reverse().join("-") : "—");
const dmyT = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-") : "");
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const isOpen = (a) => a.status === "Open" || a.status === "In Progress";
const STATE = { Open: "Not started", "In Progress": "In progress", Done: "Completed", Cancelled: "Cancelled" };
const STATE_CLS = { Open: "bg-stone-100 text-stone-700", "In Progress": "bg-indigo-100 text-indigo-800", Done: "bg-emerald-100 text-emerald-800", Cancelled: "bg-stone-100 text-stone-500" };

function dueInfo(a, today) {
  if (!isOpen(a) || !a.due_date) return null;
  if (a.due_date < today) { const days = Math.round((new Date(today) - new Date(a.due_date)) / 86400000); return { text: `Overdue ${days}d`, cls: "bg-rose-100 text-rose-800" }; }
  if (a.due_date === today) return { text: "Due today", cls: "bg-amber-100 text-amber-800" };
  return { text: `Due ${dmy(a.due_date)}`, cls: "bg-sky-100 text-sky-800" };
}

function Row({ a, lead, empName, note, updates, onChanged, showLead, today, profile }) {
  const [mode, setMode] = useState(null); // "update" | "done" | "edit"
  const [hist, setHist] = useState(false);
  const [u, setU] = useState({ note: "", progress: String(a.progress || 0) });
  const [outcome, setOutcome] = useState("");
  const [f, setF] = useState({ action: a.action, due: a.due_date || "" });
  const [err, setErr] = useState("");
  const di = dueInfo(a, today);
  const patch = async (p) => { const { error } = await supabase.from("lead_actions").update(p).eq("id", a.id); if (error) return setErr(error.message); setMode(null); setErr(""); onChanged(); };
  const addUpdate = async () => {
    if (!u.note.trim()) return setErr("Write what has happened.");
    const { error } = await supabase.from("lead_action_updates").insert({ action_id: a.id, note: u.note.trim(), progress: Number(u.progress) || 0, created_by_name: profile?.name || null });
    if (error) return setErr(error.message);
    setU({ note: "", progress: u.progress }); setMode(null); setErr(""); onChanged();
  };
  const complete = () => patch({ status: "Done", outcome: outcome.trim() || null, done_at: new Date().toISOString(), done_by_name: profile?.name || null });
  const del = async () => { if (!confirm("Delete this action and its updates?")) return; const { error } = await supabase.from("lead_actions").delete().eq("id", a.id); if (error) setErr(error.message); else onChanged(); };
  const ups = updates || [];
  const pct = a.status === "Done" ? 100 : a.progress || 0;
  return (
    <div className="py-3 border-t border-stone-100 first:border-0" data-testid="action-row">
      <div className="flex items-start gap-2 flex-wrap">
        <div className="flex-1 min-w-[14rem]">
          <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${STATE_CLS[a.status]}`} data-testid="action-state">{STATE[a.status]}{a.status === "In Progress" ? ` · ${pct}%` : ""}</span>
            {di && <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${di.cls}`} data-testid="action-due">{di.text}</span>}
            {a.kind === "note" && <span className="text-[10px] text-stone-400">from notes</span>}
          </div>
          {mode === "edit" ? (
            <div className="flex flex-wrap gap-2 items-end">
              <input className={inputCls + " flex-1 min-w-[12rem]"} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} aria-label="Action" />
              <input type="date" className={inputCls + " w-auto"} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} aria-label="Due date" />
              <Btn onClick={() => f.action.trim() && patch({ action: f.action.trim(), due_date: f.due || null })}>Save</Btn>
              <Btn variant="ghost" onClick={() => setMode(null)}><X size={13} /></Btn>
            </div>
          ) : <div className={`text-sm ${a.status === "Done" ? "text-stone-500" : "font-medium"}`}>{a.action}</div>}
          <div className="text-[11px] text-stone-500 mt-0.5">
            {showLead && lead && <><b className="text-stone-700">{lead.company_name}</b> <span className="text-stone-400">{lead.lead_number} · {lead.status}</span> · </>}
            {empName ? `Owner ${empName}` : "No owner"}{a.due_date && !di ? ` · due ${dmy(a.due_date)}` : ""}
            {a.status === "Done" && <> · completed {dmyT(a.done_at)}{a.done_by_name ? ` by ${a.done_by_name}` : ""}{a.outcome ? ` — ${a.outcome}` : ""}</>}
          </div>
          {a.status !== "Done" && pct > 0 && <div className="h-1.5 bg-stone-100 rounded-full mt-1.5 max-w-xs overflow-hidden"><div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} data-testid="action-bar" /></div>}
          {ups[0] && <div className="text-[11px] text-stone-600 mt-1" data-testid="action-latest"><b className="text-stone-500">Latest update ({dmyT(ups[0].created_at)}):</b> {ups[0].note}{ups[0].created_by_name ? <span className="text-stone-400"> — {ups[0].created_by_name}</span> : null}</div>}
          {ups.length > 1 && <button className="text-[11px] text-indigo-700 hover:underline mt-0.5" onClick={() => setHist(!hist)}>{hist ? "Hide history" : `All updates (${ups.length})`}</button>}
          {hist && <div className="mt-1 pl-3 border-l-2 border-stone-200 space-y-0.5">{ups.map((x) => <div key={x.id} className="text-[11px] text-stone-600">{dmyT(x.created_at)}{x.progress != null ? ` · ${x.progress}%` : ""} — {x.note}{x.created_by_name ? <span className="text-stone-400"> ({x.created_by_name})</span> : null}</div>)}</div>}
          {showLead && note && isOpen(a) && !ups[0] && <div className="text-[11px] text-stone-400 mt-0.5 italic truncate max-w-xl">Last lead note ({dmy(note.activity_date)}): {note.notes || note.requirements || note.customer_response}</div>}
        </div>
        {mode !== "edit" && (
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {isOpen(a) ? <>
              <Btn variant="ghost" onClick={() => setMode(mode === "update" ? null : "update")} data-testid="btn-update"><MessageSquarePlus size={13} /> Update</Btn>
              <Btn variant="ghost" onClick={() => setMode(mode === "done" ? null : "done")}><Check size={13} /> Complete</Btn>
            </> : <Btn variant="ghost" onClick={() => patch({ status: "In Progress", progress: 75, outcome: null })}><RotateCcw size={13} /> Reopen</Btn>}
            <button className="text-stone-400 hover:text-indigo-700 p-1" onClick={() => { setF({ action: a.action, due: a.due_date || "" }); setMode("edit"); }} aria-label="Edit action"><Pencil size={14} /></button>
            <button className="text-stone-400 hover:text-rose-600 p-1" onClick={del} aria-label="Delete action"><Trash2 size={14} /></button>
          </div>
        )}
      </div>
      {mode === "update" && (
        <div className="mt-2 flex gap-2 flex-wrap items-end" data-testid="update-form">
          <input className={inputCls + " flex-1 min-w-[14rem]"} placeholder="Progress update — what has been done / what is pending" value={u.note} onChange={(e) => setU({ ...u, note: e.target.value })} aria-label="Update note" data-testid="update-note" />
          <select className={inputCls + " w-auto"} value={u.progress} onChange={(e) => setU({ ...u, progress: e.target.value })} aria-label="Progress">{[0, 10, 25, 50, 75, 90].map((p) => <option key={p} value={p}>{p}% done</option>)}</select>
          <Btn onClick={addUpdate} data-testid="update-save">Save update</Btn>
        </div>
      )}
      {mode === "done" && (
        <div className="flex gap-2 mt-2 flex-wrap items-center">
          <input className={inputCls + " flex-1 min-w-[12rem]"} placeholder="Result / how it ended (optional)" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome" data-testid="action-outcome" />
          <Btn onClick={complete}>Mark completed</Btn>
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
    const { error } = await supabase.from("lead_actions").insert({ lead_id: target.id, action: f.action.trim(), due_date: f.due || null, assigned_to: f.who || target.salesperson_id || null, created_by_name: profile?.name || null, kind: "manual", source_text: normKey(f.action) });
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
      <div className="flex gap-2"><Btn onClick={save}><Plus size={14} /> Add action</Btn><Btn variant="ghost" onClick={onCancel}>Cancel</Btn></div>
    </div>
  );
}

// to-dos found in the notes of leads that are not on the tracker yet; tick the ones to add
// leads: [{ id, lead_number, company_name, notes, salesperson_id }], acts: lead_activities rows, actions: existing lead_actions
function suggestionsFor(leads, acts, actions, today) {
  const have = {}; actions.forEach((a) => { (have[a.lead_id] = have[a.lead_id] || new Set()).add(a.source_text || normKey(a.action)); (have[a.lead_id]).add(normKey(a.action)); });
  const out = [];
  leads.forEach((l) => {
    const seen = new Set(have[l.id] || []);
    const push = (txt, source_activity_id, base, dueFallback) => extractActions(txt, base || today).forEach((x) => {
      if (seen.has(x.key)) return; seen.add(x.key);
      out.push({ id: `${l.id}-${out.length}`, lead: l, text: x.text, key: x.key, due: x.due || dueFallback || "", source_activity_id: source_activity_id || null, from: source_activity_id ? "visit note" : "lead notes" });
    });
    if (l.notes) push(l.notes, null, today, "");
    acts.filter((a) => a.lead_id === l.id).forEach((a) => { push(a.notes, a.id, a.activity_date, a.next_followup_date); push(a.customer_response, a.id, a.activity_date, a.next_followup_date); });
  });
  return out;
}

function Suggestions({ leads, acts, actions, profile, onDone, scopeLabel }) {
  const today = todayStr();
  const list = useMemo(() => suggestionsFor(leads, acts, actions, today), [leads, acts, actions, today]);
  const [sel, setSel] = useState(null);       // id -> { on, due }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const state = (s) => sel?.[s.id] || { on: true, due: s.due };
  const set = (s, p) => setSel({ ...(sel || {}), [s.id]: { ...state(s), ...p } });
  const chosen = list.filter((s) => state(s).on);
  const importIt = async () => {
    setBusy(true); setErr("");
    const rows = chosen.map((s) => ({ lead_id: s.lead.id, action: s.text, due_date: state(s).due || null, assigned_to: s.lead.salesperson_id || null, source_activity_id: s.source_activity_id, source_text: s.key, kind: "note", created_by_name: profile?.name || null }));
    const { error } = await supabase.from("lead_actions").insert(rows);
    setBusy(false);
    if (error) return setErr(error.message);
    setSel(null); onDone(rows.length);
  };
  if (!list.length) return <p className="text-sm text-stone-500 py-1" data-testid="no-suggestions">No new to-dos found in {scopeLabel}.</p>;
  return (
    <div data-testid="suggestions">
      <p className="text-xs text-stone-500 mb-2">{list.length} possible action{list.length === 1 ? "" : "s"} found in {scopeLabel}. Untick any that are not actions and set the date; they are added to the tracker as "from notes".</p>
      <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg px-3 bg-white">
        {list.map((s) => (
          <div key={s.id} className="py-2 flex items-start gap-2 flex-wrap" data-testid="suggestion">
            <input type="checkbox" className="mt-1" checked={state(s).on} onChange={(e) => set(s, { on: e.target.checked })} aria-label={`Add: ${s.text}`} />
            <div className="flex-1 min-w-[14rem]"><div className="text-sm">{s.text}</div><div className="text-[11px] text-stone-400">{leads.length > 1 || !scopeLabel.startsWith("this") ? `${s.lead.company_name} · ` : ""}{s.from}</div></div>
            <input type="date" className={inputCls + " w-auto"} value={state(s).due} onChange={(e) => set(s, { due: e.target.value })} aria-label="Due date" />
          </div>
        ))}
      </div>
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
      <div className="mt-2 flex gap-2 items-center"><Btn onClick={importIt} disabled={busy || !chosen.length}><Plus size={14} /> Add {chosen.length} to tracker</Btn><button className="text-xs underline text-stone-500" onClick={() => setSel(Object.fromEntries(list.map((s) => [s.id, { on: false, due: state(s).due }])))}>Untick all</button></div>
    </div>
  );
}

// Section shown inside a lead
export function LeadActions({ lead, profile, salespeople, onChanged }) {
  const today = todayStr();
  const [rows, setRows] = useState([]);
  const [ups, setUps] = useState({});
  const [acts, setActs] = useState([]);
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [msg, setMsg] = useState("");
  const load = async () => {
    const [{ data: a }, { data: ac }] = await Promise.all([
      supabase.from("lead_actions").select("*").eq("lead_id", lead.id).order("created_at", { ascending: false }),
      supabase.from("lead_activities").select("id, lead_id, notes, customer_response, activity_date, next_followup_date").eq("lead_id", lead.id),
    ]);
    setRows(a || []); setActs(ac || []);
    const ids = (a || []).map((x) => x.id);
    if (ids.length) { const { data: u } = await supabase.from("lead_action_updates").select("*").in("action_id", ids).order("created_at", { ascending: false }); const g = {}; (u || []).forEach((x) => (g[x.action_id] = g[x.action_id] || []).push(x)); setUps(g); } else setUps({});
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [lead.id, lead.last_activity_at]);
  const sorted = [...rows].sort((a, b) => (isOpen(a) ? 0 : 1) - (isOpen(b) ? 0 : 1) || String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")));
  const changed = () => { load(); onChanged?.(); };
  const nOpen = rows.filter(isOpen).length;
  return (
    <div className="mb-4" data-testid="lead-actions">
      <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
        <div className="text-xs font-semibold uppercase text-stone-500">Action tracker ({nOpen} open · {rows.length - nOpen} completed)</div>
        <div className="flex gap-3">
          <button className="text-xs text-indigo-700 hover:underline inline-flex items-center gap-1" onClick={() => { setFinding(!finding); setAdding(false); }} data-testid="find-notes"><Sparkles size={12} /> Find actions in notes</button>
          <button className="text-xs text-indigo-700 hover:underline" onClick={() => { setAdding(!adding); setFinding(false); }}>{adding ? "Close" : "+ Add action"}</button>
        </div>
      </div>
      {msg && <p className="text-xs text-emerald-700 mb-1">{msg}</p>}
      {finding && <div className="mb-3"><Suggestions leads={[lead]} acts={acts} actions={rows} profile={profile} scopeLabel="this lead's notes" onDone={(n) => { setMsg(`${n} action${n === 1 ? "" : "s"} added from the notes.`); setFinding(false); changed(); }} /></div>}
      {adding && <AddForm lead={lead} salespeople={salespeople} profile={profile} onSaved={() => { load(); }} onCancel={() => setAdding(false)} />}
      <div className="border border-stone-200 rounded-lg px-3">
        {sorted.map((a) => <Row key={a.id} a={a} today={today} profile={profile} updates={ups[a.id]} empName={salespeople.find((s) => s.id === a.assigned_to)?.name} onChanged={changed} />)}
        {!sorted.length && <p className="text-xs text-stone-400 py-2">No actions yet. Use “Find actions in notes”, or a follow-up date on a logged visit adds one automatically.</p>}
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
  const [acts, setActs] = useState([]);
  const [ups, setUps] = useState({});
  const [view, setView] = useState("open");
  const [sp, setSp] = useState("");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    const [a, l, e, n, u] = await Promise.all([
      supabase.from("lead_actions").select("*").order("due_date", { ascending: true, nullsFirst: false }).limit(3000),
      supabase.from("sales_leads").select("id, lead_number, company_name, status, salesperson_id, notes"),
      supabase.from("employees").select("id, name, role, status").order("name"),
      supabase.from("lead_activities").select("id, lead_id, kind, notes, requirements, customer_response, activity_date, next_followup_date, created_at").order("activity_date", { ascending: false }).order("created_at", { ascending: false }).limit(2500),
      supabase.from("lead_action_updates").select("*").order("created_at", { ascending: false }).limit(4000),
    ]);
    if (a.error) setErr(`${a.error.message} (run migration_112.sql and migration_113.sql)`); else setErr("");
    setActions(a.data || []); setLeads(l.data || []); setEmps(e.data || []); setActs(n.data || []);
    const latest = {}; (n.data || []).forEach((x) => { if (!latest[x.lead_id] && (x.notes || x.requirements || x.customer_response)) latest[x.lead_id] = x; });
    setNotes(latest);
    const g = {}; (u.data || []).forEach((x) => (g[x.action_id] = g[x.action_id] || []).push(x)); setUps(g);
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("lead-actions").on("postgres_changes", { event: "*", schema: "public", table: "lead_actions" }, load).on("postgres_changes", { event: "*", schema: "public", table: "lead_action_updates" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, []);

  const leadOf = useMemo(() => Object.fromEntries(leads.map((l) => [l.id, l])), [leads]);
  const empName = (id) => emps.find((e) => e.id === id)?.name;
  const salespeople = emps.filter((e) => isSalesPerson(e.role) && e.status !== "Inactive");
  const open = actions.filter(isOpen);
  const inProg = actions.filter((a) => a.status === "In Progress");
  const overdue = open.filter((a) => a.due_date && a.due_date < today);
  const dueToday = open.filter((a) => a.due_date === today);
  const week = open.filter((a) => a.due_date && a.due_date > today && a.due_date <= addDays(today, 7));
  const completed = actions.filter((a) => a.status === "Done");
  const doneWeek = completed.filter((a) => a.done_at && a.done_at.slice(0, 10) >= addDays(today, -7));
  const views = { open: ["Open", open.length], progress: ["In progress", inProg.length], overdue: ["Overdue", overdue.length], today: ["Due today", dueToday.length], week: ["Next 7 days", week.length], done: ["Completed", completed.length], all: ["All", actions.length] };
  const base = { open, progress: inProg, overdue, today: dueToday, week, done: completed, all: actions }[view];
  const t = q.trim().toLowerCase();
  const shown = base.filter((a) => (!sp || a.assigned_to === sp) && (!t || `${a.action} ${leadOf[a.lead_id]?.company_name || ""} ${leadOf[a.lead_id]?.lead_number || ""}`.toLowerCase().includes(t)))
    .sort((a, b) => (view === "done" ? String(b.done_at || "").localeCompare(String(a.done_at || "")) : String(a.due_date || "9999").localeCompare(String(b.due_date || "9999"))));
  const kpi = (label, v, cls) => <Card className="p-3"><div className="text-[11px] uppercase tracking-wide text-stone-500">{label}</div><div className={`text-2xl font-bold ${cls || ""}`}>{v}</div></Card>;
  const activeLeads = leads.filter((l) => !["Won", "Lost"].includes(l.status));

  return (
    <div className="space-y-4" data-testid="action-tracker">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpi("Overdue", overdue.length, overdue.length ? "text-rose-700" : "")}{kpi("Due today", dueToday.length, dueToday.length ? "text-amber-700" : "")}{kpi("In progress", inProg.length, "text-indigo-700")}{kpi("Completed in last 7 days", doneWeek.length, "text-emerald-700")}
      </div>
      <Card className="p-4">
        <div className="flex items-center gap-2 flex-wrap mb-3">
          <div className="font-semibold flex items-center gap-1.5 mr-2"><ListChecks size={16} /> Action tracker</div>
          {Object.entries(views).map(([k, [lbl, n]]) => <button key={k} onClick={() => setView(k)} data-testid={`view-${k}`} className={`px-2.5 py-1 rounded-full text-xs border ${view === k ? "bg-indigo-700 text-white border-indigo-700" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}`}>{lbl} ({n})</button>)}
          <div className="flex-1" />
          <input className={inputCls + " w-44"} placeholder="Search action / lead…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search actions" />
          <select className={inputCls + " w-auto"} value={sp} onChange={(e) => setSp(e.target.value)} aria-label="Owner filter"><option value="">All owners</option>{salespeople.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <Btn variant="ghost" onClick={() => { setFinding(!finding); setAdding(false); }} data-testid="find-all"><Sparkles size={14} /> Find actions in notes</Btn>
          <Btn onClick={() => { setAdding(!adding); setFinding(false); }}><Plus size={14} /> Add action</Btn>
        </div>
        {msg && <p className="text-xs text-emerald-700 mb-2" data-testid="tracker-msg">{msg}</p>}
        {finding && <div className="mb-4 border border-indigo-200 bg-indigo-50/40 rounded-xl p-3"><Suggestions leads={activeLeads} acts={acts} actions={actions} profile={profile} scopeLabel="the notes of all open leads" onDone={(n) => { setMsg(`${n} action${n === 1 ? "" : "s"} added from lead notes.`); setFinding(false); load(); }} /></div>}
        {adding && <AddForm leads={activeLeads} salespeople={salespeople} profile={profile} onSaved={load} onCancel={() => setAdding(false)} />}
        {shown.map((a) => <Row key={a.id} a={a} lead={leadOf[a.lead_id]} showLead today={today} profile={profile} updates={ups[a.id]} empName={empName(a.assigned_to)} note={notes[a.lead_id]} onChanged={load} />)}
        {!shown.length && <p className="text-sm text-stone-400 py-3">Nothing here.</p>}
      </Card>
    </div>
  );
}
