import { useEffect, useState } from "react";
import { Users, CalendarCheck, Package, Receipt, Activity, Users2, UserCog } from "lucide-react";
import RoleKpiDashboard from "./RoleKpiDashboard";
import TeamLeadersToday from "./TeamLeadersToday";
import MorningReport from "./MorningReport";
import DayReport from "./DayReport";
import { WideModal } from "./ui";
import { supabase } from "../supabaseClient";
import { Card, StatCard } from "./ui";
import AlertTicker from "./AlertTicker";
import { fmtMoney, monthKey, todayStr } from "../lib/helpers";
import TeamsToday from "./TeamsToday";
import ReceivedMaterials from "./ReceivedMaterials";
import TodayPanel from "./TodayPanel";
import Favorites from "./Favorites";
import { peopleOf, isSalesPerson } from "../lib/orgRoles";
import { PRIORITY_STYLE, TL_STATUS_STYLE, byPriority, fetchOutputs } from "../lib/assignments";

const fmtD = (iso) => { const [y, m, d] = String(iso || "").split("-"); return d ? `${d}/${m}/${y}` : "—"; };

export default function Dashboard({ profile, go = () => {}, favs, tabs = [], subIds = {} }) {
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState(null);
  const [rep, setRep] = useState(""); // "morning" | "dayend": report opened from the PM / GM dashboard
  const kpiKind = ["pm", "gm"].includes(profile?.role) ? "pm" : null; // Production Manager and General Manager share the Production KPI dashboard (Admin sees both KPI dashboards under Reports & Analytics)

  const load = async () => {
    if (kpiKind) return; // the KPI dashboard loads its own data
    const today = todayStr();
    const mk = monthKey();

    const [
      { data: employees },
      { data: todaysAtt },
      { data: orders },
      { data: sales },
      todayOutputs,
      { data: todaysLabor },
      { data: allEmployees },
      { data: planToday },
      { data: tlProfiles },
    ] = await Promise.all([
      supabase.from("employees").select("id, role").neq("status", "Inactive"),
      supabase.from("attendance").select("employee_id, status").eq("date", today),
      supabase.from("orders").select("id, status, order_number, customer_name, daily_target, items, order_date, due_date, planned_start_date, planned_end_date"),
      supabase.from("sales_targets").select("employee_id, target, achieved").eq("month", mk),
      fetchOutputs(supabase, today),
      supabase.from("order_labor").select("order_id, employee_id").eq("work_date", today),
      supabase.from("employees").select("id, name, role, status, reporting_manager_id"),
      supabase.from("order_assignments").select("*").eq("work_date", today).eq("pm_status", "Accepted"),
      supabase.from("profiles").select("id, name, role, employee_id"),
    ]);

    // Teams working today: group today's order_labor assignments by order,
    // and label each person's team by their reporting manager (their TL).
    const empById = {};
    (allEmployees || []).forEach((e) => (empById[e.id] = e));
    const orderNameById = {};
    (orders || []).forEach((o) => (orderNameById[o.id] = `${o.order_number} — ${o.customer_name}`));
    const teamsByOrder = {};
    (todaysLabor || []).forEach((l) => {
      const emp = empById[l.employee_id];
      if (!emp) return;
      teamsByOrder[l.order_id] = teamsByOrder[l.order_id] || { orderLabel: orderNameById[l.order_id] || "—", people: [] };
      const manager = emp.reporting_manager_id ? empById[emp.reporting_manager_id] : null;
      teamsByOrder[l.order_id].people.push({ name: emp.name, team: manager ? manager.name : null });
    });
    const teamsWorkingToday = Object.values(teamsByOrder);

    const presentToday = (todaysAtt || []).filter((a) => a.status === "Present" || a.status === "Half Day").length;
    const openOrders = (orders || []).filter((o) => !["Completed", "Shipped", "Rejected by Customer"].includes(o.status));
    const pendingOrders = openOrders.length;
    const notStartedOrders = openOrders.filter((o) => o.status === "Not Started").length;
    const totalTarget = (sales || []).reduce((s, r) => s + Number(r.target || 0), 0);
    const totalAchieved = (sales || []).reduce((s, r) => s + Number(r.achieved || 0), 0);

    // Only the orders the Production Manager planned for today (and accepted) show as today's production.
    const orderById = Object.fromEntries((orders || []).map((o) => [o.id, o]));
    const plan = (planToday || []).map((a) => {
      const o = orderById[a.order_id] || {};
      return { ...a, order_number: o.order_number, customer_name: o.customer_name, start: o.planned_start_date || o.order_date, end: o.planned_end_date || o.due_date };
    });
    // pieces are credited by the database to the right Team Lead (exact item first, then who logged it / team size)
    const orderProgressToday = plan.map((a) => ({ ...a, done: todayOutputs[a.id] || 0 })).sort(byPriority);
    const todayTotalDone = orderProgressToday.reduce((t, a) => t + a.done, 0);
    const todayTotalTarget = orderProgressToday.reduce((s, a) => s + Number(a.target_qty || 0), 0);

    // every Team Leader, with what they are working on today
    // names come from the employee who holds the role (Employees → Role), not from whoever's login did the action
    const org = { employees: allEmployees || [], profiles: tlProfiles || [] };
    const tlList = peopleOf(org, ["Team Lead"], ["tl"]).filter((t) => t.empId).sort((x, y) => x.name.localeCompare(y.name));
    const pmNames = peopleOf(org, ["Production Manager"], ["pm"]).map((p) => p.name).join(", ");
    const gmNames = peopleOf(org, ["General Manager"], ["gm"]).map((p) => p.name).join(", ");
    const tlRows = tlList.map((t) => ({ ...t, work: orderProgressToday.filter((a) => a.tl_employee_id === t.id) }));
    const unassignedWork = orderProgressToday.filter((a) => !a.tl_employee_id || !tlList.some((t) => t.id === a.tl_employee_id));

    setStats({
      employeeCount: (employees || []).length,
      presentToday,
      pendingOrders,
      notStartedOrders,
      totalTarget,
      totalAchieved,
      salesCount: (employees || []).filter((e) => isSalesPerson(e.role)).length,
      orderProgressToday,
      todayTotalDone,
      todayTotalTarget,
      tlRows,
      pmNames,
      gmNames,
      unassignedWork,
      teamsWorkingToday,
    });
    setLoading(false);
  };

  useEffect(() => {
    load();
    // many tables change all day; reload at most once every 2 seconds instead of on every single change
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 2000); };
    const ch = supabase
      .channel("dashboard-changes")
      .on("postgres_changes", { event: "*", schema: "public" }, later)
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(ch); };
  }, []);

  // Production Manager and General Manager: the KPI dashboard IS their dashboard (Admin, HR and the rest keep the normal one)
  if (kpiKind) {
    const canGo = (t, sub) => tabs.some((x) => x.id === t) && (!sub || !subIds[t] || subIds[t].includes(sub));
    return (
      <div className="space-y-6">
        {favs && <Favorites favs={favs} tabs={tabs} subIds={subIds} profile={profile} go={go} />}
        <div className="flex gap-2 flex-wrap" data-testid="pm-report-buttons">
          <button type="button" onClick={() => setRep("morning")} data-testid="btn-morning" className="px-4 py-2 rounded-lg text-sm font-medium text-white" style={{ background: "#2f3f87" }}>Morning meeting report</button>
          <button type="button" onClick={() => setRep("dayend")} data-testid="btn-dayend" className="px-4 py-2 rounded-lg text-sm font-medium text-white" style={{ background: "#2f3f87" }}>Day-end report</button>
        </div>
        <RoleKpiDashboard kind={kpiKind} profile={profile} go={go} canGo={canGo} />
        <TeamLeadersToday />
        {rep && (
          <WideModal title={rep === "morning" ? "Morning meeting report" : "Day-end report"} onClose={() => setRep("")} wide="max-w-4xl">
            {rep === "morning" ? <MorningReport profile={profile} /> : <DayReport profile={profile} />}
          </WideModal>
        )}
      </div>
    );
  }
  if (loading || !stats) return <p className="text-stone-500 text-sm">Loading dashboard…</p>;

  return (
    <div className="space-y-6">
      {favs && <Favorites favs={favs} tabs={tabs} subIds={subIds} profile={profile} go={go} />}
      <TodayPanel profile={profile} go={go} />
      <AlertTicker profile={profile} />
      <ReceivedMaterials profile={profile} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Employees" value={stats.employeeCount} icon={Users} />
        <StatCard
          label="Present today"
          value={stats.employeeCount ? `${stats.presentToday}/${stats.employeeCount}` : "—"}
          icon={CalendarCheck}
          tone={stats.employeeCount && stats.presentToday / stats.employeeCount < 0.7 ? "warn" : "good"}
        />
        <StatCard label="Open orders" value={stats.pendingOrders} sub={`${stats.pendingOrders - stats.notStartedOrders} in production · ${stats.notStartedOrders} not started`} icon={Package} />
        <StatCard label="Sales team" value={stats.salesCount} icon={Receipt} />
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-4">
          <h3 className="font-semibold text-sm mb-3">Sales this month</h3>
          {stats.salesCount === 0 ? (
            <p className="text-sm text-stone-500">No sales team members yet.</p>
          ) : (
            <>
              <div className="flex justify-between text-xs text-stone-500 mb-1">
                <span>{fmtMoney(stats.totalAchieved)} achieved</span>
                <span>Target {fmtMoney(stats.totalTarget)}</span>
              </div>
              <div className="h-2.5 bg-stone-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-500"
                  style={{ width: `${stats.totalTarget ? Math.min(100, (stats.totalAchieved / stats.totalTarget) * 100) : 0}%` }}
                />
              </div>
            </>
          )}
        </Card>
      </div>

      <Card className="p-4">
        <h3 className="font-semibold text-sm mb-3 flex items-center gap-1.5">
          <Activity size={14} className="text-indigo-700" />
          Today's production progress
        </h3>
        {stats.orderProgressToday.length === 0 ? (
          <p className="text-sm text-stone-500">No orders have been planned for today. The Production Manager chooses them in Production Management → Order Assignment.</p>
        ) : (
          <div className="space-y-3">
            {stats.todayTotalTarget > 0 && (
              <div>
                <div className="flex justify-between text-xs text-stone-500 mb-1">
                  <span>{stats.todayTotalDone} items completed</span>
                  <span>Target {stats.todayTotalTarget}</span>
                </div>
                <div className="h-2.5 bg-stone-100 rounded-full overflow-hidden">
                  <div className="h-full bg-indigo-700" style={{ width: `${Math.min(100, (stats.todayTotalDone / stats.todayTotalTarget) * 100)}%` }} />
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="plan-table">
                <thead className="text-xs uppercase text-stone-500 text-left">
                  <tr><th className="py-1.5 pr-3">Production Manager</th><th className="pr-3">Order</th><th className="pr-3">Item</th><th className="pr-3">Priority</th><th className="pr-3">Assigned</th><th className="pr-3">Start</th><th className="pr-3">End</th><th className="text-right">Output</th></tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {stats.orderProgressToday.map((a) => (
                    <tr key={a.id}>
                      <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{stats.pmNames || a.pm_by || "—"}</td>
                      <td className="pr-3">{a.order_number} — {a.customer_name}</td>
                      <td className="pr-3">{a.item_description || "All items"}</td>
                      <td className="pr-3"><span className={`text-[10px] font-semibold rounded-full px-1.5 py-0.5 ${PRIORITY_STYLE[a.priority]}`}>{a.priority}</span></td>
                      <td className="pr-3 whitespace-nowrap text-xs">{a.assigned_by_role === "pm" ? "Self assigned" : a.assigned_by_role === "gm" ? `Assigned by GM${stats.gmNames || a.assigned_by ? ` (${stats.gmNames || a.assigned_by})` : ""}` : `Assigned by Admin${a.assigned_by ? ` (${a.assigned_by})` : ""}`}</td>
                      <td className="pr-3 whitespace-nowrap text-xs">{fmtD(a.start)}</td>
                      <td className="pr-3 whitespace-nowrap text-xs">{fmtD(a.end)}</td>
                      <td className="text-right font-mono text-xs whitespace-nowrap">{a.done}{a.target_qty ? `/${a.target_qty}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h3 className="font-semibold text-sm mb-3 flex items-center gap-1.5"><UserCog size={14} className="text-indigo-700" /> Team Leaders — today's work</h3>
        {stats.tlRows.length === 0 && stats.unassignedWork.length === 0 ? (
          <p className="text-sm text-stone-500">No Team Leaders found yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="tl-table">
              <thead className="text-xs uppercase text-stone-500 text-left">
                <tr><th className="py-1.5 pr-3">Team Leader</th><th className="pr-3">Order</th><th className="pr-3">Items</th><th className="text-right">Total output</th></tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {stats.tlRows.flatMap((t) =>
                  t.work.length === 0
                    ? [<tr key={t.id}><td className="py-1.5 pr-3 font-medium">{t.name}</td><td colSpan={3} className="text-stone-400 text-xs">No work assigned today</td></tr>]
                    : t.work.map((a, i) => (
                        <tr key={a.id}>
                          <td className="py-1.5 pr-3 font-medium">{i === 0 ? t.name : ""}</td>
                          <td className="pr-3">{a.order_number} — {a.customer_name}<span className={`ml-2 text-[10px] rounded-full px-1.5 py-0.5 ${TL_STATUS_STYLE[a.tl_status]}`}>{a.tl_status}</span></td>
                          <td className="pr-3">{a.item_description || "All items"}</td>
                          <td className="text-right font-mono">{a.done}</td>
                        </tr>
                      ))
                )}
                {stats.unassignedWork.map((a) => (
                  <tr key={a.id}><td className="py-1.5 pr-3 text-amber-700 text-xs">No Team Lead yet</td><td className="pr-3">{a.order_number} — {a.customer_name}</td><td className="pr-3">{a.item_description || "All items"}</td><td className="text-right font-mono">{a.done}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TeamsToday />

      {stats.teamsWorkingToday.length > 0 && (
        <Card className="p-4">
          <h3 className="font-semibold text-sm mb-3 flex items-center gap-1.5">
            <Users2 size={14} className="text-indigo-700" /> Manpower assigned to orders today
          </h3>
          <div className="space-y-2.5">
            {stats.teamsWorkingToday.map((t, idx) => {
              const byTeam = {};
              t.people.forEach((p) => {
                const key = p.team || "Unassigned team";
                byTeam[key] = byTeam[key] || [];
                byTeam[key].push(p.name);
              });
              return (
                <div key={idx} className="text-sm">
                  <div className="font-medium">{t.orderLabel}</div>
                  {Object.entries(byTeam).map(([team, names]) => (
                    <div key={team} className="text-xs text-stone-500 ml-2">
                      {team}: {names.join(", ")}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </Card>
      )}

    </div>
  );
}
