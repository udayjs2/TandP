import { useEffect, useState } from "react";
import { UserCog, RefreshCw } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card } from "./ui";
import { todayStr } from "../lib/helpers";
import { peopleOf } from "../lib/orgRoles";
import { TL_STATUS_STYLE, PRIORITY_STYLE, byPriority, fetchOutputs } from "../lib/assignments";

// every Team Leader with the orders they work on today and the pieces credited to them (same figures as the Dashboard)
export default function TeamLeadersToday() {
  const [rows, setRows] = useState(null);
  const [loose, setLoose] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    const today = todayStr();
    const [{ data: orders }, { data: plan }, { data: emps }, { data: profs }, outs] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name"),
      supabase.from("order_assignments").select("*").eq("work_date", today).eq("pm_status", "Accepted"),
      supabase.from("employees").select("id, name, role, status, reporting_manager_id"),
      supabase.from("profiles").select("id, name, role, employee_id"),
      fetchOutputs(supabase, today),
    ]);
    const ob = Object.fromEntries((orders || []).map((o) => [o.id, o]));
    const work = (plan || []).map((a) => ({ ...a, order_number: ob[a.order_id]?.order_number, customer_name: ob[a.order_id]?.customer_name, done: outs[a.id] || 0 })).sort(byPriority);
    const tls = peopleOf({ employees: emps || [], profiles: profs || [] }, ["Team Lead"], ["tl"]).filter((t) => t.empId).sort((x, y) => x.name.localeCompare(y.name));
    setRows(tls.map((t) => ({ ...t, work: work.filter((a) => a.tl_employee_id === t.id) })));
    setLoose(work.filter((a) => !a.tl_employee_id || !tls.some((t) => t.id === a.tl_employee_id)));
    setBusy(false);
  };
  useEffect(() => {
    load();
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 2000); };
    const ch = supabase.channel("tl-today").on("postgres_changes", { event: "*", schema: "public", table: "order_progress" }, later).on("postgres_changes", { event: "*", schema: "public", table: "order_assignments" }, later).subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(ch); };
  }, []);
  if (!rows) return <p className="text-sm text-stone-500">Loading Team Leaders…</p>;
  const total = [...rows.flatMap((t) => t.work), ...loose].reduce((s, a) => s + a.done, 0);
  return (
    <Card className="p-4" data-testid="tl-today">
      <div className="flex items-center gap-2 mb-3">
        <h3 className="font-semibold text-sm flex items-center gap-1.5"><UserCog size={14} className="text-indigo-700" /> Team Leaders — today's work</h3>
        <span className="text-xs text-stone-500">{total} pieces so far today</span>
        <button type="button" onClick={load} className="ml-auto inline-flex items-center gap-1 text-xs border border-stone-300 rounded-lg px-2 py-1 hover:bg-stone-50"><RefreshCw size={11} className={busy ? "animate-spin" : ""} /> Refresh</button>
      </div>
      {rows.length === 0 && loose.length === 0 ? <p className="text-sm text-stone-500">No Team Leaders found yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="tl-table">
            <thead className="text-xs uppercase text-stone-500 text-left"><tr><th className="py-1.5 pr-3">Team Leader</th><th className="pr-3">Order</th><th className="pr-3">Items</th><th className="pr-3">Priority</th><th className="text-right">Output / target</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {rows.flatMap((t) => t.work.length === 0
                ? [<tr key={t.id}><td className="py-1.5 pr-3 font-medium">{t.name}</td><td colSpan={4} className="text-stone-400 text-xs">No work assigned today</td></tr>]
                : t.work.map((a, i) => (
                  <tr key={a.id}>
                    <td className="py-1.5 pr-3 font-medium">{i === 0 ? t.name : ""}</td>
                    <td className="pr-3">{a.order_number} — {a.customer_name}<span className={`ml-2 text-[10px] rounded-full px-1.5 py-0.5 ${TL_STATUS_STYLE[a.tl_status]}`}>{a.tl_status}</span></td>
                    <td className="pr-3">{a.item_description || "All items"}</td>
                    <td className="pr-3"><span className={`text-[10px] font-semibold rounded-full px-1.5 py-0.5 ${PRIORITY_STYLE[a.priority]}`}>{a.priority}</span></td>
                    <td className="text-right font-mono">{a.done}{a.target_qty ? `/${a.target_qty}` : ""}</td>
                  </tr>)))}
              {loose.map((a) => (
                <tr key={a.id}><td className="py-1.5 pr-3 text-amber-700 text-xs">No Team Lead yet</td><td className="pr-3">{a.order_number} — {a.customer_name}</td><td className="pr-3">{a.item_description || "All items"}</td><td className="pr-3"><span className={`text-[10px] font-semibold rounded-full px-1.5 py-0.5 ${PRIORITY_STYLE[a.priority]}`}>{a.priority}</span></td><td className="text-right font-mono">{a.done}{a.target_qty ? `/${a.target_qty}` : ""}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
