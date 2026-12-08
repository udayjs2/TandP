import { useEffect, useState } from "react";
import { Check, UserPlus } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, Btn, inputCls } from "./ui";
import { isSalesStaff } from "../lib/orgRoles";
import { fmtMoney, ORDER_STATUS_COLORS, COMMISSION_COLORS } from "../lib/helpers";

const INVOICE_COLORS = {
  "Not invoiced": "bg-stone-100 text-stone-600",
  Invoiced: "bg-amber-100 text-amber-800",
  "Part paid": "bg-sky-100 text-sky-800",
  Paid: "bg-emerald-100 text-emerald-800",
};

// Orders that came through sales: confirmation -> production -> delivery -> invoice -> payment.
export default function SalesOrders({ profile }) {
  const manager = ["admin", "gm", "pm", "sales_manager"].includes(profile?.role);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [sp, setSp] = useState("All");
  const [error, setError] = useState("");
  const [assign, setAssign] = useState(false);

  const load = async () => {
    const { data, error: err } = await supabase.rpc("sales_order_tracking");
    if (err) setError(err.message + " (run migration_40.sql)");
    else setError("");
    setRows(data || []);
  };
  useEffect(() => {
    load();
    const ch = supabase
      .channel("sales-orders-track")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_deliveries" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  if (!rows) return <p className="text-sm text-stone-500">Loading…</p>;
  const people = [...new Map(rows.filter((r) => r.salesperson_id).map((r) => [r.salesperson_id, r.salesperson_name])).entries()];
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) => (sp === "All" || r.salesperson_id === sp) && (!needle || [r.order_number, r.customer_name, r.lead_number, r.salesperson_name].some((v) => String(v || "").toLowerCase().includes(needle)))
  );
  const total = shown.reduce((s, r) => s + Number(r.order_value || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-lg font-semibold">Sales orders ({shown.length})</h2>
          <p className="text-xs text-stone-500">Total order value: {fmtMoney(total)}. Every order here is linked to its lead and salesperson.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {manager && <span data-testid="assign-order"><Btn onClick={() => setAssign(true)}><UserPlus size={14} /> Assign order to salesperson</Btn></span>}
          <input className={inputCls + " w-56"} placeholder="Search order, customer, lead…" value={q} onChange={(e) => setQ(e.target.value)} />
          {manager && (
            <select className={inputCls + " w-auto"} value={sp} onChange={(e) => setSp(e.target.value)}>
              <option value="All">All salespeople</option>
              {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {assign && <AssignOrderModal isAdmin={profile?.role === "admin"} onClose={() => setAssign(false)} onSaved={() => { setAssign(false); load(); }} />}
      <div className="grid gap-2.5">
        {shown.map((r) => {
          const prodDone = ["Completed", "Shipped", "Rejected by Customer"].includes(r.status);
          const delivered = Number(r.delivered_qty) > 0 && Number(r.delivered_qty) >= Number(r.ordered_qty);
          const steps = [
            { label: "Confirmed", done: true },
            { label: "Production", done: prodDone, note: r.status },
            { label: "Delivery", done: delivered, note: Number(r.ordered_qty) ? `${Math.round(r.delivered_qty)}/${Math.round(r.ordered_qty)} pcs` : "" },
            { label: "Invoice", done: r.invoice_state !== "Not invoiced", note: r.invoice_state },
            { label: "Payment", done: r.invoice_state === "Paid", note: r.invoice_state === "Part paid" ? "Part paid" : r.invoice_state === "Paid" ? "Paid" : "" },
          ];
          return (
            <Card key={r.order_id} className="p-3.5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-semibold text-sm">{r.order_number} — {r.customer_name}</div>
                  <div className="text-xs text-stone-500">
                    {r.lead_number ? `Lead ${r.lead_number} · ` : ""}Salesperson {r.salesperson_name || "—"} · Ordered {r.order_date || "—"}{r.due_date ? ` · Due ${r.due_date}` : ""}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-semibold">{fmtMoney(r.order_value)}</div>
                  {Number(r.agreed_value) > 0 && Math.round(r.agreed_value) !== Math.round(r.order_value) && (
                    <div className="text-[10px] text-amber-700">agreed {fmtMoney(r.agreed_value)} · invoice is higher</div>
                  )}
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ORDER_STATUS_COLORS[r.status] || "bg-stone-100 text-stone-700"}`}>{r.status}</span>
                </div>
              </div>
              <div className="grid grid-cols-5 gap-1.5 mt-3">
                {steps.map((s) => (
                  <div key={s.label} className={`rounded-lg border px-2 py-1.5 text-center ${s.done ? "border-emerald-300 bg-emerald-50" : "border-stone-200"}`}>
                    <div className="text-[11px] font-semibold text-stone-600 flex items-center justify-center gap-1">{s.done && <Check size={11} className="text-emerald-600" />}{s.label}</div>
                    {s.note ? <div className="text-[10px] text-stone-500 truncate">{s.note}</div> : null}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs mt-2 items-center">
                <span className={`px-2 py-0.5 rounded-full font-medium ${INVOICE_COLORS[r.invoice_state]}`}>{r.invoice_state}</span>
                {r.invoiced !== null && r.invoiced !== undefined && <span className="text-stone-500">Invoiced {fmtMoney(r.invoiced)} · Received {fmtMoney(r.received)} · Balance {fmtMoney(Math.max(0, r.invoiced - r.received))}</span>}
                {r.commission_status ? (
                  <span className="text-stone-500">Commission <b className="font-mono">{fmtMoney(r.commission_amount)}</b> <span className={`px-1.5 py-0.5 rounded-full ${COMMISSION_COLORS[r.commission_status]}`}>{r.commission_status}</span></span>
                ) : (
                  <span className="text-stone-400">No commission yet (see Commission tab)</span>
                )}
              </div>
            </Card>
          );
        })}
        {shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">No sales orders yet. Convert a won lead into an order from the Leads tab, or link an existing order to a salesperson from Orders.</Card>}
      </div>
    </div>
  );
}

// Sales Manager (and Admin / HR / GM / PM): link an order to a salesperson, with the order value and the commission %
function AssignOrderModal({ isAdmin, onClose, onSaved }) {
  const [orders, setOrders] = useState([]);
  const [people, setPeople] = useState([]);
  const [f, setF] = useState({ order_id: "", salesperson: "", value: "", pct: "" });
  const [info, setInfo] = useState("");
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    supabase.from("orders").select("id, order_number, customer_name, status, agreement_status").order("order_date", { ascending: false }).then(({ data }) => setOrders(data || []));
    supabase.from("employees").select("id, name, role, department, status").order("name").then(({ data }) => setPeople((data || []).filter((e) => e.status !== "Inactive" && isSalesStaff(e))));
  }, []);
  const pick = async (id) => {
    setF((x) => ({ ...x, order_id: id }));
    setInfo("");
    if (!id) return;
    const { data } = await supabase.from("order_sales").select("salesperson_id, order_value, commission_pct, lead_id").eq("order_id", id).maybeSingle();
    if (data) {
      setF((x) => ({ ...x, order_id: id, salesperson: data.salesperson_id || "", value: data.order_value || "", pct: data.commission_pct ?? "" }));
      setInfo(data.lead_id ? "Linked to a lead — the commission % is shared with the lead." : "Already linked to a salesperson — saving will change it.");
    } else setF((x) => ({ ...x, order_id: id, salesperson: "", value: "", pct: "" }));
  };
  const order = orders.find((o) => o.id === f.order_id);
  const save = async () => {
    if (!f.order_id) return alert("Choose the order.");
    if (!f.salesperson) return alert("Choose the salesperson.");
    if (!(Number(f.value) > 0)) return alert("Enter the order value.");
    setSaving(true);
    const { data, error } = await supabase.rpc("set_order_sales", { p_order: f.order_id, p_salesperson: f.salesperson, p_value: Number(f.value), p_lead: null, p_pct: !isAdmin || f.pct === "" ? null : Number(f.pct) });
    setSaving(false);
    if (error || !data?.ok) return alert(error?.message || data?.error || "Could not assign (run migration_85.sql).");
    onSaved();
  };
  const list = orders.filter((o) => !q || `${o.order_number} ${o.customer_name}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Assign an order to a salesperson" onClose={onClose}>
      <Field label="Order">
        <input className={inputCls + " mb-1"} placeholder="Search order or customer…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={inputCls} value={f.order_id} onChange={(e) => pick(e.target.value)} data-testid="assign-order-select">
          <option value="">— choose —</option>
          {list.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name} ({o.status})</option>)}
        </select>
      </Field>
      <div className={`grid ${isAdmin ? "grid-cols-3" : "grid-cols-2"} gap-3`}>
        <Field label="Salesperson">
          <select className={inputCls} value={f.salesperson} onChange={(e) => setF({ ...f, salesperson: e.target.value })} data-testid="assign-salesperson">
            <option value="">— choose —</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role ? ` — ${p.role}` : ""}</option>)}
          </select>
        </Field>
        <Field label="Order value (₹)"><input type="number" min="0" className={inputCls} value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
        {isAdmin && <Field label="Commission %"><input type="number" min="0" max="100" step="0.01" className={inputCls} value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} placeholder="e.g. 2" data-testid="assign-pct" /></Field>}
      </div>
      {info && <p className="text-xs text-stone-500 mb-2">{info}</p>}
      <p className="text-xs text-stone-500 mb-3">
        The commission is worked out as order value × % as soon as the customer agrees to the order agreement{order ? <> (this order's agreement: <b>{order.agreement_status || "Not sent"}</b>)</> : null}. The Admin sets the commission % (on the lead or here); until then no commission is calculated. The Sales Manager can assign himself.
      </p>
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Assign"}</Btn></div>
    </Modal>
  );
}
