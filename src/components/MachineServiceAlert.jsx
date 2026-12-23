import { useEffect, useMemo, useState } from "react";
import { Wrench, Check, ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn } from "./ui";
import { todayStr } from "../lib/helpers";
import { serviceWindow, isServiced, machineName } from "../lib/machineService";

const dmy = (d) => (d ? d.split("-").reverse().join("-") : "never");
const MIN_KEY = "tp_service_min";

// Shown at the top of the Action tracker from the 25th to the last day of every month,
// and disappears once every machine line has a service date in the current month.
export default function MachineServiceAlert({ profile }) {
  const today = todayStr();
  const w = serviceWindow(today);
  const canMark = ["admin", "gm", "pm"].includes(profile?.role);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [min, setMin] = useState(() => { try { return localStorage.getItem(`${MIN_KEY}_${w.monthStart}`) === "1"; } catch { return false; } });

  const load = async () => {
    const { data, error } = await supabase.from("inventory_machines").select("id, model, model_other, machine_type, quantity, working_condition, last_service_date").order("model");
    if (error) { setErr(error.message); return; }
    setRows(data || []);
  };
  useEffect(() => { if (w.active) load(); /* eslint-disable-next-line */ }, [w.active]);

  const pending = useMemo(() => rows.filter((m) => !isServiced(m, w.monthStart)), [rows, w.monthStart]);
  if (!w.active || !rows.length) return null;
  const allDone = pending.length === 0;
  const machinesLeft = pending.reduce((s, m) => s + (Number(m.quantity) || 0), 0);
  const toggle = () => { const n = !min; setMin(n); try { localStorage.setItem(`${MIN_KEY}_${w.monthStart}`, n ? "1" : "0"); } catch { /* ignore */ } };

  const mark = async (ids) => {
    setBusy(ids.length > 1 ? "all" : ids[0]); setErr("");
    const { error } = await supabase.from("inventory_machines").update({ last_service_date: today }).in("id", ids);
    setBusy("");
    if (error) return setErr(error.message);
    load();
  };

  const tone = allDone ? "border-emerald-200 bg-emerald-50/60" : w.daysLeft <= 1 ? "border-rose-300 bg-rose-50" : "border-amber-300 bg-amber-50";
  return (
    <Card className={`p-3 sm:p-4 border ${tone}`} data-testid="service-alert">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="w-8 h-8 rounded-lg flex items-center justify-center text-white" style={{ background: allDone ? "#059669" : "#d97706" }}><Wrench size={16} /></span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm">{allDone ? "Machine service done for " + w.monthLabel : "Machine service due this month"}</div>
          <div className="text-xs text-stone-600" data-testid="service-sub">
            {allDone ? "Every machine has a service date this month." : `${machinesLeft} machine${machinesLeft === 1 ? "" : "s"} (${pending.length} line${pending.length === 1 ? "" : "s"}) still to service · service window ${SERVICE_RANGE(w)} · ${w.daysLeft === 0 ? "last day today" : `${w.daysLeft} day${w.daysLeft === 1 ? "" : "s"} left`}`}
          </div>
        </div>
        {canMark && !allDone && <Btn onClick={() => mark(pending.map((m) => m.id))} disabled={!!busy} data-testid="service-all">{busy === "all" ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Mark all serviced today</Btn>}
        <button type="button" onClick={toggle} className="border border-stone-300 bg-white rounded px-2 py-1 text-stone-600" aria-label={min ? "Show machine service list" : "Minimize machine service list"} aria-expanded={!min} data-testid="service-min">{min ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
      </div>
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      {!min && !allDone && (
        <ul className="mt-3 divide-y divide-amber-200/70 bg-white/70 rounded-lg border border-amber-200/70" data-testid="service-list">
          {pending.map((m) => (
            <li key={m.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1"><span className="font-medium">{machineName(m)}</span> <span className="text-stone-500">× {m.quantity}</span>
                <div className="text-[11px] text-stone-500">{m.working_condition} · last serviced {dmy(m.last_service_date)}</div></div>
              {canMark && <Btn variant="ghost" onClick={() => mark([m.id])} disabled={!!busy} data-testid="service-one">{busy === m.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Serviced</Btn>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
const SERVICE_RANGE = (w) => `25th–${w.lastDay}${["th", "st", "nd", "rd"][(w.lastDay % 10 > 3 || [11, 12, 13].includes(w.lastDay % 100)) ? 0 : w.lastDay % 10]}`;
