import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, ArrowLeft, Package, CalendarDays, TrendingUp, ShieldCheck } from "lucide-react";
import { supabase } from "../supabaseClient";
import { monthKey, todayStr, HOUR_SLOTS } from "../lib/helpers";
import { NON_LINE_ROLES, NON_STITCHING_ROLES, STAGE_ALLOCATORS } from "../lib/orgRoles";
import StageCrewModal from "./StageCrew";
import { fetchOutputs } from "../lib/assignments";
import { fetchAll } from "../lib/fetchAll";
import StarOfMonth from "./StarOfMonth";
import FloorCheer, { pickCheer, unlockAudio } from "./FloorCheer";

const SHIFT_START = 9, SHIFT_HOURS = 9; // 9 AM – 6 PM IST
const COLORS = ["#6366f1", "#0ea5e9", "#f59e0b", "#10b981", "#ec4899", "#8b5cf6", "#ef4444", "#14b8a6"];
const initials = (n = "") => n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const istParts = () => { const p = new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour12: false, hour: "2-digit", minute: "2-digit" }).split(":"); return { h: Number(p[0]), m: Number(p[1]) }; };
const hhmm = (iso) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

const hourShort = (k) => k.split("-")[0].replace(/^0/, "");
// Cutting / Ironing / Packaging / Printing / Kaja & Button card
function TeamCard({ title, sub, lead, members, running, big, unit, extra, hourly, onAssign, emptyText = "No one marked present", testid, i }) {
  const max = hourly ? Math.max(1, ...hourly.map((x) => x.v)) : 1;
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-4 text-center overflow-hidden" data-testid={testid}>
      <div className="text-lg font-bold text-[#14204a]">{title}</div>
      <div className="text-xs font-semibold text-slate-500 -mt-0.5">{sub}</div>
      {lead && <div className="text-sm font-bold text-green-600" data-testid="lead-name">{lead}</div>}
      <div className="mt-2"><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${running ? "bg-green-600" : "bg-red-600"}`}><span className="w-1.5 h-1.5 rounded-full bg-white" />{running ? "RUNNING" : "STOPPED"}</span></div>
      <div className="mt-3 text-3xl sm:text-3xl sm:text-4xl font-extrabold text-[#14204a]">{big}<span className="text-sm font-normal text-slate-500"> {unit}</span></div>
      {extra && <div className="text-xs text-slate-500 mt-1">{extra}</div>}
      {hourly && (
        <div className="mt-2 flex items-end gap-1 h-14" data-testid="hourly">
          {hourly.map((x) => (
            <div key={x.key} className="flex-1 flex flex-col items-center justify-end h-full">
              <span className="text-[9px] text-slate-500 leading-none mb-0.5">{x.v || ""}</span>
              <div className="w-full rounded-t bg-[#2e3f8a]" style={{ height: `${x.v ? Math.max(8, (x.v / max) * 70) : 2}%`, opacity: x.v ? 1 : 0.2 }} />
              <span className="text-[9px] text-slate-400 leading-none mt-0.5">{hourShort(x.key)}</span>
            </div>
          ))}
        </div>
      )}
      <ul className="mt-3 space-y-1.5 text-left">
        {members.slice(0, 8).map((m, k) => (
          <li key={m.id} className={`flex items-center gap-2 text-xs ${m.away ? "text-slate-400" : "text-slate-700"}`} title={m.away ? "Not marked present today" : undefined}>
            <span className="w-6 h-6 rounded-full text-white text-[9px] font-bold flex items-center justify-center shrink-0" style={{ background: COLORS[(i + k) % COLORS.length] }}>{initials(m.name)}</span>
            <span className="truncate">{m.name.split(" ")[0]}</span>
          </li>
        ))}
        {members.length > 8 && <li className="text-[11px] text-slate-400 pl-8">+{members.length - 8} more</li>}
        {members.length === 0 && <li className="text-[11px] text-slate-400 text-center">{emptyText}</li>}
      </ul>
      {onAssign && <button onClick={onAssign} className="mt-3 text-xs text-[#2e3f8a] font-medium border border-[#2e3f8a]/30 rounded-lg px-3 py-1 hover:bg-slate-50">{members.length ? "Change person" : "Allocate person"}</button>}
    </div>
  );
}

// Live floor monitor: one card per production line (a team under its team lead), recent events, and the day's headline numbers.
export default function FloorDisplay({ onBack, profile }) {
  const [d, setD] = useState(null);
  const [businessName, setBusinessName] = useState("T&P Textiles");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState(new Date());
  const [crewStage, setCrewStage] = useState(null);
  const [cheer, setCheer] = useState(null);
  const [soundOn, setSoundOn] = useState(false);
  const dRef = useRef(null);
  const [star, setStar] = useState(null);
  const starKey = useRef("");

  const load = async () => {
    const today = todayStr(), yday = addDays(today, -1), mk = monthKey();
    const [emps, att, ops, orders, prog, insp, dels, settings, top, cut, stg, crewRows, asg, asgOut] = await Promise.all([
      supabase.from("employees").select("id, name, role, status, reporting_manager_id"),
      supabase.from("attendance").select("employee_id, status").eq("date", today),
      supabase.from("operation_output").select("employee_id, quantity, operation, order_id, created_at").eq("work_date", today).order("created_at", { ascending: false }),
      supabase.from("orders").select("id, status, daily_target, order_number"),
      supabase.from("order_progress").select("quantity, date, created_at, order_id").gte("date", `${mk}-01`).lte("date", today),
      supabase.from("quality_inspections").select("decision, order_id, created_at, inspected_by_name").gte("created_at", `${mk}-01`),
      supabase.from("order_deliveries").select("order_id, quantity, created_at").eq("date", today),
      supabase.from("settings").select("business_name").eq("id", 1).maybeSingle(),
      supabase.rpc("best_performer_today"),
      supabase.from("cutting_entries").select("sizes, status, submitted_by, order_id, created_at").eq("cut_date", today),
      supabase.from("stage_output").select("stage, quantity, hour_slot, created_at").eq("date", today),
      supabase.from("stage_crew").select("stage, employee_id").eq("work_date", today),
      // same source as Dashboard → "Team Leaders — today's work": the PM's accepted assignments, with pieces credited by the database
      supabase.from("order_assignments").select("id, order_id, tl_employee_id, target_qty").eq("work_date", today).eq("pm_status", "Accepted"),
      fetchOutputs(supabase, today),
    ]);
    // Star of the Month: the Team Lead whose team produced the most last month (assignments credited by the database), shown for the whole current month
    const [cy, cm] = mk.split("-").map(Number);
    const pm = cm === 1 ? 12 : cm - 1, py = cm === 1 ? cy - 1 : cy;
    const pFrom = `${py}-${String(pm).padStart(2, "0")}-01`;
    const pTo = `${py}-${String(pm).padStart(2, "0")}-${String(new Date(py, pm, 0).getDate()).padStart(2, "0")}`;
    const empsForStar = (emps.data || []).filter((e) => (e.status || "Active") === "Active");
    if (starKey.current !== mk && empsForStar.length) {
      try {
        const [asgs, outs] = await Promise.all([
          fetchAll(() => supabase.from("order_assignments").select("id, tl_employee_id").eq("pm_status", "Accepted").gte("work_date", pFrom).lte("work_date", pTo).order("id")),
          fetchOutputs(supabase, pFrom, pTo),
        ]);
        const per = {};
        asgs.forEach((a) => { if (a.tl_employee_id) per[a.tl_employee_id] = (per[a.tl_employee_id] || 0) + (outs[a.id] || 0); });
        const best = Object.entries(per).filter(([id]) => empsForStar.some((e) => e.id === id)).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
        starKey.current = mk;
        if (best && best[1] > 0) {
          const lead = empsForStar.find((e) => e.id === best[0]);
          const members = empsForStar.filter((e) => e.reporting_manager_id === lead.id).map((e) => e.name).sort((a, b) => a.localeCompare(b));
          setStar({ lead: lead.name, members, pieces: best[1], monthLabel: new Date(py, pm - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) });
        } else setStar(null);
      } catch { /* keep the previous value; try again on the next refresh */ }
    }
    const employees = (emps.data || []).filter((e) => (e.status || "Active") === "Active");
    const byId = Object.fromEntries(employees.map((e) => [e.id, e]));
    const present = new Set((att.data || []).filter((a) => a.status === "Present" || a.status === "Half Day").map((a) => a.employee_id));
    const opRows = ops.data || [];
    const loggedToday = new Set(opRows.map((o) => o.employee_id));
    const stitcher = (e) => !NON_STITCHING_ROLES.includes(e.role) && !NON_LINE_ROLES.includes(e.role); // GM, PM, cutting, ironing, packaging etc. are not on a stitching line
    const workers = employees.filter((e) => e.reporting_manager_id && stitcher(e) && (present.has(e.id) || loggedToday.has(e.id)));
    const groups = {};
    workers.forEach((e) => { (groups[e.reporting_manager_id] = groups[e.reporting_manager_id] || []).push(e); });
    const { h, m } = istParts();
    const hours = Math.min(SHIFT_HOURS, Math.max(1, h + m / 60 - SHIFT_START));
    const activeOrders = (orders.data || []).filter((o) => !["Completed", "Shipped", "Rejected by Customer"].includes(o.status));
    const dailyTarget = activeOrders.reduce((s, o) => s + Number(o.daily_target || 0), 0);
    employees.filter((e) => e.role === "Team Lead").forEach((t) => { if (!groups[t.id]) groups[t.id] = []; }); // every Team Lead gets a line
    const lineList = Object.entries(groups).filter(([mid]) => byId[mid] && !NON_LINE_ROLES.includes(byId[mid].role)).map(([mid, members]) => {
      const ids = new Set(members.map((x) => x.id));
      const mine = opRows.filter((o) => ids.has(o.employee_id));
      const opPieces = mine.reduce((s, o) => s + Number(o.quantity || 0), 0);
      const myAsg = (asg.data || []).filter((x) => x.tl_employee_id === mid);
      const asgPieces = myAsg.reduce((t, x) => t + (asgOut[x.id] || 0), 0);
      const asgTarget = myAsg.reduce((t, x) => t + Number(x.target_qty || 0), 0);
      const pieces = asgPieces > 0 ? asgPieces : opPieces; // what the order progress credits to this Team Lead (matches the Dashboard)
      const myOrders = new Set(myAsg.map((x) => x.order_id));
      const lastProg = (prog.data || []).filter((p) => p.date === todayStr() && myOrders.has(p.order_id)).map((p) => p.created_at).filter(Boolean).sort().pop();
      const last = [mine[0]?.created_at, lastProg].filter(Boolean).sort().pop();
      const running = !!last && Date.now() - new Date(last).getTime() < 2 * 3600 * 1000;
      return { id: mid, lead: byId[mid].name, members, asgTarget, pieces, perHr: pieces / hours, running, last };
    }).sort((a, b) => a.lead.localeCompare(b.lead)).slice(0, 20);
    // Pieces entered per order/hour (Orders → hourly production) are not tied to an operator. Whatever isn't attributed
    // to a person via Production → Output is shared across the running lines by head-count, and marked "shared".
    const prodRows = prog.data || [];
    const todayRows = prodRows.filter((p) => p.date === today);
    const todayTotal = todayRows.reduce((s, p) => s + Number(p.quantity || 0), 0);
    const lineIds = new Set(lineList.map((l) => l.id));
    const noLine = (asg.data || []).filter((x) => !lineIds.has(x.tl_employee_id)).reduce((t, x) => t + (asgOut[x.id] || 0), 0); // assignments with no Team Lead
    const anyAsg = (asg.data || []).length > 0;
    const attributed = lineList.reduce((s, l) => s + l.pieces, 0);
    const spare = anyAsg ? noLine : Math.max(0, todayTotal - attributed); // no plan today → old behaviour: share unattributed pieces
    const heads = lineList.reduce((s, l) => s + l.members.length, 0);
    const lastOrderLog = todayRows.map((p) => p.created_at).filter(Boolean).sort().pop();
    const orderRunning = !!lastOrderLog && Date.now() - new Date(lastOrderLog).getTime() < 2 * 3600 * 1000;
    if (spare > 0 && heads > 0) lineList.forEach((l) => { l.shared = Math.round(spare * l.members.length / heads); l.pieces += l.shared; l.perHr = l.pieces / hours; l.running = l.running || orderRunning; });
    lineList.forEach((l) => { l.target = l.asgTarget > 0 ? l.asgTarget / SHIFT_HOURS : dailyTarget > 0 && lineList.length ? dailyTarget / lineList.length / SHIFT_HOURS : 0; }); // the PM's target for that Team Lead's orders, else the shared daily target
    const prod = prog.data || [];
    const sumQ = (f) => prod.filter(f).reduce((s, p) => s + Number(p.quantity || 0), 0);
    const inspMonth = insp.data || [];
    const qc = inspMonth.length ? (inspMonth.filter((i) => i.decision === "Approved").length / inspMonth.length) * 100 : null;
    const ordNo = Object.fromEntries((orders.data || []).map((o) => [o.id, o.order_number]));
    const events = [
      ...opRows.slice(0, 12).map((o) => ({ at: o.created_at, tone: "g", text: `${byId[o.employee_id]?.name || "Operator"} logged ${Number(o.quantity)} pcs · ${o.operation}${ordNo[o.order_id] ? ` · ${ordNo[o.order_id]}` : ""}` })),
      ...inspMonth.filter((i) => (i.created_at || "").slice(0, 10) === today).map((i) => ({ at: i.created_at, tone: i.decision === "Approved" ? "g" : "a", text: `QC ${i.decision.toLowerCase()} · ${ordNo[i.order_id] || "order"}` })),
      ...(dels.data || []).map((x) => ({ at: x.created_at, tone: "g", text: `Dispatched ${Number(x.quantity)} pcs · ${ordNo[x.order_id] || "order"}` })),
    ].sort((a, b) => (b.at || "").localeCompare(a.at || "")).slice(0, 8);
    lineList.forEach((l, i) => { if (l.target > 0 && l.pieces > 0 && l.perHr < l.target * 0.8 && h >= SHIFT_START + 2) events.unshift({ at: new Date().toISOString(), tone: "a", text: `L${i + 1} (${l.lead}) below target` }); });
    const isPresent = (e) => present.has(e.id);
    const peopleOf = (pred) => employees.filter(pred).map((e) => ({ id: e.id, name: e.name, away: !isPresent(e) })).sort((a, b) => Number(a.away) - Number(b.away) || a.name.localeCompare(b.name)); // everyone on the team; those not marked present are dimmed
    const stageRows = stg.data || [];
    const stageCard = (stage, members) => {
      const rows = stageRows.filter((r) => r.stage === stage);
      const hourly = HOUR_SLOTS.map((hs) => ({ key: hs.key, label: hs.key.split("-")[0].replace(/^0/, ""), v: rows.filter((r) => r.hour_slot === hs.key).reduce((a, r) => a + Number(r.quantity || 0), 0) }));
      const total = hourly.reduce((a, x) => a + x.v, 0);
      const last = rows.map((r) => r.created_at).filter(Boolean).sort().pop();
      return { stage, members, total, hourly, perHr: total / hours, running: !!last && Date.now() - new Date(last).getTime() < 2 * 3600 * 1000 };
    };
    const crewFor = (stage) => (crewRows.data || []).filter((r) => r.stage === stage).map((r) => byId[r.employee_id]).filter(Boolean).map((e) => ({ id: e.id, name: e.name }));
    const stages = [
      stageCard("Ironing", peopleOf((e) => /iron/i.test(e.role || "") || (e.department === "Ironing & Packing" && !/pack/i.test(e.role || "") && !NON_LINE_ROLES.filter((r) => r !== "Ironing").includes(e.role)))),
      stageCard("Packaging", peopleOf((e) => /pack/i.test(e.role || ""))),
      stageCard("Printing", crewFor("Printing")),
      stageCard("Kaja & Button", crewFor("Kaja & Button")),
    ];
    const cutBy = {};
    (cut.data || []).filter((c) => c.status !== "Rejected").forEach((c) => {
      const pcs = Object.values(c.sizes || {}).reduce((a, v) => a + Number(v || 0), 0);
      const k = (c.submitted_by || "Cutting team").trim() || "Cutting team";
      cutBy[k] = (cutBy[k] || 0) + pcs;
    });
    const cutTotal = Object.values(cutBy).reduce((a, v) => a + v, 0);
    const cutLast = (cut.data || []).filter((c) => c.status !== "Rejected").map((c) => c.created_at).filter(Boolean).sort().pop();
    const cutting = { members: peopleOf((e) => e.role === "Cutting Master" || e.role === "Cutter"), lead: (employees.find((e) => e.role === "Cutting Master") || {}).name, total: cutTotal, running: !!cutLast && Date.now() - new Date(cutLast).getTime() < 2 * 3600 * 1000 };
    setBusinessName(settings.data?.business_name || "T&P Textiles");
    // best team per department, for the 6 PM appreciation
    const firstName = (arr) => (arr || []).find((m) => !m.away)?.name;
    const topLine = lineList.slice().sort((a, b) => b.pieces - a.pieces)[0];
    const cheerCands = [
      topLine && { dept: "stitching", lead: topLine.lead, count: topLine.pieces },
      { dept: "cutting", lead: cutting.lead || firstName(cutting.members), count: cutting.total },
      ...stages.map((st) => ({ dept: { "Ironing": "ironing", "Packaging": "packaging", "Printing": "printing", "Kaja & Button": "kaja" }[st.stage], lead: firstName(st.members), count: st.total })),
    ].filter(Boolean);
    setD({ cheerCands, lines: lineList, online: present.size, total: employees.length, today: sumQ((p) => p.date === today), yesterday: sumQ((p) => p.date === yday), mtd: sumQ(() => true), qc, events: events.slice(0, 8), cutting, stages, top: top.data || [] });
  };

  useEffect(() => {
    load();
    const ch = supabase.channel("floor-display").on("postgres_changes", { event: "*", schema: "public" }, load).subscribe();
    const clock = setInterval(() => setNow(new Date()), 1000);
    const refresh = setInterval(load, 60000);
    return () => { supabase.removeChannel(ch); clearInterval(clock); clearInterval(refresh); };
    // eslint-disable-next-line
  }, []);
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);
  // 6 PM (IST) onwards: appreciate one team, once a day on this screen (plays as soon as the monitor is open after 6 PM)
  useEffect(() => { dRef.current = d; }, [d]);
  useEffect(() => {
    const check = () => {
      const { h } = istParts();
      const day = todayStr();
      if (h < 18 || !dRef.current) return; // 6 PM onwards (also catches up if the monitor was opened late)
      try { if (localStorage.getItem("tp-cheer-day") === day) return; } catch { /* no storage: may repeat on reload */ }
      const c = pickCheer(dRef.current.cheerCands || [], day);
      try { localStorage.setItem("tp-cheer-day", day); } catch { /* ignore */ }
      if (c) setCheer(c);
    };
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, []);
  // browsers only allow sound after a click/tap: unlock on the first one
  useEffect(() => {
    const on = () => { unlockAudio(); setSoundOn(true); };
    window.addEventListener("pointerdown", on, { once: true });
    window.addEventListener("keydown", on, { once: true });
    return () => { window.removeEventListener("pointerdown", on); window.removeEventListener("keydown", on); };
  }, []);
  const celebrateNow = () => { unlockAudio(); setSoundOn(true); const c = pickCheer(d?.cheerCands || [], todayStr()); if (c) setCheer(c); else alert("No team has output yet today to appreciate."); };
  const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

  if (!d) return <div className="min-h-screen bg-stone-50 flex items-center justify-center text-stone-400">Loading…</div>;
  const { h } = istParts();
  const winners = d.top.length ? d.top.filter((o) => Number(o.pieces) === Number(d.top[0].pieces)) : [];
  const num = (n) => Math.round(n).toLocaleString("en-IN");

  return (
    <div className="min-h-screen bg-[#f6f7f9] text-slate-800 p-3 pt-14 md:p-8 overflow-x-hidden" data-testid="floor-monitor">
      <button onClick={onBack} className="fixed top-3 left-3 z-10 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg p-2 shadow-sm" title="Back to app"><ArrowLeft size={18} /></button>
      <button onClick={toggleFullscreen} className="fixed top-3 right-3 z-10 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg p-2 shadow-sm" title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}>{isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>

      {["admin", "gm", "pm"].includes(profile?.role) && <button onClick={celebrateNow} data-testid="celebrate-now" className="fixed top-3 right-14 z-10 max-w-[40vw] truncate bg-white border border-slate-200 hover:bg-amber-50 text-slate-600 rounded-lg px-2.5 py-1.5 text-xs shadow-sm" title="Preview the 6 PM appreciation now">🎉 Celebrate now</button>}
      {!soundOn && <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-10 bg-amber-100 border border-amber-300 text-amber-900 text-xs rounded-full px-4 py-1.5 shadow" data-testid="sound-hint">🔊 Tap anywhere once to switch on sound for the 6 PM appreciation</div>}
      {cheer && <FloorCheer cheer={cheer} onClose={() => setCheer(null)} />}
      <div className="max-w-[1500px] mx-auto">
        <div className="flex items-end justify-between flex-wrap gap-2 mb-4">
          <div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-[#14204a]">Live Floor Monitor</h1>
            <p className="text-sm text-slate-500 mt-1"><span data-testid="online">{d.online}/{d.total}</span> operators online · {businessName}</p>
            {h >= 18 && (() => { const pc = pickCheer(d.cheerCands || [], todayStr()); return pc ? <button onClick={celebrateNow} data-testid="cheer-chip" className="mt-2 inline-flex items-center gap-1.5 bg-amber-100 border border-amber-300 text-amber-900 rounded-full px-3 py-1 text-xs font-semibold hover:bg-amber-200">🏆 Today's appreciation: {pc.lead} Team ({pc.doing}) — tap to replay</button> : null; })()}
          </div>
          <div className="text-slate-500 font-mono text-xs sm:text-sm">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {now.toLocaleTimeString("en-IN")}</div>
        </div>

        <div className="grid gap-3 md:gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="grid gap-3 md:gap-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-5 content-start [&>*]:min-w-0">
            {d.lines.map((l, i) => {
              const pct = l.target > 0 ? Math.min(100, Math.round((l.perHr / l.target) * 100)) : null;
              const bar = pct === null ? "#cbd5e1" : pct >= 90 ? "#16a34a" : pct >= 70 ? "#f59e0b" : "#ef4444";
              return (
                <div key={l.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-4 text-center overflow-hidden" data-line>
                  <div className="text-lg font-bold text-[#14204a]">L{i + 1}</div>
                  <div className="text-sm font-bold text-green-600 -mt-0.5 truncate" data-testid="lead-name">{l.lead}</div>
                  <div className="mt-2"><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${l.running ? "bg-green-600" : "bg-red-600"}`}><span className="w-1.5 h-1.5 rounded-full bg-white" />{l.running ? "RUNNING" : "STOPPED"}</span></div>
                  <div className="mt-3 text-4xl font-extrabold text-[#14204a]">{num(l.running || l.pieces ? l.perHr : 0)}<span className="text-sm font-normal text-slate-500"> pcs/hr</span></div>
                  <div className={`text-xs font-bold mt-1 ${l.target > 0 ? (l.perHr >= l.target ? "text-green-600" : "text-red-600") : "text-slate-500"}`} data-testid="target-line" data-met={l.target > 0 ? String(l.perHr >= l.target) : "na"}>Target: {l.target > 0 ? num(l.target) : "—"} · Today: {num(l.pieces)}{l.shared ? " (shared)" : ""}</div>
                  <div className="relative h-4 rounded-full bg-slate-200 mt-2 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct ?? 0}%`, background: bar }} /><span className="absolute inset-0 text-[10px] font-semibold flex items-center justify-end pr-2 text-white mix-blend-normal" style={{ color: (pct ?? 0) > 60 ? "#fff" : "#475569" }}>{pct === null ? "—" : `${pct}%`}</span></div>
                  <ul className="mt-3 space-y-1.5 text-left">
                    {l.members.slice(0, 8).map((m, k) => (
                      <li key={m.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <span className="w-6 h-6 rounded-full text-white text-[9px] font-bold flex items-center justify-center shrink-0" style={{ background: COLORS[(i + k) % COLORS.length] }}>{initials(m.name)}</span>
                        <span className="truncate">{m.name.split(" ")[0]}</span>
                      </li>
                    ))}
                    {l.members.length > 8 && <li className="text-[11px] text-slate-400 pl-8">+{l.members.length - 8} more</li>}
                  </ul>
                </div>
              );
            })}
            <TeamCard title="Cutting team" sub="Cutting Master + Cutters" lead={d.cutting.lead} members={d.cutting.members} running={d.cutting.running} big={num(d.cutting.total)} unit="pcs cut today" testid="card-cutting" i={d.lines.length} />
            {d.stages.map((st, k) => (
              <TeamCard key={st.stage} title={st.stage} sub={st.stage === "Printing" || st.stage === "Kaja & Button" ? "Allocated for today" : st.stage === "Ironing" ? "Ironing team" : "Packaging team"}
                members={st.members} running={st.running} big={num(st.total)} unit="pcs today" extra={`${num(st.perHr)} pcs/hr`} hourly={st.stage === "Printing" || st.stage === "Kaja & Button" ? null : st.hourly}
                onAssign={(st.stage === "Printing" || st.stage === "Kaja & Button") && STAGE_ALLOCATORS.includes(profile?.role) ? () => setCrewStage(st.stage) : null}
                emptyText={st.stage === "Printing" || st.stage === "Kaja & Button" ? "No one allocated today" : "No employee with this role yet"} testid={`card-${st.stage.toLowerCase().replace(/[^a-z]+/g, "-")}`} i={d.lines.length + 1 + k} />
            ))}
            {d.lines.length === 0 && <div className="col-span-full bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-400 text-sm">No Team Lead lines yet. Add employees with the role Team Lead and set their team members’ Reports to.</div>}
          </div>

          <div className="self-start space-y-4 min-w-0">
          <StarOfMonth star={star} />
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
            <div className="font-bold text-[#14204a] mb-3">Recent Events</div>
            <ul className="space-y-3">
              {d.events.map((e, i) => (
                <li key={i} className="flex gap-2 text-xs text-slate-600"><span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${e.tone === "a" ? "bg-amber-400" : "bg-green-500"}`} /><span><b className="text-slate-800">{hhmm(e.at)}</b> · {e.text}</span></li>
              ))}
              {d.events.length === 0 && <li className="text-xs text-slate-400">Nothing logged yet today.</li>}
            </ul>
          </div>
          </div>
        </div>

        {h >= 17 && winners.length > 0 && (
          <div className="mt-4 bg-white rounded-2xl border border-amber-200 p-4 text-center">
            <div className="text-xs font-bold text-amber-600 tracking-wide">★ BEST PERFORMER OF THE DAY</div>
            <div className="text-2xl font-extrabold text-green-700">{winners.map((w) => w.name).join(" & ")}</div>
            <div className="text-sm text-slate-500">{num(Number(winners[0].pieces))} pieces</div>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mt-4 [&>*]:min-w-0">
          {[[Package, "Today", num(d.today), "pieces"], [CalendarDays, "Yesterday", num(d.yesterday), "pieces"], [TrendingUp, "MTD", num(d.mtd), "pieces"], [ShieldCheck, "QC pass rate", d.qc === null ? "—" : `${d.qc.toFixed(1)}%`, "this month"]].map(([Ic, label, val, unit]) => (
            <div key={label} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-4 flex items-center gap-2 sm:gap-4">
              <Ic size={34} strokeWidth={1.5} className="text-green-600 shrink-0" />
              <div><div className="text-xs text-slate-500">{label}</div><div className="text-2xl sm:text-3xl font-extrabold text-green-600 leading-tight">{val}</div><div className="text-xs text-slate-500">{unit}</div></div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 mt-3">L1, L2… are the Team Leads’ lines (General Manager and Production Manager do not stitch). Cutting team = Cutting Master + Cutters, with the total from the Cutting module. Ironing, Packaging, Printing and Kaja & Button counts come from Order progress; Printing and Kaja & Button show the person allocated for the day. Line output is the pieces logged in Production → Output today by that team (pcs/hr = pieces ÷ hours since 9 AM); target = today's order targets shared across the lines. Pieces entered against an order without an operator name are shared across the lines by head-count and marked "shared"; log them in Production → Output for exact per-line numbers. Cutting shows today's cutting entries (not rejected) by the person who submitted them. A line shows STOPPED when nothing has been logged for 2 hours. Updates live.</p>
      </div>
      {crewStage && <StageCrewModal stage={crewStage} date={todayStr()} profile={profile} onClose={() => setCrewStage(null)} onSaved={load} />}
    </div>
  );
}
