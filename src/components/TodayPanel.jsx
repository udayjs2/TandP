import { useCallback, useEffect, useState } from "react";
import { UserX, ClipboardX, Clock, Sparkles, Settings } from "lucide-react";
import { supabase } from "../supabaseClient";
import { fetchAll } from "../lib/fetchAll";
import { Card, Btn } from "./ui";
import ReminderSettings from "./ReminderSettings";
import MorningReport from "./MorningReport";
import DayReport from "./DayReport";
import { todayStr } from "../lib/helpers";
import { buildInsights, addDays, PRODUCTION_STAGES } from "../lib/smartDesk";
import { summarize } from "../lib/compass";

const WHO = { attendance: ["admin", "hr"], work: ["admin", "gm", "pm"], hourly: ["admin", "gm", "pm", "tl"] };
const LEVEL = { late: "bg-rose-50 text-rose-800", watch: "bg-amber-50 text-amber-800", good: "bg-emerald-50 text-emerald-800" };
const LEVEL_LABEL = { late: "Late", watch: "Watch", good: "Good" };

function greeting() {
  const h = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function TodayPanel({ profile, go }) {
  const role = profile?.role;
  const [rem, setRem] = useState(null);
  const [insights, setInsights] = useState([]);
  const [settings, setSettings] = useState(false);
  const canSee = ["admin", "hr", "gm", "pm", "tl"].includes(role);

  const loadReminders = useCallback(async () => {
    if (!canSee) return;
    const { data, error } = await supabase.rpc("reminder_status");
    if (!error) setRem(data);
  }, [canSee]);
  useEffect(() => {
    loadReminders();
    const t = setInterval(loadReminders, 5 * 60 * 1000);
    const vis = () => document.visibilityState === "visible" && loadReminders();
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [loadReminders]);

  useEffect(() => {
    if (!["admin", "gm", "pm"].includes(role)) return;
    (async () => {
      try {
        const today = todayStr();
        const { data: orders } = await supabase.from("orders").select("id, order_number, customer_name, status, due_date, items").in("status", PRODUCTION_STAGES);
        const ids = (orders || []).map((o) => o.id);
        const progress = ids.length ? await fetchAll(() => supabase.from("order_progress").select("order_id, date, quantity").in("order_id", ids).order("id")) : [];
        let compass = null;
        try {
          const [p, r, s] = await Promise.all([supabase.from("compass_plans").select("*"), supabase.from("compass_rca").select("plan_id, new_target"), supabase.from("compass_settings").select("*").eq("id", 1).maybeSingle()]);
          if (!p.error && p.data?.length) compass = summarize(p.data.filter((x) => x.year === Number(today.slice(0, 4))), today, s.data || {}, r.data || []);
        } catch { /* Compass not set up yet */ }
        setInsights(buildInsights({ orders: orders || [], progress, today, compass }));
      } catch { setInsights([]); }
    })();
  }, [role]);

  const cards = [];
  if (rem && !rem.off) {
    if (rem.attendance?.due && WHO.attendance.includes(role)) cards.push({ k: "att", tone: "bad", icon: UserX, title: "Attendance not marked", text: `${rem.time} now. ${rem.attendance.pending} of ${rem.attendance.total} staff are still unmarked${rem.attendance.names?.length ? `, including ${rem.attendance.names.slice(0, 3).join(", ")}` : ""}.`, btn: "Mark attendance", to: ["hr", "attendance"] });
    if (rem.work?.due && WHO.work.includes(role)) cards.push({ k: "work", tone: "warn", icon: ClipboardX, title: rem.work.nothing_assigned ? "No work assigned" : "Work has no team leader", text: rem.work.nothing_assigned ? `${rem.work.open_orders} orders are open but nothing is assigned for today.` : `${rem.work.no_lead} assignment${rem.work.no_lead > 1 ? "s" : ""} for today ${rem.work.no_lead > 1 ? "have" : "has"} no team leader yet.`, btn: "Assign work", to: ["production", "assignment"] });
    if (rem.hourly?.due && WHO.hourly.includes(role)) { const o = rem.hourly.orders; cards.push({ k: "hr", tone: "warn", icon: Clock, title: "Hourly output missing", text: `${o[0].order_number}: ${o[0].slots.join(", ")} not entered${o.length > 1 ? `, and ${o.length - 1} more order${o.length > 2 ? "s" : ""}` : ""}.`, btn: "Enter output", to: ["production", "output"] }); }
  }
  const tone = { bad: "bg-rose-50 border-rose-200 text-rose-800", warn: "bg-amber-50 border-amber-200 text-amber-800" };
  const first = (profile?.name || "").split(" ")[0];
  const now = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-stone-900">{greeting()}{first ? `, ${first}` : ""}</h1>
          <p className="text-xs text-stone-500">{now}{cards.length ? ` · ${cards.length} thing${cards.length > 1 ? "s" : ""} need${cards.length > 1 ? "" : "s"} you now` : canSee && rem ? " · nothing is waiting on you" : ""}</p>
        </div>
        {role === "admin" && <button onClick={() => setSettings(true)} className="text-xs text-stone-600 hover:text-stone-900 flex items-center gap-1 border border-stone-300 rounded-lg px-2.5 py-1.5"><Settings size={13} /> Reminders</button>}
      </div>
      {cards.length > 0 && (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {cards.map((c) => { const Icon = c.icon; return (
            <div key={c.k} className={`rounded-xl border p-3 space-y-1.5 ${tone[c.tone]}`}>
              <p className="text-sm font-medium flex items-center gap-1.5"><Icon size={15} /> {c.title}</p>
              <p className="text-xs">{c.text}</p>
              <Btn variant="ghost" className="!bg-white/70 !text-stone-800 !py-1 !text-xs" onClick={() => go(...c.to)}>{c.btn}</Btn>
            </div>); })}
        </div>
      )}
      {insights.length > 0 && (
        <Card className="p-4">
          <p className="text-sm font-semibold flex items-center gap-1.5 mb-1"><Sparkles size={14} className="text-[#2f3f87]" /> Smart desk <span className="text-[11px] font-normal text-stone-500 bg-stone-100 rounded-full px-2 py-0.5">Worked out from your own data. Nothing leaves T&amp;P.</span></p>
          {insights.map((i, n) => (
            <div key={n} className="flex items-start gap-2.5 py-2 border-t border-stone-100 first:border-0 text-sm">
              <span className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 ${LEVEL[i.level]}`}>{LEVEL_LABEL[i.level]}</span>
              <span className="flex-1 text-stone-800">{i.text}</span>
              {i.go && <Btn variant="ghost" className="!py-1 !text-xs shrink-0" onClick={() => go(...i.go)}>{i.cta}</Btn>}
            </div>
          ))}
        </Card>
      )}
      <MorningReport profile={profile} />
      <DayReport profile={profile} />
      {settings && <ReminderSettings onClose={() => setSettings(false)} onSaved={loadReminders} />}
    </div>
  );
}
