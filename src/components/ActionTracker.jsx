import { useEffect, useMemo, useState } from "react";
import { Plus, Check, RotateCcw, Pencil, Trash2, X, ListChecks, Sparkles, MessageSquarePlus, ChevronDown, ChevronUp, RefreshCw, Printer, Ban, UserRoundCog } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import SearchSelect from "./SearchSelect";
import { todayStr } from "../lib/helpers";
import { isSalesPerson } from "../lib/orgRoles";
import { extractActions, normKey } from "../lib/leadActions";
import MachineServiceAlert from "./MachineServiceAlert";
import ActionCharts, { STATUS_LBL, STATUS_COL, STATUS_ORDER } from "./ActionCharts";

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

function Row({ a, lead, empName, note, updates, onChanged, showLead, today, profile, salespeople = [] }) {
  const [mode, setMode] = useState(null); // "update" | "done" | "edit"
  const [hist, setHist] = useState(false);
  const [u, setU] = useState({ note: "", progress: String(a.progress || 0) });
  const [outcome, setOutcome] = useState("");
  const [newOwner, setNewOwner] = useState(a.assigned_to || "");
  const reassign = async () => {
    if (newOwner === (a.assigned_to || "")) return setErr("Pick a different salesperson.");
    const who = salespeople.find((x) => x.id === newOwner)?.name || "nobody";
    const { error } = await supabase.from("lead_actions").update({ assigned_to: newOwner || null }).eq("id", a.id);
    if (error) return setErr(error.message);
    await supabase.from("lead_action_updates").insert({ action_id: a.id, note: `Reassigned from ${empName || "nobody"} to ${who}`, progress: a.progress || 0, created_by_name: profile?.name || null });
    setMode(null); setErr(""); onChanged();
  };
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
  const cantDo = () => { if (!outcome.trim()) return setErr("Write why this can't be done."); patch({ status: "Cancelled", outcome: outcome.trim(), done_at: null, done_by_name: profile?.name || null }); };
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
              <Btn variant="ghost" onClick={() => setMode(mode === "cant" ? null : "cant")} data-testid="btn-cant"><Ban size={13} /> Can't do</Btn>
              {salespeople.length > 0 && <Btn variant="ghost" onClick={() => { setNewOwner(a.assigned_to || ""); setMode(mode === "reassign" ? null : "reassign"); }} data-testid="btn-reassign"><UserRoundCog size={13} /> Reassign</Btn>}
            </> : <Btn variant="ghost" onClick={() => patch(a.status === "Cancelled" ? { status: "Open", progress: 0, outcome: null } : { status: "In Progress", progress: 75, outcome: null })}><RotateCcw size={13} /> Reopen</Btn>}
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
      {mode === "reassign" && (
        <div className="flex gap-2 mt-2 flex-wrap items-center" data-testid="reassign-form">
          <span className="text-xs text-stone-500">Now with <b>{empName || "nobody"}</b> — move to</span>
          <select className={inputCls + " w-auto min-w-[10rem]"} value={newOwner} onChange={(e) => setNewOwner(e.target.value)} aria-label="New owner" data-testid="reassign-select"><option value="">Nobody</option>{salespeople.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <Btn onClick={reassign} data-testid="reassign-save">Reassign</Btn>
        </div>
      )}
      {mode === "cant" && (
        <div className="flex gap-2 mt-2 flex-wrap items-center" data-testid="cant-form">
          <input className={inputCls + " flex-1 min-w-[12rem]"} placeholder="Why can't it be done? (reason)" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Reason" data-testid="cant-reason" />
          <Btn onClick={cantDo} data-testid="cant-save">Mark Can't do</Btn>
        </div>
      )}
      {a.status === "Cancelled" && <div className="text-[11px] text-orange-700 mt-1" data-testid="cant-note">Can't do{a.done_by_name ? ` — marked by ${a.done_by_name}` : ""}{a.outcome ? `: ${a.outcome}` : ""}</div>}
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
        {sorted.map((a) => <Row key={a.id} a={a} salespeople={salespeople} today={today} profile={profile} updates={ups[a.id]} empName={salespeople.find((s) => s.id === a.assigned_to)?.name} onChanged={changed} />)}
        {!sorted.length && <p className="text-xs text-stone-400 py-2">No actions yet. Use “Find actions in notes”, or a follow-up date on a logged visit adds one automatically.</p>}
      </div>
    </div>
  );
}

