import { useEffect, useState } from "react";
import { Plus, Trash2, Pencil, Wrench, ArrowRightLeft, Undo2, CheckCircle2, AlertTriangle, CalendarClock } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, inputCls, Btn, SearchBox, matchQ } from "./ui";
import { fmtMoney } from "../lib/helpers";
import FabricMerge from "./FabricMerge";

const MODELS = ["JUKI", "ZOJE", "JIN", "JACK", "KANSAI", "OTHER"];
const CONDITIONS = ["Working", "Needs service", "Under repair", "Not working"];
const ITEM_CATEGORIES = ["Thread", "Elastic", "Accessory", "Other"]; // collars and cuffs now have their own module (Collar & Cuffs tab)
const COND_COLORS = {
  Working: "bg-emerald-100 text-emerald-800",
  "Needs service": "bg-amber-100 text-amber-800",
  "Under repair": "bg-orange-100 text-orange-800",
  "Not working": "bg-rose-100 text-rose-800",
};

// Spare-part / purchase tracking opens up when a machine is down
const NEEDS_PARTS = ["Under repair", "Not working"];

const SUBTABS = [
  { id: "machines", label: "Machines", table: "inventory_machines" },
  { id: "fabric", label: "Fabric", table: "inventory_fabric" },
  { id: "items", label: "Threads, Elastic & Accessories", table: "inventory_items" },
];

