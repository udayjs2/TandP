import { useEffect, useMemo, useState } from "react";
import { Check, X, CalendarDays, Scissors, ShoppingCart, Truck, CheckCircle2, ClipboardCheck, PackagePlus } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, SearchBox, matchQ } from "./ui";
import { fmtMoney } from "../lib/helpers";

const TYPES = {
  leave: { label: "Leave", icon: CalendarDays, cls: "bg-sky-100 text-sky-800" },
  cutting: { label: "Cutting", icon: Scissors, cls: "bg-amber-100 text-amber-800" },
  purchase: { label: "Purchase", icon: ShoppingCart, cls: "bg-emerald-100 text-emerald-800" },
  dispatch: { label: "Dispatch", icon: Truck, cls: "bg-indigo-100 text-indigo-800" },
  assignment: { label: "Order assignment", icon: ClipboardCheck, cls: "bg-violet-100 text-violet-800" },
  extra: { label: "Extra quantity", icon: PackagePlus, cls: "bg-rose-100 text-rose-800" },
};
const dFmt = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }) : "");
const sizesTotal = (s) => Object.values(s || {}).reduce((t, v) => t + (Number(v) || 0), 0);

// One place for the General Manager / Production Manager (and Admin) to approve everything waiting for them.
export default function Approvals({ profile }) {
  const role = profile?.role;
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(null);
  const [q, setQ] = useState("");

  const load = async () => {
    const [lv, emp, cut, ord, pr, lots, asg, ext] = await Promise.all([
      supabase.from("leave_requests").select("*").eq("status", "Pending").order("created_at", { ascending: true }),
      supabase.from("employees").select("id, name"),
      supabase.from("cutting_entries").select("*").eq("status", "Submitted").order("created_at", { ascending: true }),
      supabase.from("orders").select("id, order_number, customer_name, status, items, quality_status, dispatch_status, dispatch_pm_by"),
      supabase.from("purchase_requests").select("*").eq("status", "Pending").order("created_at", { ascending: true }),
      supabase.from("dispatch_lots").select("*").in("status", ["Pending PM", "Pending GM"]).order("requested_at", { ascending: true }),
      supabase.from("order_assignments").select("*").eq("pm_status", "Pending PM").order("work_date", { ascending: true }),
      supabase.from("order_extra_requests").select("*").eq("status", "Pending").order("created_at", { ascending: true }),
    ]);
    setData({ leave: lv.data || [], emp: emp.data || [], cutting: cut.data || [], orders: ord.data || [], purchase: pr.data || [], lots: lots.data || [], assignments: asg.data || [], extra: ext.data || [] });
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("approvals-changes");
    ["leave_requests", "cutting_entries", "purchase_requests", "dispatch_lots", "orders", "order_assignments", "order_extra_requests"].forEach((t) => ch.on("postgres_changes", { event: "*", schema: "public", table: t }, load));
    ch.subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = useMemo(() => {
    if (!data) return [];
    const empName = (id) => data.emp.find((e) => e.id === id)?.name || "—";
    const ordLabel = (id) => { const o = data.orders.find((x) => x.id === id); return o ? `${o.order_number} — ${o.customer_name}` : "—"; };
    const out = [];
    data.leave.filter((r) => r.employee_id !== profile?.employee_id).forEach((r) => out.push({
      key: "l" + r.id, type: "leave", when: r.created_at, title: `${empName(r.employee_id)} — ${r.leave_type} leave`,
      detail: `${r.start_date} → ${r.end_date}${r.days != null ? ` · ${Number(r.days)} day${Number(r.days) === 1 ? "" : "s"}` : ""}${r.reason ? ` · ${r.reason}` : ""}`,
      approve: () => supabase.from("leave_requests").update({ status: "Approved", reviewed_by: profile?.name || null, reviewed_at: new Date().toISOString() }).eq("id", r.id),
      reject: () => supabase.from("leave_requests").update({ status: "Rejected", reviewed_by: profile?.name || null, reviewed_at: new Date().toISOString() }).eq("id", r.id),
    }));
    if (["admin", "hr", "gm", "pm"].includes(role)) data.cutting.forEach((c) => out.push({
      key: "c" + c.id, type: "cutting", when: c.created_at, title: `Cutting — ${ordLabel(c.order_id)}`,
      detail: `${c.item_description} · ${sizesTotal(c.sizes)} pieces cut ${c.cut_date || ""} · by ${c.submitted_by || "—"}`,
      approve: () => supabase.from("cutting_entries").update({ status: "Approved", reviewed_by: profile?.name || null, reviewed_at: new Date().toISOString() }).eq("id", c.id),
      reject: async () => { const reason = window.prompt("What needs to be fixed? (sent back to the cutting master)"); if (!reason || !reason.trim()) return { cancelled: true }; return supabase.rpc("reject_cutting", { p_id: c.id, p_reason: reason }); },
    }));
    data.purchase.forEach((r) => {
      const mine = (role === "gm" && !r.gm_approved_at) || (role === "admin") || (role === "hr" && r.finance_approved_at && !r.admin_approved_at); // the Admin can approve at any stage
      if (!mine) return;
      out.push({
        key: "p" + r.id, type: "purchase", when: r.created_at, title: `${r.request_no ? `PR-${String(r.request_no).padStart(4, "0")} · ` : ""}${r.category}: ${r.item}`,
        detail: `${fmtMoney(r.amount)}${r.vendor ? ` · ${r.vendor}` : ""} · requested by ${r.requested_by_name || "—"}${r.notes ? ` · ${r.notes}` : ""}`,
        approve: () => supabase.rpc("approve_purchase_request", { p_id: r.id }),
        reject: async () => { const reason = window.prompt("Reason for rejecting (optional):"); if (reason === null) return { cancelled: true }; return supabase.rpc("reject_purchase_request", { p_id: r.id, p_reason: reason || null }); },
      });
    });
    // whole-order dispatch (QC approved, then Production Manager, then General Manager)
    data.orders.filter((o) => o.quality_status === "Approved" && !["Completed", "Shipped", "Rejected by Customer"].includes(o.status)).forEach((o) => {
      const mine = (o.dispatch_status === "Pending PM" && ["pm", "admin"].includes(role)) || (o.dispatch_status === "Pending GM" && ["gm", "admin"].includes(role));
      if (!mine) return;
      const pcs = (o.items || []).reduce((t, i) => t + (Number(i.quantity) || 0), 0);
      out.push({
        key: "o" + o.id, type: "dispatch", when: null, title: `Order dispatch — ${o.order_number} — ${o.customer_name}`,
        detail: `${pcs} pieces · QC approved · ${o.dispatch_status === "Pending PM" ? "awaiting Production Manager" : "awaiting General Manager"}`,
        approve: () => supabase.rpc("approve_dispatch", { p_order_id: o.id, p_decision: "Approved", p_note: null }),
        reject: async () => { const note = window.prompt("Reason for rejecting this dispatch:"); if (note === null) return { cancelled: true }; return supabase.rpc("approve_dispatch", { p_order_id: o.id, p_decision: "Rejected", p_note: note }); },
      });
    });
    // work plans from the General Manager waiting for the Production Manager to accept
    if (["pm", "admin"].includes(role)) data.assignments.forEach((a) => out.push({
      key: "a" + a.id, type: "assignment", when: a.created_at, noReject: true, title: `Plan for ${ordLabel(a.order_id)}`,
      detail: `${a.item_description || "Whole order"} · ${a.priority || "Normal"} priority · ${a.work_date}${a.target_qty ? ` · target ${a.target_qty}` : ""}${a.instructions ? ` · ${a.instructions}` : ""}`,
      approve: () => supabase.rpc("pm_accept_assignment", { p_id: a.id, p_priority: a.priority, p_date: a.work_date, p_reason: null }),
    }));
    // customers asking for more pieces through their tracking link
    if (["admin", "gm", "pm"].includes(role)) data.extra.forEach((x) => out.push({
      key: "x" + x.id, type: "extra", when: x.created_at, title: `Extra quantity — ${ordLabel(x.order_id)}`,
      detail: `${x.is_new_item ? "New item: " : ""}${x.item_description} +${x.quantity} pcs · requested by ${x.requested_by_name || "customer"}${x.requested_by_phone ? ` (${x.requested_by_phone})` : ""}${x.size_note ? ` · sizes: ${x.size_note}` : ""}${x.note ? ` · "${x.note}"` : ""}`,
      approve: () => supabase.rpc("decide_extra_request", { p_id: x.id, p_approve: true, p_note: null }),
      reject: async () => { const note = window.prompt("Reason for declining (shown to the customer, optional):"); if (note === null) return { cancelled: true }; return supabase.rpc("decide_extra_request", { p_id: x.id, p_approve: false, p_note: note || null }); },
    }));
    data.lots.forEach((l) => {
      const mine = (l.status === "Pending PM" && ["pm", "admin"].includes(role)) || (l.status === "Pending GM" && ["gm", "admin"].includes(role));
      if (!mine) return;
      const pcs = (l.items || []).reduce((t, i) => t + (Number(i.quantity) || 0), 0);
      out.push({
        key: "d" + l.id, type: "dispatch", when: l.requested_at, title: `Partial dispatch ${l.lot_no} — ${ordLabel(l.order_id)}`,
        detail: `${pcs} pieces · ${(l.items || []).map((i) => `${i.description} ×${i.quantity}`).join(", ")} · ${l.status === "Pending PM" ? "QC approved, awaiting Production Manager" : "PM approved, awaiting General Manager"}`,
        approve: () => supabase.rpc("approve_lot_dispatch", { p_lot: l.id, p_decision: "Approved", p_note: null }),
        reject: async () => { const note = window.prompt("Reason for rejecting this dispatch:"); if (note === null) return { cancelled: true }; return supabase.rpc("approve_lot_dispatch", { p_lot: l.id, p_decision: "Rejected", p_note: note }); },
      });
    });
    return out.sort((a, b) => String(a.when || "").localeCompare(String(b.when || "")));
  }, [data, role, profile?.employee_id, profile?.name]);

  const run = async (it, kind) => {
    setBusy(it.key + kind);
    const res = await it[kind]();
    setBusy(null);
    if (res?.cancelled) return;
    if (res?.error || res?.data?.ok === false) alert(res.error?.message || res.data?.error || "Couldn't update");
    load();
  };

  if (!data) return <p className="text-sm text-stone-500">Loading…</p>;
  const counts = { all: items.length };
  Object.keys(TYPES).forEach((k) => { counts[k] = items.filter((i) => i.type === k).length; });
  const shown = items.filter((i) => (filter === "all" || i.type === filter) && matchQ(q, i));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Approvals</h2>
        <p className="text-xs text-stone-500">Everything waiting for your decision, oldest first. Approve or reject right here.</p>
      </div>
      <div className="flex gap-1.5 flex-wrap">
        {[["all", "All"], ...Object.entries(TYPES).map(([k, v]) => [k, v.label])].map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)} className={`px-3 py-1 rounded-full text-xs font-medium border ${filter === k ? "bg-indigo-900 text-white border-indigo-900" : "bg-white text-stone-600 border-stone-200"}`}>{label} ({counts[k] || 0})</button>
        ))}
      </div>
      <SearchBox value={q} onChange={setQ} placeholder="Search requests by order, person, item, amount…" className="max-w-xl" />
      <div className="grid gap-2">
        {shown.map((it) => {
          const T = TYPES[it.type];
          return (
            <div key={it.key} data-approval={it.type}><Card className="p-3.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex items-center gap-1 text-[11px] font-medium rounded-full px-2 py-0.5 ${T.cls}`}><T.icon size={11} /> {T.label}</span>
                  <span className="font-medium text-sm">{it.title}</span>
                </div>
                <div className="text-xs text-stone-500 mt-0.5">{it.detail}{it.when ? ` · ${dFmt(it.when)}` : ""}</div>
              </div>
              <div className="flex gap-2">
                {!it.noReject && <Btn variant="ghost" disabled={busy === it.key + "reject"} onClick={() => run(it, "reject")}><X size={13} /> Reject</Btn>}
                <Btn disabled={busy === it.key + "approve"} onClick={() => run(it, "approve")}><Check size={13} /> {it.type === "assignment" ? "Accept" : "Approve"}</Btn>
              </div>
            </Card></div>
          );
        })}
        {shown.length === 0 && <Card className="p-10 text-center text-stone-400 text-sm"><CheckCircle2 className="mx-auto mb-1 text-emerald-600" size={22} />Nothing waiting for approval.</Card>}
      </div>
    </div>
  );
}