// CRM & Sales -> Action Tracker
const DEFAULT_STATUS = ["Open", "In Progress"];
const KIND_NAME = { followup: "Follow-up", note: "From notes", manual: "Added by hand" };
export default function ActionTracker({ profile }) {
  const today = todayStr();
  const [actions, setActions] = useState([]);
  const [leads, setLeads] = useState([]);
  const [emps, setEmps] = useState([]);
  const [notes, setNotes] = useState({});
  const [acts, setActs] = useState([]);
  const [ups, setUps] = useState({});
  const [statuses, setStatuses] = useState(DEFAULT_STATUS);
  const [dueF, setDueF] = useState("all"); // all | overdue | today | week | range
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sp, setSp] = useState("");
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [per, setPer] = useState(10);
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [printing, setPrinting] = useState(false);
  const [bulk, setBulk] = useState(null); // { from, to }
  const [biz, setBiz] = useState({});
  useEffect(() => { supabase.from("settings").select("*").eq("id", 1).maybeSingle().then(({ data }) => setBiz(data || {})); }, []);

  const load = async () => {
    const [a, l, e, n, u] = await Promise.all([
      supabase.from("lead_actions").select("*").order("due_date", { ascending: true, nullsFirst: false }).limit(3000),
      supabase.from("sales_leads").select("id, lead_number, company_name, status, salesperson_id, notes"),
      supabase.from("employees").select("id, name, role, status").order("name"),
      supabase.from("lead_activities").select("id, lead_id, kind, notes, requirements, customer_response, activity_date, next_followup_date, created_at").order("activity_date", { ascending: false }).order("created_at", { ascending: false }).limit(4000),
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
  const activeLeads = leads.filter((l) => !["Won", "Lost"].includes(l.status));
  const t = q.trim().toLowerCase();
  // people / type / search filters apply to both the table and the charts; status and date only to the table
  const scoped = useMemo(() => actions.filter((a) => (!sp || a.assigned_to === sp) && (!kind || (a.kind || "manual") === kind)
    && (!t || `${a.action} ${leadOf[a.lead_id]?.company_name || ""} ${leadOf[a.lead_id]?.lead_number || ""} ${a.created_by_name || ""}`.toLowerCase().includes(t))), [actions, sp, kind, t, leadOf]);
  const dueOk = (a) => {
    if (dueF === "all") return true;
    if (dueF === "overdue") return isOpen(a) && a.due_date && a.due_date < today;
    if (dueF === "today") return a.due_date === today;
    if (dueF === "week") return a.due_date && a.due_date >= today && a.due_date <= addDays(today, 7);
    return (!from || (a.due_date && a.due_date >= from)) && (!to || (a.due_date && a.due_date <= to));
  };
  const shown = useMemo(() => scoped.filter((a) => (!statuses.length || statuses.includes(a.status)) && dueOk(a))
    .sort((a, b) => (statuses.length === 1 && statuses[0] === "Done" ? String(b.done_at || "").localeCompare(String(a.done_at || "")) : String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")))),
  // eslint-disable-next-line
  [scoped, statuses, dueF, from, to, today]);
  const pages = Math.max(1, Math.ceil(shown.length / per));
  const pg = Math.min(page, pages);
  const slice = shown.slice((pg - 1) * per, pg * per);
  const reset = () => { setStatuses(DEFAULT_STATUS); setDueF("all"); setFrom(""); setTo(""); setSp(""); setKind(""); setQ(""); setPage(1); };
  const toggleStatus = (s) => { setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s])); setPage(1); };
  const filterText = [
    statuses.length ? `Status: ${statuses.map((s) => STATUS_LBL[s]).join(", ")}` : "Status: all",
    dueF === "all" ? "Due: any date" : dueF === "range" ? `Due: ${from ? dmy(from) : "…"} to ${to ? dmy(to) : "…"}` : `Due: ${{ overdue: "overdue", today: "today", week: "next 7 days" }[dueF]}`,
    sp ? `Assignee: ${empName(sp) || "—"}` : null, kind ? `Type: ${KIND_NAME[kind]}` : null, t ? `Search: ${q}` : null,
  ].filter(Boolean).map((x, i) => <div key={i}>{x}</div>);
  const chip = (a) => <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold text-white whitespace-nowrap" style={{ background: STATUS_COL[a.status] }} data-testid="action-state">{STATUS_LBL[a.status]}</span>;
  const dueCell = (a) => { const late = isOpen(a) && a.due_date && a.due_date < today; return a.due_date ? <span className={`inline-block px-2 py-0.5 rounded text-[11px] whitespace-nowrap ${late ? "bg-amber-400 text-white font-semibold" : "text-stone-700"}`} data-testid="action-due">{dmy(a.due_date)}</span> : <span className="text-stone-400">—</span>; };
  const detail = (a) => <Row a={a} salespeople={salespeople} lead={leadOf[a.lead_id]} showLead today={today} profile={profile} updates={ups[a.id]} empName={empName(a.assigned_to)} note={notes[a.lead_id]} onChanged={load} />;
  const sel = "border border-stone-300 rounded-lg px-2 py-1.5 text-sm bg-white w-full";
  const lbl = "block text-[11px] font-semibold text-stone-500 mb-0.5";

  return (
    <div className="space-y-4" data-testid="action-tracker">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      {["admin", "hr", "gm", "pm"].includes(profile?.role) && <MachineServiceAlert profile={profile} />}
      <Card className="p-3 sm:p-4">
        <div className="flex items-center gap-2 flex-wrap mb-3">
          <div className="font-semibold flex items-center gap-1.5 mr-2" style={{ color: "#2f3f87" }}><ListChecks size={16} /> Actions</div>
          <div className="flex-1" />
          <Btn variant="ghost" onClick={() => setBulk(bulk ? null : { from: sp || "", to: "" })} data-testid="bulk-reassign"><UserRoundCog size={14} /> Reassign actions</Btn>
          <Btn variant="ghost" onClick={() => setPrinting(true)} data-testid="print-actions"><Printer size={14} /> Print</Btn>
          <Btn variant="ghost" onClick={() => { setFinding(!finding); setAdding(false); }} data-testid="find-all"><Sparkles size={14} /> Find actions in notes</Btn>
          <Btn onClick={() => { setAdding(!adding); setFinding(false); }} data-testid="create-action"><Plus size={14} /> Create new action</Btn>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-x-3 gap-y-2 mb-3" data-testid="action-filters">
          <div className="col-span-2 md:col-span-2 xl:col-span-2">
            <label className={lbl}>Status</label>
            <div className="flex flex-wrap gap-1.5">{STATUS_ORDER.map((s) => <button key={s} type="button" onClick={() => toggleStatus(s)} data-testid={`status-${s.replace(/\s+/g, "")}`} className={`px-2.5 py-1 rounded text-xs font-semibold border ${statuses.includes(s) ? "text-white border-transparent" : "bg-white text-stone-500 border-stone-300"}`} style={statuses.includes(s) ? { background: STATUS_COL[s] } : undefined}>{STATUS_LBL[s]}</button>)}</div>
          </div>
          <div><label className={lbl}>Due date</label><select className={sel} value={dueF} onChange={(e) => { setDueF(e.target.value); setPage(1); }} aria-label="Due filter"><option value="all">Any date</option><option value="overdue">Overdue</option><option value="today">Today</option><option value="week">Next 7 days</option><option value="range">Between dates…</option></select></div>
          <div><label className={lbl}>Assignee</label><select className={sel} value={sp} onChange={(e) => { setSp(e.target.value); setPage(1); }} aria-label="Assignee filter"><option value="">All</option>{salespeople.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div><label className={lbl}>Type</label><select className={sel} value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} aria-label="Type filter"><option value="">All</option>{Object.entries(KIND_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {dueF === "range" && <><div><label className={lbl}>From</label><input type="date" className={sel} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="Due from" /></div><div><label className={lbl}>To</label><input type="date" className={sel} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="Due to" /></div></>}
          <div className="col-span-2 md:col-span-2 xl:col-span-2"><label className={lbl}>Search</label>
            <div className="flex gap-1.5"><input className={sel} placeholder="Action, customer, lead no.…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search actions" /><button type="button" onClick={reset} className="px-2.5 rounded-lg text-white" style={{ background: "#2f3f87" }} aria-label="Reset filters" title="Reset filters" data-testid="reset-filters"><RefreshCw size={14} /></button></div></div>
        </div>
        {msg && <p className="text-xs text-emerald-700 mb-2" data-testid="tracker-msg">{msg}</p>}
        {bulk && (() => {
          const ids = actions.filter(isOpen).filter((a) => (bulk.from === "none" ? !a.assigned_to : a.assigned_to === bulk.from)).map((a) => a.id);
          const go = async () => {
            if (!bulk.from) return setMsg("Choose whose open actions to move."); if (bulk.to === bulk.from) return setMsg("Choose a different salesperson to move them to.");
            const { error } = await supabase.from("lead_actions").update({ assigned_to: bulk.to || null }).in("id", ids);
            if (error) return setMsg(error.message);
            setMsg(`${ids.length} open action${ids.length === 1 ? "" : "s"} moved to ${empName(bulk.to) || "nobody"}.`); setBulk(null); load();
          };
          return (
            <div className="mb-3 border border-indigo-200 bg-indigo-50/40 rounded-xl p-3 flex flex-wrap gap-2 items-end" data-testid="bulk-form">
              <div><label className={lbl}>Move all open actions of</label><select className={sel} value={bulk.from} onChange={(e) => setBulk({ ...bulk, from: e.target.value })} aria-label="From salesperson"><option value="">Choose…</option><option value="none">Not assigned</option>{salespeople.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
              <div><label className={lbl}>to</label><select className={sel} value={bulk.to} onChange={(e) => setBulk({ ...bulk, to: e.target.value })} aria-label="To salesperson"><option value="">Nobody</option>{salespeople.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
              <Btn onClick={go} disabled={!ids.length} data-testid="bulk-go">Move {ids.length} action{ids.length === 1 ? "" : "s"}</Btn>
              <Btn variant="ghost" onClick={() => setBulk(null)}>Cancel</Btn>
            </div>
          );
        })()}
        {finding && <div className="mb-4 border border-indigo-200 bg-indigo-50/40 rounded-xl p-3"><Suggestions leads={activeLeads} acts={acts} actions={actions} profile={profile} scopeLabel="the notes of all open leads" onDone={(n) => { setMsg(`${n} action${n === 1 ? "" : "s"} added from the notes.`); setFinding(false); load(); }} /></div>}
        {adding && <AddForm leads={activeLeads} salespeople={salespeople} profile={profile} onSaved={load} onCancel={() => setAdding(false)} />}

        {/* laptop / desktop: table */}
        <div className="hidden md:block overflow-x-auto" data-testid="action-table-wrap">
          <table className="w-full text-sm" data-testid="action-table">
            <thead><tr className="text-left text-xs">
              {["#", "Lead no.", "Customer", "Description", "Created by", "Assigned to", "Status", "Due date", "Date completed", ""].map((h) => <th key={h || "x"} className="px-2 py-2 font-semibold whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {slice.map((a, i) => {
                const l = leadOf[a.lead_id] || {}; const open = openId === a.id;
                return [
                  <tr key={a.id} className="border-b border-stone-100 hover:bg-stone-50 align-top" data-testid="action-row-line">
                    <td className="px-2 py-2.5 text-stone-500">{(pg - 1) * per + i + 1}</td>
                    <td className="px-2 py-2.5 font-mono text-xs whitespace-nowrap font-semibold" style={{ color: "#2f3f87" }} data-testid="action-lead-no">{l.lead_number || "—"}</td>
                    <td className="px-2 py-2.5 font-medium min-w-[9rem]" data-testid="action-customer">{l.company_name || "—"}<div className="text-[10px] font-normal text-stone-400">{l.status}</div></td>
                    <td className={`px-2 py-2.5 min-w-[14rem] max-w-md ${a.status === "Done" ? "text-stone-500" : ""}`} data-testid="action-desc">{a.action}{a.status === "In Progress" && a.progress ? <span className="text-[11px] text-sky-700"> · {a.progress}%</span> : null}</td>
                    <td className="px-2 py-2.5 text-stone-600 whitespace-nowrap">{a.created_by_name || "—"}</td>
                    <td className="px-2 py-2.5 text-stone-600 whitespace-nowrap">{empName(a.assigned_to) || "—"}</td>
                    <td className="px-2 py-2.5">{chip(a)}</td>
                    <td className="px-2 py-2.5">{dueCell(a)}</td>
                    <td className="px-2 py-2.5 text-stone-600 whitespace-nowrap">{a.done_at ? dmyT(a.done_at) : ""}</td>
                    <td className="px-2 py-2.5"><button type="button" onClick={() => setOpenId(open ? null : a.id)} className="border border-stone-300 rounded px-2 py-0.5 text-stone-600 hover:bg-stone-100" aria-label="Details" aria-expanded={open} data-testid="action-more">{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button></td>
                  </tr>,
                  open && <tr key={a.id + "d"} className="bg-stone-50/70" data-testid="action-detail"><td colSpan={10} className="px-4 pb-2">{detail(a)}</td></tr>,
                ];
              })}
              {!slice.length && <tr><td colSpan={10} className="px-2 py-8 text-center text-stone-400">Nothing matches these filters.</td></tr>}
            </tbody>
          </table>
        </div>

        {/* phone: one card per action */}
        <div className="md:hidden space-y-2" data-testid="action-cards">
          {slice.map((a) => {
            const l = leadOf[a.lead_id] || {}; const open = openId === a.id;
            return (
              <div key={a.id} className="border border-stone-200 rounded-xl p-3" data-testid="action-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="text-[11px] font-mono font-semibold" style={{ color: "#2f3f87" }}>{l.lead_number || "—"}</div><div className="font-semibold text-sm truncate">{l.company_name || "—"}</div></div>
                  {chip(a)}
                </div>
                <div className={`text-sm mt-1 ${a.status === "Done" ? "text-stone-500" : ""}`}>{a.action}</div>
                <div className="flex items-center justify-between gap-2 mt-2 text-[11px] text-stone-500">
                  <span>{empName(a.assigned_to) || "No owner"}{a.created_by_name ? ` · by ${a.created_by_name}` : ""}</span>
                  <span className="flex items-center gap-1.5">Due {dueCell(a)}{a.done_at ? ` · done ${dmyT(a.done_at)}` : ""}</span>
                </div>
                <button type="button" onClick={() => setOpenId(open ? null : a.id)} className="mt-1.5 text-xs text-indigo-700 inline-flex items-center gap-1" data-testid="action-more">{open ? "Hide" : "Update / details"} {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>
                {open && <div className="mt-1" data-testid="action-detail">{detail(a)}</div>}
              </div>
            );
          })}
          {!slice.length && <p className="text-sm text-stone-400 text-center py-6">Nothing matches these filters.</p>}
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap mt-3 text-xs text-stone-500">
          <select className="border border-stone-300 rounded-lg px-2 py-1 bg-white" value={per} onChange={(e) => { setPer(Number(e.target.value)); setPage(1); }} aria-label="Items per page">{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} items per page</option>)}</select>
          <span data-testid="action-count">Showing {shown.length ? (pg - 1) * per + 1 : 0}–{Math.min(pg * per, shown.length)} of {shown.length}</span>
          <div className="flex gap-1">
            <button type="button" disabled={pg <= 1} onClick={() => setPage(1)} className="px-2 py-1 rounded border border-stone-200 disabled:opacity-40">First</button>
            <button type="button" disabled={pg <= 1} onClick={() => setPage(pg - 1)} className="px-2 py-1 rounded border border-stone-200 disabled:opacity-40" aria-label="Previous page">‹</button>
            <span className="px-2.5 py-1 rounded text-white" style={{ background: "#2f3f87" }}>{pg}</span>
            <button type="button" disabled={pg >= pages} onClick={() => setPage(pg + 1)} className="px-2 py-1 rounded border border-stone-200 disabled:opacity-40" aria-label="Next page">›</button>
            <button type="button" disabled={pg >= pages} onClick={() => setPage(pages)} className="px-2 py-1 rounded border border-stone-200 disabled:opacity-40">Last</button>
          </div>
        </div>
      </Card>

      {printing && (
        <PrintSheet>
          <div className="no-print sticky top-0 left-0 z-20 flex justify-between items-center gap-2 bg-stone-100 border-b border-stone-200 p-2">
            <span className="text-xs text-stone-500 px-2">{shown.length} action{shown.length === 1 ? "" : "s"} — the list as filtered on screen</span>
            <span className="flex gap-2"><Btn variant="ghost" onClick={() => setPrinting(false)}><X size={14} /> Close preview</Btn><Btn onClick={() => window.print()} data-testid="print-now"><Printer size={14} /> Print</Btn></span>
          </div>
          <div className="print-page max-w-4xl mx-auto"><div data-testid="action-print">
            <PrintFrame header={<PrintHeader name={biz.business_name || "T&P Textiles"} address={biz.address} phone={biz.phone} gstin={biz.gstin} />}>
              <h2 className="text-center text-lg font-bold uppercase tracking-wide mb-1">Action list</h2>
              <p className="text-center text-xs text-stone-600 mb-3">Printed {dmy(today)} · {[statuses.length ? statuses.map((x) => STATUS_LBL[x]).join(", ") : "All statuses", dueF === "all" ? null : dueF === "range" ? `Due ${from ? dmy(from) : "…"} to ${to ? dmy(to) : "…"}` : `Due: ${{ overdue: "overdue", today: "today", week: "next 7 days" }[dueF]}`, sp ? `Assignee: ${empName(sp) || "—"}` : null, kind ? KIND_NAME[kind] : null, t ? `Search: ${q}` : null].filter(Boolean).join(" · ")}</p>
              <table className="w-full text-[11px] border border-stone-800 border-collapse">
                <thead><tr>{["#", "Lead no.", "Customer", "Action", "Assigned to", "Status", "Due", "Done / reason", "Updates (latest first)"].map((h) => <th key={h} className="border border-stone-800 px-1.5 py-1 bg-stone-50 text-left">{h}</th>)}</tr></thead>
                <tbody>
                  {shown.map((a, i) => { const l = leadOf[a.lead_id] || {}; return (
                    <tr key={a.id}><td className="border border-stone-800 px-1.5 py-1 align-top">{i + 1}</td><td className="border border-stone-800 px-1.5 py-1 align-top whitespace-nowrap">{l.lead_number || "—"}</td><td className="border border-stone-800 px-1.5 py-1 align-top">{l.company_name || "—"}</td>
                      <td className="border border-stone-800 px-1.5 py-1 align-top">{a.action}</td><td className="border border-stone-800 px-1.5 py-1 align-top">{empName(a.assigned_to) || "—"}</td><td className="border border-stone-800 px-1.5 py-1 align-top whitespace-nowrap">{STATUS_LBL[a.status]}</td>
                      <td className="border border-stone-800 px-1.5 py-1 align-top whitespace-nowrap">{dmy(a.due_date)}</td><td className="border border-stone-800 px-1.5 py-1 align-top">{a.status === "Done" ? dmyT(a.done_at) : a.status === "Cancelled" ? (a.outcome || "Can't do") : ""}</td>
                      <td className="border border-stone-800 px-1.5 py-1 align-top min-w-[14rem]" data-testid="print-updates">{(ups[a.id] || []).slice(0, 6).map((x) => <div key={x.id || x.created_at}><b>{dmy(String(x.created_at || "").slice(0, 10))}</b> · {x.progress != null ? `${x.progress}% · ` : ""}{x.note}{x.created_by_name ? ` — ${x.created_by_name}` : ""}</div>)}{(ups[a.id] || []).length > 6 && <div className="text-stone-500">+ {(ups[a.id] || []).length - 6} earlier</div>}{!(ups[a.id] || []).length && "—"}</td></tr>
                  ); })}
                  {!shown.length && <tr><td colSpan={9} className="border border-stone-800 px-2 py-3 text-center">No actions match these filters.</td></tr>}
                </tbody>
              </table>
            </PrintFrame>
          </div></div>
        </PrintSheet>
      )}
      <ActionCharts actions={scoped} leadOf={leadOf} empName={empName} today={today} filterText={filterText} onReset={reset}
        onStatus={(st) => { setStatuses(st); setDueF("all"); setPage(1); }} onOverdue={() => { setStatuses(["Open", "In Progress"]); setDueF("overdue"); setPage(1); }}
        onToday={() => { setStatuses(["Open", "In Progress"]); setDueF("today"); setPage(1); }} onAssignee={(id) => { setSp(id === "none" ? "" : id); setPage(1); }} onKind={(k) => { setKind(k); setPage(1); }} />
    </div>
  );
}