const fmt = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function Inventory({ profile }) {
  const canEdit = ["admin", "hr"].includes(profile?.role); // GM / PM / TL view only
  const [sub, setSub] = useState("machines");
  const [rows, setRows] = useState({ machines: [], fabric: [], items: [] });
  const [ff, setFf] = useState({ q: "", color: "", supplier: "", inStock: true }); // fabric filters
  const [usage, setUsage] = useState([]);
  const [iq, setIq] = useState("");
  const [parts, setParts] = useState([]);
  const [partsFor, setPartsFor] = useState(null);
  const [orderNames, setOrderNames] = useState({});
  const [modal, setModal] = useState(null); // { kind, row }
  const [issueItem, setIssueItem] = useState(null);
  const [issued, setIssued] = useState([]);
  const [liveOrders, setLiveOrders] = useState([]);
  const canIssue = ["admin", "hr", "gm", "pm", "tl", "cutting_master"].includes(profile?.role); // issuing stock to an order is not editing the stock records

  const load = async () => {
    const [m, f, i] = await Promise.all(
      SUBTABS.map((t) => supabase.from(t.table).select("*").order("created_at", { ascending: false }))
    );
    const [{ data: u }, { data: sp }, { data: ord }, { data: iss }] = await Promise.all([
      supabase.from("fabric_usage").select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("inventory_spare_parts").select("*").order("created_at", { ascending: false }),
      supabase.from("orders").select("id, order_number, customer_name, status"),
      supabase.from("order_material_usage").select("*").order("created_at", { ascending: false }).limit(60),
    ]);
    setIssued(iss || []);
    setLiveOrders((ord || []).filter((o) => !["Completed", "Shipped", "Rejected by Customer"].includes(o.status)));
    setUsage(u || []);
    setParts(sp || []);
    setOrderNames(Object.fromEntries((ord || []).map((o) => [o.id, o.order_number])));
    const err = m.error || f.error || i.error;
    if (err) console.error("Inventory load failed:", err.message);
    setRows({ machines: m.data || [], fabric: f.data || [], items: i.data || [] });
  };

  useEffect(() => {
    load();
    const ch = supabase.channel("inventory-changes");
    [...SUBTABS.map((t) => t.table), "fabric_usage", "inventory_spare_parts", "order_material_usage"].forEach((tbl) =>
      ch.on("postgres_changes", { event: "*", schema: "public", table: tbl }, load)
    );
    ch.subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const remove = async (tab, id) => {
    if (!window.confirm("Delete this entry?")) return;
    const { error } = await supabase.from(SUBTABS.find((t) => t.id === tab).table).delete().eq("id", id);
    if (error) alert(`Couldn't delete:\n${error.message}`);
    load();
  };

  const returnIssued = async (u) => {
    if (!window.confirm(`Return ${u.quantity} ${u.unit || ""} of ${u.item_name} to stock and remove it from the order's cost?`)) return;
    const { data, error } = await supabase.rpc("return_material_usage", { p_id: u.id });
    if (error || !data?.ok) alert(error?.message || data?.error || "Couldn't return");
    load();
  };

  const totalMachines = rows.machines.reduce((s, m) => s + (Number(m.quantity) || 0), 0);
  const fq = ff.q.trim().toLowerCase();
  // fabric that has been used up (stock reached zero) moves to Inventory -> History Logs
  // the cutting master only sees fabric that is actually available (no zero-stock rows)
  const cutterView = ["cutting_master", "cutting"].includes(profile?.role);
  const activeFabric = rows.fabric.filter((f) => !f.exhausted_at && (!cutterView || Number(f.stock_kg) > 0 || Number(f.stock_meters) > 0));
  const fabricShown = activeFabric.filter((f) =>
    (!ff.color || (f.color || "").trim() === ff.color) &&
    (!ff.supplier || (f.supplier || "").trim() === ff.supplier) &&
    (!fq || `${f.fabric_type} ${f.color || ""} ${f.supplier || ""} ${f.weight_gsm || ""}`.toLowerCase().includes(fq)));
  const totalKg = activeFabric.reduce((s, f) => s + (Number(f.stock_kg) || 0), 0);
  const totalM = activeFabric.reduce((s, f) => s + (Number(f.stock_meters) || 0), 0);

  const actions = (tab, row) =>
    canEdit && (
      <td className="px-3 py-2 text-right whitespace-nowrap">
        <button onClick={() => setModal({ kind: tab, row })} className="text-stone-400 hover:text-indigo-600 mr-2" title="Edit"><Pencil size={14} /></button>
        <button onClick={() => remove(tab, row.id)} className="text-stone-400 hover:text-rose-600" title="Delete"><Trash2 size={14} /></button>
      </td>
    );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">Inventory</h2>
        {canEdit && (
          <Btn onClick={() => setModal({ kind: sub, row: null })}>
            <Plus size={15} /> Add {sub === "machines" ? "machine" : sub === "fabric" ? "fabric" : "item"}
          </Btn>
        )}
      </div>

      <div className="subtab-bar">
        {SUBTABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setSub(t.id)}
            className={`subtab ${sub === t.id ? "subtab-active" : ""}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {sub === "machines" && (
        <>
          <MachineService machinesKey={rows.machines.length + ":" + rows.machines.reduce((t, m) => t + (Number(m.quantity) || 0), 0)} />
          <p className="text-xs text-stone-500">{totalMachines} machines across {rows.machines.length} entries</p>
          <SearchBox value={iq} onChange={setIq} placeholder="Search machine, brand, condition…" className="max-w-xl mb-3" />
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
                <tr>
                  <th className="text-left px-3 py-2.5">Model</th>
                  <th className="text-left px-3 py-2.5">Type</th>
                  <th className="text-right px-3 py-2.5">Qty</th>
                  <th className="text-left px-3 py-2.5">Condition</th>
                  <th className="text-left px-3 py-2.5">Purchased</th>
                  <th className="text-left px-3 py-2.5">Vendor</th>
                  <th className="text-right px-3 py-2.5">Price</th>
                  <th className="text-left px-3 py-2.5">Last service</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.machines.filter((m) => matchQ(iq, m)).map((m) => (
                  <tr key={m.id} className="hover:bg-stone-50">
                    <td className="px-3 py-2 font-medium">{m.model === "OTHER" ? m.model_other || "Other" : m.model}</td>
                    <td className="px-3 py-2">{m.machine_type}</td>
                    <td className="px-3 py-2 text-right font-mono">{m.quantity}</td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${COND_COLORS[m.working_condition] || "bg-stone-100"}`}>{m.working_condition}</span>
                      {NEEDS_PARTS.includes(m.working_condition) && (
                        <button onClick={() => setPartsFor(m)} className="ml-2 inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline">
                          <Wrench size={12} /> Spare parts ({parts.filter((p) => p.machine_id === m.id).length})
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2">{fmt(m.purchase_date)}</td>
                    <td className="px-3 py-2">{m.supplier || <span className="text-stone-300">—</span>}</td>
                    <td className="px-3 py-2 text-right font-mono">{m.unit_price ? <>{fmtMoney(m.unit_price)}<div className="text-[10px] text-stone-400 font-sans">each</div></> : m.purchase_amount ? fmtMoney(m.purchase_amount) : <span className="text-stone-300">—</span>}</td>
                    <td className="px-3 py-2">{fmt(m.last_service_date)}</td>
                    {actions("machines", m)}
                  </tr>
                ))}
                {rows.machines.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-stone-400">No machines added yet.</td></tr>}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {sub === "fabric" && (
        <>
          <FabricMerge profile={profile} onChanged={load} />
          {(() => {
            const colors = [...new Set(activeFabric.map((f) => (f.color || "").trim()).filter(Boolean))].sort();
            const suppliers = [...new Set(activeFabric.map((f) => (f.supplier || "").trim()).filter(Boolean))].sort();
            return (
              <div className="flex flex-wrap items-center gap-2" data-testid="fabric-filters">
                <input className={inputCls + " w-auto min-w-[12rem]"} placeholder="Search fabric, colour, supplier…" value={ff.q} onChange={(e) => setFf({ ...ff, q: e.target.value })} aria-label="Search fabric" />
                <select className={inputCls + " w-auto"} value={ff.color} onChange={(e) => setFf({ ...ff, color: e.target.value })} aria-label="Colour">
                  <option value="">All colours</option>
                  {colors.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select className={inputCls + " w-auto"} value={ff.supplier} onChange={(e) => setFf({ ...ff, supplier: e.target.value })} aria-label="Supplier">
                  <option value="">All suppliers</option>
                  {suppliers.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <span className="text-xs text-stone-400">Fully used fabric moves to <b>History Logs</b>.</span>
                {(ff.q || ff.color || ff.supplier) && <button className="text-xs text-indigo-700 hover:underline" onClick={() => setFf({ q: "", color: "", supplier: "", inStock: true })}>Reset</button>}
              </div>
            );
          })()}
          <p className="text-xs text-stone-500" data-testid="fabric-count">Showing {fabricShown.length} of {activeFabric.length} fabrics · available in the list: {fabricShown.reduce((t, f) => t + (Number(f.stock_kg) || 0), 0).toFixed(1)} kg · {fabricShown.reduce((t, f) => t + (Number(f.stock_meters) || 0), 0).toFixed(1)} m <span className="text-stone-400">(all stock: {totalKg.toFixed(1)} kg · {totalM.toFixed(1)} m)</span></p>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
                <tr>
                  <th className="text-left px-3 py-2.5">Fabric type</th>
                  <th className="text-left px-3 py-2.5">Color</th>
                  <th className="text-right px-3 py-2.5">Weight (GSM)</th>
                  <th className="text-right px-3 py-2.5">Available (kg)</th>
                  <th className="text-right px-3 py-2.5">Available (m)</th>
                  <th className="text-right px-3 py-2.5">₹ / kg</th>
                  <th className="text-right px-3 py-2.5">₹ / m</th>
                  <th className="text-left px-3 py-2.5">Supplier</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {fabricShown.map((f) => (
                  <tr key={f.id} className="hover:bg-stone-50">
                    <td className="px-3 py-2 font-medium">{f.fabric_type}</td>
                    <td className="px-3 py-2">{f.color || "—"}</td>
                    <td className="px-3 py-2 text-right font-mono">{f.weight_gsm ?? "—"}</td>
                    <td className="px-3 py-2 text-right font-mono">{f.stock_kg ?? 0}</td>
                    <td className="px-3 py-2 text-right font-mono">{f.stock_meters ?? 0}</td>
                    <td className="px-3 py-2 text-right font-mono">{f.price_per_kg ? fmtMoney(f.price_per_kg) : <span className="text-amber-600 text-xs">not set</span>}</td>
                    <td className="px-3 py-2 text-right font-mono">{f.price_per_meter ? fmtMoney(f.price_per_meter) : <span className="text-stone-300">—</span>}</td>
                    <td className="px-3 py-2">{f.supplier || "—"}</td>
                    {actions("fabric", f)}
                  </tr>
                ))}
                {fabricShown.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-stone-400">{activeFabric.length === 0 ? "No fabric in stock." : "No fabric matches these filters."}</td></tr>}
              </tbody>
            </table>
          </Card>
          <div>
            <h3 className="font-semibold text-sm mb-2">Fabric used in cutting</h3>
            <p className="text-xs text-stone-500 mb-2">Logged automatically when the Cutting Master submits cutting. Each entry has already been deducted from the available stock above.</p>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
                  <tr>
                    <th className="text-left px-3 py-2.5">Date</th>
                    <th className="text-left px-3 py-2.5">Order</th>
                    <th className="text-left px-3 py-2.5">Fabric</th>
                    <th className="text-right px-3 py-2.5">kg</th>
                    <th className="text-right px-3 py-2.5">m</th>
                    <th className="text-left px-3 py-2.5">By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {usage.filter((u) => matchQ(ff.q, u, orderNames[u.order_id], rows.fabric.find((x) => x.id === u.fabric_id))).map((u) => {
                    const fab = rows.fabric.find((x) => x.id === u.fabric_id);
                    return (
                      <tr key={u.id} className={u.restored ? "text-stone-400 line-through" : ""}>
                        <td className="px-3 py-2">{new Date(u.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                        <td className="px-3 py-2">{orderNames[u.order_id] || "—"}</td>
                        <td className="px-3 py-2">{fab ? `${fab.fabric_type}${fab.color ? ` · ${fab.color}` : ""}` : "—"}{u.part ? <span className="text-xs text-stone-400"> · {u.part}</span> : null}</td>
                        <td className="px-3 py-2 text-right font-mono">{u.kg_used}</td>
                        <td className="px-3 py-2 text-right font-mono">{u.meters_used}</td>
                        <td className="px-3 py-2">{u.used_by || "—"}</td>
                      </tr>
                    );
                  })}
                  {usage.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-stone-400">No fabric used yet.</td></tr>}
                </tbody>
              </table>
            </Card>
            <p className="text-[11px] text-stone-400 mt-1">Struck-through rows were returned to stock because the cutting entry was rejected.</p>
          </div>
        </>
      )}

      {sub === "items" && (<>
        <SearchBox value={iq} onChange={setIq} placeholder="Search items, issued entries, order…" className="max-w-xl" />
        <p className="text-xs text-stone-500">Issue thread, elastic, buttons and other trims to an order as they are used. Stock reduces automatically and the cost is charged to that order (Actual cost).</p>
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
              <tr>
                <th className="text-left px-3 py-2.5">Category</th>
                <th className="text-left px-3 py-2.5">Item</th>
                <th className="text-left px-3 py-2.5">Size</th>
                <th className="text-right px-3 py-2.5">Quantity</th>
                <th className="text-left px-3 py-2.5">Unit</th>
                <th className="text-right px-3 py-2.5">₹ / unit</th>
                <th className="text-left px-3 py-2.5">Vendor</th>
                <th className="text-left px-3 py-2.5">Notes</th>
                {(canEdit || canIssue) && <th />}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.items.filter((i) => matchQ(iq, i)).map((i) => (
                <tr key={i.id} className="hover:bg-stone-50">
                  <td className="px-3 py-2">{i.category}</td>
                  <td className="px-3 py-2 font-medium">{i.name}</td>
                  <td className="px-3 py-2">{i.size || <span className="text-stone-300">—</span>}</td>
                  <td className="px-3 py-2 text-right font-mono">{i.quantity}</td>
                  <td className="px-3 py-2">{i.unit}</td>
                  <td className="px-3 py-2 text-right font-mono">{i.unit_price ? fmtMoney(i.unit_price) : <span className="text-amber-600 text-xs">not set</span>}</td>
                  <td className="px-3 py-2">{i.supplier || <span className="text-stone-300">—</span>}{i.last_purchase_amount ? <div className="text-[10px] text-stone-400">last bought {fmtMoney(i.last_purchase_amount)}{i.last_purchase_date ? ` · ${fmt(i.last_purchase_date)}` : ""}</div> : null}</td>
                  <td className="px-3 py-2 text-stone-500">{i.notes || "—"}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {canIssue && <button onClick={() => setIssueItem(i)} className="text-xs text-indigo-700 hover:underline mr-3 inline-flex items-center gap-1"><ArrowRightLeft size={12} /> Issue to order</button>}
                    {canEdit && (<>
                      <button onClick={() => setModal({ kind: "items", row: i })} className="text-stone-400 hover:text-indigo-600 mr-2" title="Edit"><Pencil size={14} /></button>
                      <button onClick={() => remove("items", i.id)} className="text-stone-400 hover:text-rose-600" title="Delete"><Trash2 size={14} /></button>
                    </>)}
                  </td>
                </tr>
              ))}
              {rows.items.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-stone-400">No items added yet.</td></tr>}
            </tbody>
          </table>
        </Card>
        <div>
          <h3 className="font-semibold text-sm mb-2">Issued to orders</h3>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
                <tr><th className="text-left px-3 py-2.5">Date</th><th className="text-left px-3 py-2.5">Order</th><th className="text-left px-3 py-2.5">Item</th><th className="text-right px-3 py-2.5">Qty</th><th className="text-left px-3 py-2.5">By</th>{canIssue && <th />}</tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {issued.filter((u) => matchQ(iq, u, orderNames[u.order_id])).map((u) => (
                  <tr key={u.id} className={u.returned ? "text-stone-400 line-through" : ""}>
                    <td className="px-3 py-2">{u.used_on}</td>
                    <td className="px-3 py-2">{orderNames[u.order_id] || "—"}</td>
                    <td className="px-3 py-2">{u.item_name}</td>
                    <td className="px-3 py-2 text-right font-mono">{u.quantity} {u.unit}</td>
                    <td className="px-3 py-2">{u.used_by || "—"}</td>
                    {canIssue && <td className="px-3 py-2 text-right">{!u.returned && <button title="Return to stock" onClick={() => returnIssued(u)} className="text-stone-400 hover:text-indigo-700"><Undo2 size={14} /></button>}</td>}
                  </tr>
                ))}
                {issued.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-stone-400">Nothing issued yet.</td></tr>}
              </tbody>
            </table>
          </Card>
        </div>
      </>)}

      {issueItem && <IssueModal item={issueItem} orders={liveOrders} onClose={() => setIssueItem(null)} onDone={load} />}
      {partsFor && <SparePartsModal machine={partsFor} parts={parts.filter((p) => p.machine_id === partsFor.id)} canEdit={canEdit} onClose={() => setPartsFor(null)} onSaved={load} />}
      {modal && <InventoryModal kind={modal.kind} row={modal.row} onClose={() => setModal(null)} onSaved={load} />}
    </div>
  );
}

function InventoryModal({ kind, row, onClose, onSaved }) {
  const table = SUBTABS.find((t) => t.id === kind).table;
  const defaults = {
    machines: { model: "JUKI", model_other: "", machine_type: "", quantity: 1, working_condition: "Working", purchase_date: "", last_service_date: "", supplier: "", unit_price: "", notes: "" },
    fabric: { fabric_type: "", color: "", weight_gsm: "", stock_kg: "", stock_meters: "", price_per_kg: "", price_per_meter: "", supplier: "", notes: "" },
    items: { category: "Thread", name: "", size: "", quantity: "", unit: "pcs", unit_price: "", supplier: "", notes: "" },
  }[kind];
  const [f, setF] = useState({ ...defaults, ...(row || {}) });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    const payload = { ...f };
    delete payload.id;
    delete payload.created_at;
    // empty strings -> null for date/number/optional columns
    Object.keys(payload).forEach((k) => {
      if (payload[k] === "") payload[k] = null;
    });
    if (kind === "machines") {
      payload.quantity = Number(payload.quantity) || 0;
      if (payload.unit_price !== null) payload.unit_price = Number(payload.unit_price);
      if (payload.purchase_amount != null) payload.purchase_amount = Number(payload.purchase_amount);
      if (payload.model !== "OTHER") payload.model_other = null;
    }
    if (kind === "fabric") {
      ["weight_gsm", "stock_kg", "stock_meters", "price_per_kg", "price_per_meter"].forEach((k) => {
        if (payload[k] !== null) payload[k] = Number(payload[k]);
      });
    }
    if (kind === "items") { payload.quantity = Number(payload.quantity) || 0; if (payload.unit_price !== null) payload.unit_price = Number(payload.unit_price); }

    const { error } = row
      ? await supabase.from(table).update(payload).eq("id", row.id)
      : await supabase.from(table).insert(payload);
    setSaving(false);
    if (error) {
      alert(`Couldn't save:\n${error.message}`);
      return;
    }
    onSaved();
    onClose();
  };

  const title = `${row ? "Edit" : "Add"} ${kind === "machines" ? "machine" : kind === "fabric" ? "fabric" : "item"}`;

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save}>
        {kind === "machines" && (
          <>
            <Field label="Model">
              <select className={inputCls} value={f.model} onChange={set("model")}>
                {MODELS.map((m) => <option key={m} value={m}>{m === "OTHER" ? "Other" : m}</option>)}
              </select>
            </Field>
            {f.model === "OTHER" && (
              <Field label="Model name">
                <input required className={inputCls} value={f.model_other || ""} onChange={set("model_other")} />
              </Field>
            )}
            <Field label="Type">
              <input required className={inputCls} placeholder="e.g. Single needle lockstitch, Overlock, Flatlock" value={f.machine_type} onChange={set("machine_type")} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quantity">
                <input type="number" min="0" required className={inputCls} value={f.quantity} onChange={set("quantity")} />
              </Field>
              <Field label="Working condition">
                <select className={inputCls} value={f.working_condition} onChange={set("working_condition")}>
                  {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Date of purchase">
                <input type="date" className={inputCls} value={f.purchase_date || ""} onChange={set("purchase_date")} />
              </Field>
              <Field label="Recent service date">
                <input type="date" className={inputCls} value={f.last_service_date || ""} onChange={set("last_service_date")} />
              </Field>
              <Field label="Vendor"><input className={inputCls} value={f.supplier || ""} onChange={set("supplier")} /></Field>
              <Field label="Price per machine (₹)"><input type="number" min="0" step="any" className={inputCls} value={f.unit_price ?? ""} onChange={set("unit_price")} /></Field>
            </div>
          </>
        )}

        {kind === "fabric" && (
          <>
            <Field label="Fabric type">
              <input required className={inputCls} placeholder="e.g. Single jersey, Cotton poplin" value={f.fabric_type} onChange={set("fabric_type")} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Color">
                <input className={inputCls} value={f.color || ""} onChange={set("color")} />
              </Field>
              <Field label="Fabric weight (GSM)">
                <input type="number" min="0" step="any" className={inputCls} value={f.weight_gsm ?? ""} onChange={set("weight_gsm")} />
              </Field>
              <Field label="Stock (kg)">
                <input type="number" min="0" step="any" className={inputCls} value={f.stock_kg ?? ""} onChange={set("stock_kg")} />
              </Field>
              <Field label="Stock (meters)">
                <input type="number" min="0" step="any" className={inputCls} value={f.stock_meters ?? ""} onChange={set("stock_meters")} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Price per kg (₹)">
                <input type="number" min="0" step="any" className={inputCls} value={f.price_per_kg ?? ""} onChange={set("price_per_kg")} />
              </Field>
              <Field label="Price per metre (₹)">
                <input type="number" min="0" step="any" className={inputCls} value={f.price_per_meter ?? ""} onChange={set("price_per_meter")} />
              </Field>
            </div>
            <p className="text-[11px] text-stone-400 -mt-1 mb-3">Used to cost the fabric an order consumes. Set automatically (weighted average) when fabric is received from a purchase request.</p>
            <Field label="Supplier">
              <input className={inputCls} value={f.supplier || ""} onChange={set("supplier")} />
            </Field>
          </>
        )}

        {kind === "items" && (
          <>
            <Field label="Category">
              <select className={inputCls} value={f.category} onChange={set("category")}>
                {(ITEM_CATEGORIES.includes(f.category) || !f.category ? ITEM_CATEGORIES : [...ITEM_CATEGORIES, f.category]).map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Item name">
              <input required className={inputCls} placeholder="e.g. Polyester thread 40s white, 20mm elastic" value={f.name} onChange={set("name")} />
            </Field>
            <Field label={f.category === "Collar & Cuffs" ? "Collar size (required)" : f.category === "Elastic" ? "Width / size" : "Size"}>
              <input required={f.category === "Collar & Cuffs"} className={inputCls} placeholder={f.category === "Collar & Cuffs" ? "e.g. 7 in, or S / M / L / XL" : f.category === "Elastic" ? "e.g. 20 mm" : "e.g. 40s, 5000 m"} value={f.size || ""} onChange={set("size")} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quantity">
                <input type="number" min="0" step="any" required className={inputCls} value={f.quantity} onChange={set("quantity")} />
              </Field>
              <Field label="Unit">
                <input className={inputCls} value={f.unit || ""} onChange={set("unit")} placeholder="pcs, cones, rolls, m" />
              </Field>
              <Field label="Price per unit (₹)">
                <input type="number" min="0" step="any" className={inputCls} value={f.unit_price ?? ""} onChange={set("unit_price")} />
              </Field>
              <Field label="Vendor">
                <input className={inputCls} value={f.supplier || ""} onChange={set("supplier")} />
              </Field>
            </div>
          </>
        )}

        <Field label="Notes">
          <input className={inputCls} value={f.notes || ""} onChange={set("notes")} />
        </Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function SparePartsModal({ machine, parts, canEdit, onClose, onSaved }) {
  const blank = { part_name: "", quantity: 1, status: "Needed", supplier: "", amount: "", purchase_date: "", notes: "" };
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const name = machine.model === "OTHER" ? machine.model_other || "Other" : machine.model;

  const add = async (e) => {
    e.preventDefault();
    setSaving(true);
    const { error } = await supabase.from("inventory_spare_parts").insert({
      machine_id: machine.id,
      part_name: f.part_name,
      quantity: Number(f.quantity) || 1,
      status: f.status,
      supplier: f.supplier || null,
      amount: f.amount === "" ? null : Number(f.amount),
      purchase_date: f.purchase_date || null,
      notes: f.notes || null,
    });
    setSaving(false);
    if (error) return alert(`Couldn't save:\n${error.message}`);
    setF(blank);
    onSaved();
  };

  const setStatus = async (id, status) => {
    const patch = { status };
    if (status === "Purchased") patch.purchase_date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const { error } = await supabase.from("inventory_spare_parts").update(patch).eq("id", id);
    if (error) alert(error.message);
    onSaved();
  };

  const del = async (id) => {
    if (!window.confirm("Delete this spare part entry?")) return;
    await supabase.from("inventory_spare_parts").delete().eq("id", id);
    onSaved();
  };

  const total = parts.reduce((t, p) => t + (Number(p.amount) || 0), 0);

  return (
    <Modal title={`Spare parts — ${name} ${machine.machine_type} (${machine.working_condition})`} onClose={onClose}>
      <div className="space-y-1.5 mb-3 max-h-64 overflow-y-auto">
        {parts.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-2 bg-stone-50 rounded-lg px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium truncate">{p.part_name} <span className="text-stone-400 font-normal">× {p.quantity}</span></div>
              <div className="text-xs text-stone-500">
                {[p.supplier, p.amount != null ? `₹${p.amount}` : null, p.purchase_date ? fmt(p.purchase_date) : null].filter(Boolean).join(" · ") || "No purchase details yet"}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {canEdit ? (
                <select className="text-xs border border-stone-300 rounded px-1.5 py-1" value={p.status} onChange={(e) => setStatus(p.id, e.target.value)}>
                  {["Needed", "Ordered", "Purchased"].map((s) => <option key={s}>{s}</option>)}
                </select>
              ) : (
                <span className="text-xs">{p.status}</span>
              )}
              {canEdit && <button onClick={() => del(p.id)} className="text-stone-400 hover:text-rose-600"><Trash2 size={13} /></button>}
            </div>
          </div>
        ))}
        {parts.length === 0 && <p className="text-xs text-stone-400 py-3 text-center">No spare parts recorded for this machine.</p>}
      </div>
      {parts.length > 0 && <p className="text-xs text-stone-500 mb-3">Total spare-part cost: ₹{total.toLocaleString("en-IN")}</p>}

      {canEdit && (
        <form onSubmit={add} className="border-t border-stone-100 pt-3">
          <div className="text-xs font-semibold text-stone-600 uppercase mb-2">Add spare part / purchase</div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Part name"><input required className={inputCls} value={f.part_name} onChange={set("part_name")} placeholder="e.g. Motor, Needle bar" /></Field>
            <Field label="Quantity"><input type="number" min="1" className={inputCls} value={f.quantity} onChange={set("quantity")} /></Field>
            <Field label="Status">
              <select className={inputCls} value={f.status} onChange={set("status")}>{["Needed", "Ordered", "Purchased"].map((s) => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Supplier"><input className={inputCls} value={f.supplier} onChange={set("supplier")} /></Field>
            <Field label="Amount (₹)"><input type="number" min="0" className={inputCls} value={f.amount} onChange={set("amount")} /></Field>
            <Field label="Purchase date"><input type="date" className={inputCls} value={f.purchase_date} onChange={set("purchase_date")} /></Field>
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <Btn variant="ghost" onClick={onClose}>Close</Btn>
            <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Add part"}</Btn>
          </div>
        </form>
      )}
      {!canEdit && <div className="flex justify-end mt-2"><Btn variant="ghost" onClick={onClose}>Close</Btn></div>}
    </Modal>
  );
}


function IssueModal({ item, orders, onClose, onDone }) {
  const [orderId, setOrderId] = useState("");
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!orderId) return setError("Choose the order.");
    if (!(Number(qty) > 0)) return setError("Enter the quantity used.");
    setSaving(true);
    const { data, error: err } = await supabase.rpc("issue_material_to_order", { p_order: orderId, p_item: item.id, p_qty: Number(qty), p_notes: notes });
    setSaving(false);
    if (err || !data?.ok) return setError(err?.message || data?.error || "Couldn't issue");
    onDone();
    onClose();
  };
  return (
    <Modal title={`Issue to order — ${item.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="text-sm text-stone-600 mb-3">In stock: <b>{item.quantity} {item.unit}</b>{item.unit_price ? <> · ₹{item.unit_price} per {item.unit}</> : <span className="text-amber-700"> · no price set, so it will cost ₹0 until a price is added</span>}</p>
        <Field label="Order">
          <select className={inputCls} value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            <option value="">— select —</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
          </select>
        </Field>
        <Field label={`Quantity used (${item.unit || "units"})`}>
          <input type="number" min="0" step="any" className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Notes (optional)"><input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {error && <p className="text-xs text-rose-600 mb-2">{error}</p>}
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Issuing…" : "Issue"}</Btn>
        </div>
      </form>
    </Modal>
  );
}


// Monthly machine service: due between the 25th and the 1st. Red until every machine is serviced; the mechanic marks each machine entry done.
function MachineService({ machinesKey }) {
  const [st, setSt] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState({});
  const load = async () => {
    const { data, error } = await supabase.rpc("machine_service_status");
    if (error) { console.error("machine_service_status:", error.message); return setSt({ missing: true }); }
    setSt(data);
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("machine-services").on("postgres_changes", { event: "*", schema: "public", table: "machine_services" }, load).subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machinesKey]);
  if (!st) return null;
  if (st.missing) return <p className="text-xs text-amber-700">Monthly machine service needs migration_99.sql to be run.</p>;

  const mark = async (m, count) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("machine_service_mark", { p_machine: m.machine_id, p_count: count, p_note: null });
    setBusy(false);
    if (error || !data?.ok) return alert(error?.message || data?.error || "Couldn't save");
    load();
  };
  const markAllPending = async () => {
    if (!confirm(`Mark every machine as serviced for ${st.month_label}?`)) return;
    setBusy(true);
    for (const m of st.machines.filter((x) => x.serviced < x.quantity)) await supabase.rpc("machine_service_mark", { p_machine: m.machine_id, p_count: null, p_note: null });
    setBusy(false);
    load();
  };

  const done = st.pending === 0;
  const hot = !done && (st.state === "window" || st.state === "overdue");
  const tone = done ? "border-emerald-200 bg-emerald-50 text-emerald-900" : hot ? "border-red-300 bg-red-600 text-white" : "border-stone-200 bg-stone-50 text-stone-700";
  const Icon = done ? CheckCircle2 : hot ? AlertTriangle : CalendarClock;
  const dl = Number(st.days_left);
  const headline = done
    ? `${st.month_label} machine service complete — all ${st.total} machines serviced.`
    : st.state === "overdue"
      ? `OVERDUE: ${st.month_label} machine service not finished — ${st.pending} of ${st.total} machines still pending.`
      : st.state === "window"
        ? `Machine service due for ${st.month_label}: ${st.pending} of ${st.total} machines pending — ${dl <= 0 ? "LAST DAY (1st)" : `${dl} day${dl === 1 ? "" : "s"} left (deadline 1st)`}.`
        : `${st.month_label} machine service: ${st.done} of ${st.total} done. Service window opens on the 25th (${st.days_to_window} day${st.days_to_window === 1 ? "" : "s"} to go).`;

  return (
    <div className={`rounded-lg border px-3 py-2.5 ${tone}`} data-testid="machine-service" data-state={done ? "done" : st.state}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-sm font-medium"><Icon size={16} className={hot ? "animate-pulse" : ""} /> {headline}</div>
        <button onClick={() => setOpen(!open)} className={`text-xs underline font-medium ${hot ? "text-white" : ""}`}>{open ? "Hide machines" : "Service checklist"}</button>
      </div>
      {open && (
        <div className="mt-2 rounded-md bg-white text-stone-800 p-2 space-y-1">
          <div className="flex items-center justify-between text-xs text-stone-500 pb-1">
            <span>Each machine entry must be serviced by the mechanic and marked complete.</span>
            {!done && <button disabled={busy} onClick={markAllPending} className="text-indigo-700 font-medium hover:underline">Mark all serviced</button>}
          </div>
          {st.machines.map((m) => {
            const full = m.serviced >= m.quantity;
            const c = counts[m.machine_id] ?? (m.quantity - m.serviced);
            return (
              <div key={m.machine_id} className="flex items-center justify-between gap-2 text-sm border-t border-stone-100 pt-1">
                <div>
                  <span className="font-medium">{m.model}</span> {m.machine_type} <span className="text-xs text-stone-400">× {m.quantity}</span>
                  {m.quantity > 1 && <span className="text-xs text-stone-500 ml-2">{m.serviced} of {m.quantity} serviced</span>}
                  {full && m.by && <span className="text-xs text-emerald-700 ml-2">✓ {m.by}</span>}
                </div>
                {full ? (
                  <button disabled={busy} onClick={() => mark(m, 0)} className="text-xs text-stone-400 hover:text-rose-600" title="Undo">Undo</button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {m.quantity - m.serviced > 1 && (
                      <input type="number" min="1" max={m.quantity - m.serviced} value={c} onChange={(e) => setCounts({ ...counts, [m.machine_id]: e.target.value })} className="w-14 border border-stone-300 rounded px-1.5 py-0.5 text-xs" aria-label="Machines serviced" />
                    )}
                    <button disabled={busy} data-testid="service-done" onClick={() => mark(m, Math.min(m.quantity, m.serviced + (Number(c) || 1)))} className="inline-flex items-center gap-1 text-xs font-medium rounded-lg px-2.5 py-1 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"><CheckCircle2 size={12} /> Service completed</button>
                  </div>
                )}
              </div>
            );
          })}
          {st.machines.length === 0 && <p className="text-xs text-stone-400">No machines added yet.</p>}
        </div>
      )}
    </div>
  );
}
