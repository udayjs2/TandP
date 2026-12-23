import { useEffect, useMemo, useRef, useState } from "react";
import { Search, CornerDownLeft, Sparkles, Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { supabase } from "../supabaseClient";
import { fetchAll } from "../lib/fetchAll";
import { matchQ } from "./ui";
import { todayStr } from "../lib/helpers";
import { addDays } from "../lib/smartDesk";
import { speechSupported, canSpeak, listen, speak, matchBest } from "../lib/voice";

const CLOSED = ["Completed", "Shipped", "Rejected by Customer"];
const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");

// questions answered from the factory's own data (no outside service)
const QUESTIONS = [
  { id: "absent", phrases: ["who is absent", "absent today", "absentees", "who is not present"], label: "Who is absent today?", words: "absent attendance missing not present today", run: async (today) => {
    const [{ data: emps }, { data: att }] = await Promise.all([supabase.from("employees").select("id, name").neq("status", "Inactive"), supabase.from("attendance").select("employee_id, status").eq("date", today)]);
    const st = Object.fromEntries((att || []).map((a) => [a.employee_id, a.status]));
    const rows = (emps || []).filter((e) => !["Present", "Half Day"].includes(st[e.id])).map((e) => ({ a: e.name, b: st[e.id] || "Not marked yet" })).sort((x, y) => x.a.localeCompare(y.a));
    return { head: `${rows.length} not present or not marked today`, rows };
  } },
  { id: "due", phrases: ["orders due this week", "due this week", "orders due"], label: "Orders due this week", words: "orders due this week deadline delivery", run: async (today) => {
    const { data } = await supabase.from("orders").select("order_number, customer_name, due_date, status").not("status", "in", `(${CLOSED.map((s) => `"${s}"`).join(",")})`).gte("due_date", today).lte("due_date", addDays(today, 7)).order("due_date");
    return { head: `${(data || []).length} orders due in the next 7 days`, rows: (data || []).map((o) => ({ a: `${o.order_number} · ${o.customer_name}`, b: `${dmy(o.due_date)} · ${o.status}` })) };
  } },
  { id: "late", phrases: ["late orders", "overdue orders", "delayed orders"], label: "Late orders", words: "late overdue delayed orders past due", run: async (today) => {
    const { data } = await supabase.from("orders").select("order_number, customer_name, due_date, status").not("status", "in", `(${CLOSED.map((s) => `"${s}"`).join(",")})`).lt("due_date", today).order("due_date");
    return { head: `${(data || []).length} open orders are past their due date`, rows: (data || []).map((o) => ({ a: `${o.order_number} · ${o.customer_name}`, b: `due ${dmy(o.due_date)} · ${o.status}` })) };
  } },
  { id: "output", phrases: ["output today", "production today", "how many pieces today"], label: "Output today", words: "output production today pieces made", run: async (today) => {
    const rows = await fetchAll(() => supabase.from("order_progress").select("order_id, quantity").eq("date", today).order("id"));
    const by = {}; rows.forEach((r) => { by[r.order_id] = (by[r.order_id] || 0) + (Number(r.quantity) || 0); });
    const ids = Object.keys(by); const { data: ords } = ids.length ? await supabase.from("orders").select("id, order_number, customer_name").in("id", ids) : { data: [] };
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    return { head: `${total} pieces entered so far today`, rows: (ords || []).map((o) => ({ a: `${o.order_number} · ${o.customer_name}`, b: `${by[o.id]} pcs` })).sort((x, y) => parseInt(y.b) - parseInt(x.b)) };
  } },
];

// shortcuts to screens inside a module: [label, ways to say it, module, sub-screen]
const SHORTCUTS = [
  ["Pending approvals", ["pending approvals", "approvals waiting", "approvals", "approve"], "approvals", "approvals"],
  ["Delete requests", ["delete requests", "deletion requests"], "approvals", "deletes"],
  ["Operational log", ["operational log", "activity log"], "approvals", "oplog"],
  ["Attendance", ["attendance", "mark attendance"], "hr", "attendance"],
  ["Leave requests", ["leave requests", "leave"], "hr", "leave-requests"],
  ["Payroll", ["payroll", "salary", "salaries"], "hr", "payroll"],
  ["Employees", ["employees", "staff list"], "hr", "employees"],
  ["Orders", ["orders", "order list"], "production", "orders"],
  ["Cutting", ["cutting"], "production", "cutting"],
  ["Order assignment", ["assign work", "order assignment", "work assignment"], "production", "assignment"],
  ["Hourly output", ["hourly output", "enter output", "output"], "production", "output"],
  ["Quality", ["quality", "quality check"], "production", "quality"],
  ["Production planner", ["planner", "production planner"], "production", "planner"],
  ["Measurements", ["measurements"], "production", "measurements"],
  ["Inventory", ["inventory", "stock", "fabric stock"], "inventory", "inventory"],
  ["Purchase requests", ["purchase requests", "purchase request", "purchase"], "inventory", "purchase"],
  ["Finished goods", ["finished goods"], "inventory", "finished-goods"],
];

export default function CommandBar({ tabs, setTab, go, profile, onClose, startVoice }) {
  const [q, setQ] = useState(""); const [sel, setSel] = useState(0); const [res, setRes] = useState(null); const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const [listening, setListening] = useState(false); const [heard, setHeard] = useState(""); const [vmsg, setVmsg] = useState("");
  const [talk, setTalk] = useState(() => { try { return localStorage.getItem("tp_voice_talk") !== "0"; } catch { return true; } });
  const stopRef = useRef(() => {});
  const say = (t) => { if (talk) speak(t); };
  useEffect(() => { ref.current?.focus(); }, []);
  const canAsk = ["admin", "gm", "pm", "hr", "tl"].includes(profile?.role);
  const items = useMemo(() => [
    ...(canAsk ? QUESTIONS.map((x) => ({ kind: "q", ...x })) : []),
    ...tabs.map((t) => ({ kind: "tab", id: t.id, label: `Open ${t.label}`, words: t.label, icon: t.icon })),
  ].filter((i) => matchQ(q, i.label, i.words || "")), [q, tabs, canAsk]);
  useEffect(() => setSel(0), [q]);
  const open = (tab, sub = "") => { (go || ((t) => setTab(t)))(tab, sub); onClose(); };
  const candidates = useMemo(() => [
    ...(canAsk ? QUESTIONS.map((x) => ({ kind: "q", ...x })) : []),
    ...SHORTCUTS.filter(([, , m]) => tabs.some((t) => t.id === m)).map(([label, phrases, m, sub]) => ({ kind: "go", id: `${m}/${sub}`, label, phrases, m, sub })),
    ...tabs.map((t) => ({ kind: "tab", id: t.id, label: t.label, phrases: [t.label, t.label.replace(/ &.*$/, "")] })),
  ], [tabs, canAsk]);
  const handle = async (text) => {
    setHeard(text); setVmsg("");
    const best = matchBest(text, candidates);
    if (!best) { setQ(text); setVmsg(`I heard "${text}" but did not find a matching screen. Try "open pending approvals", "attendance" or "who is absent today".`); say("Sorry, I did not find that."); return; }
    if (best.kind === "tab") { say(`Opening ${best.label}`); open(best.id); return; }
    if (best.kind === "go") { say(`Opening ${best.label}`); open(best.m, best.sub); return; }
    setBusy(true); setRes(null);
    try { const r = { title: best.label, ...(await best.run(todayStr())) }; setRes(r); say(r.head); } catch (e) { setRes({ title: best.label, head: "Could not load this.", rows: [], err: e.message }); }
    setBusy(false);
  };
  const toggleMic = () => {
    if (listening) { stopRef.current(); return; }
    setVmsg(""); setHeard(""); setRes(null); setListening(true);
    stopRef.current = listen({
      onText: (t, fin) => { setHeard(t); if (fin) { stopRef.current(); handle(t); } },
      onEnd: () => setListening(false),
      onError: (m) => { setVmsg(m); setListening(false); },
    });
  };
  useEffect(() => { if (startVoice && speechSupported()) toggleMic(); return () => stopRef.current(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleTalk = () => { const n = !talk; setTalk(n); try { localStorage.setItem("tp_voice_talk", n ? "1" : "0"); } catch { /* ignore */ } if (!n && canSpeak()) window.speechSynthesis.cancel(); };
  const pick = async (it) => {
    if (!it) return;
    if (it.kind === "tab") { open(it.id); return; }
    setBusy(true); setRes(null);
    try { setRes({ title: it.label, ...(await it.run(todayStr())) }); } catch (e) { setRes({ title: it.label, head: "Could not load this.", rows: [], err: e.message }); }
    setBusy(false);
  };
  const onKey = (e) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") pick(items[sel]);
  };
  return (
    <div className="fixed inset-0 z-[60] bg-stone-900/40 flex items-start justify-center pt-[10vh] px-4" onClick={onClose}>
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Search or ask">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-stone-200">
          <Search size={16} className="text-[#2f3f87]" />
          <input ref={ref} value={q} onChange={(e) => { setQ(e.target.value); setRes(null); }} onKeyDown={onKey} placeholder="Search a module, or ask: who is absent today" className="flex-1 outline-none text-sm" />
          {canSpeak() && <button type="button" onClick={toggleTalk} aria-label={talk ? "Turn spoken answers off" : "Turn spoken answers on"} title={talk ? "Spoken answers on" : "Spoken answers off"} className="p-1.5 text-stone-500 hover:text-stone-800">{talk ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>}
          {speechSupported() && <button type="button" onClick={toggleMic} aria-label={listening ? "Stop listening" : "Speak"} title={listening ? "Listening… tap to stop" : "Tap and speak, e.g. open pending approvals"} className={`p-1.5 rounded-full ${listening ? "bg-rose-600 text-white animate-pulse" : "text-[#2f3f87] hover:bg-indigo-50"}`}>{listening ? <MicOff size={16} /> : <Mic size={16} />}</button>}
          <kbd className="text-[11px] border border-stone-300 rounded px-1.5 text-stone-500">Esc</kbd>
        </div>
        {(listening || heard || vmsg) && (
          <div className="px-4 py-2 bg-indigo-50 text-sm border-b border-indigo-100" aria-live="polite" data-testid="voice-status">
            {listening && !heard && <span className="text-indigo-900">Listening… say "open pending approvals"</span>}
            {heard && <span className="text-indigo-900">{listening ? "Hearing" : "Heard"}: <b>"{heard}"</b></span>}
            {vmsg && <span className="block text-rose-700 text-xs mt-0.5">{vmsg}</span>}
          </div>
        )}
        <div className="max-h-[55vh] overflow-y-auto">
          {busy && <p className="px-4 py-3 text-sm text-stone-500">Looking…</p>}
          {res && (
            <div className="px-4 py-3 border-b border-stone-100">
              <p className="text-sm font-medium flex items-center gap-1.5"><Sparkles size={14} className="text-[#2f3f87]" /> {res.head}</p>
              {res.err && <p className="text-xs text-rose-700">{res.err}</p>}
              <div className="mt-1.5 max-h-56 overflow-y-auto">{res.rows.map((r, i) => <div key={i} className="flex justify-between gap-3 text-sm py-1 border-t border-stone-100 first:border-0"><span className="truncate">{r.a}</span><span className="text-stone-500 text-xs whitespace-nowrap">{r.b}</span></div>)}</div>
            </div>
          )}
          {items.map((it, i) => { const Icon = it.icon; return (
            <button key={`${it.kind}-${it.id}`} onClick={() => pick(it)} onMouseEnter={() => setSel(i)} className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-left ${i === sel ? "bg-indigo-50" : ""}`}>
              {it.kind === "q" ? <Sparkles size={15} className="text-[#2f3f87]" /> : Icon ? <Icon size={15} className="text-stone-500" /> : null}
              <span className="flex-1">{it.label}</span>{i === sel && <CornerDownLeft size={13} className="text-stone-400" />}
            </button>); })}
          {!items.length && <p className="px-4 py-4 text-sm text-stone-500">Nothing matches "{q}".</p>}
        </div>
      </div>
    </div>
  );
}
