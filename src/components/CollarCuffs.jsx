import { Fragment, useEffect, useMemo, useState } from "react";
import { Plus, Minus, Trash2, Link2, Undo2, ChevronDown, ChevronRight } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, inputCls, Btn, SearchBox, matchQ, StatCard } from "./ui";
import { COLOR_NAMES, hexFor } from "../lib/orderSpec";

const SIZES = Array.from({ length: 9 }, (_, i) => 12 + i); // 12 … 20
const WRITE_ROLES = ["admin", "hr", "gm", "pm", "cutting_master"];
const KINDS = [["collar", "Collars", "Collar"], ["cuff", "Cuffs", "Cuff"]];
const tipText = (r) => (r.tipping_type === "none" ? "No tipping" : `${r.tipping_type === "double" ? "Double" : "Single"} tipping — ${[r.tipping_color, r.tipping_type === "double" ? r.tipping_color2 : null].filter(Boolean).join(" + ") || "colour?"}`);
const Dot = ({ c }) => <span className="inline-block w-3.5 h-3.5 rounded-full border border-stone-300 align-middle mr-1.5" style={{ background: hexFor(c, "#e5e5e5") }} />;

export default function CollarCuffs({ profile }) {
  const canWrite = WRITE_ROLES.includes(profile?.role);
  const canDelete = ["admin", "hr"].includes(profile?.role);
  const [kind, setKind] = useState("collar");
  const [rows, setRows] = useState([]);
  const [allocs, setAllocs] = useState([]);
  const [orders, setOrders] = useState([]);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ q: "", size: "", tip: "", stock: "" });
  const [open, setOpen] = useState({});
  const [modal, setModal] = useState(null); // { type: 'add' } | { type: 'assign', item }

  const load = async () => {
    const [a, b, c] = await Promise.all([
      supabase.from("collar_cuff_items").select("*").order("size").order("color"),
      supabase.from("collar_cuff_allocations").select("*").order("created_at", { ascending: false }),
      supabase.from("orders").select("id, order_number, customer_name, status").order("order_date", { ascending: false }),
    ]);
    if (a.error) setErr(`${a.error.message} (run migration_77.sql first)`); else setErr("");
    setRows(a.data || []); setAllocs(b.data || []); setOrders(c.data || []);
  };
  useEffect(() => { load(); }, []);

  const ordLabel = (id) => { const o = orders.find((x) => x.id === id); return o ? `${o.order_number} — ${o.customer_name}` : "—"; };
  const mine = rows.filter((r) => r.kind === kind);
  const colours = [...new Set(mine.map((r) => r.color))];
  const shown = mine.filter((r) => matchQ(f.q, r.color, r.tipping_color, r.tipping_color2, r.supplier, r.notes, `size ${r.size}`)
    && (!f.size || String(r.size) === f.size) && (!f.tip || r.tipping_type === f.tip) && (!f.stock || (f.stock === "in" ? r.quantity > 0 : r.quantity === 0)));
  const assignedOf = (id) => allocs.filter((a) => a.item_id === id && a.status === "Assigned").reduce((t, a) => t + a.quantity, 0);
  const total = mine.reduce((t, r) => t + r.quantity, 0);
  const totalAssigned = mine.reduce((t, r) => t + assignedOf(r.id), 0);
  const label = KINDS.find((k) => k[0] === kind)[1];

  const adjust = async (r, d) => { const { data } = await supabase.rpc("collar_cuff_adjust", { p_id: r.id, p_delta: d }); if (!data?.ok) alert(data?.error || "Could not change stock"); load(); };
  const del = async (r) => { if (!window.confirm(`Delete this ${kind} line (size ${r.size}, ${r.color})? Its order assignments are deleted too.`)) return; const { data } = await supabase.rpc("collar_cuff_delete", { p_id: r.id }); if (!data?.ok) alert(data?.error || "Could not delete"); load(); };
  const release = async (a) => { if (!window.confirm("Release this assignment and put the pieces back in stock?")) return; const { data } = await supabase.rpc("collar_cuff_release", { p_alloc: a.id }); if (!data?.ok) alert(data?.error || "Could not release"); load(); };

  return (
    <div className="space-y-4">
      {err && <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{err}</div>}
      <div className="flex gap-2" role="tablist">
        {KINDS.map(([id, lbl]) => (
          <button key={id} role="tab" aria-selected={kind === id} onClick={() => { setKind(id); setF({ q: "", size: "", tip: "", stock: "" }); }} className={`px-4 py-2 rounded-lg text-sm font-medium border ${kind === id ? "bg-indigo-900 text-white border-indigo-900" : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"}`}>{lbl}</button>
        ))}
        {canWrite && <Btn className="ml-auto" onClick={() => setModal({ type: "add" })}><Plus size={14} className="inline mr-1" />Add {kind}</Btn>}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <StatCard label={`${label} in stock`} value={total} />
        <StatCard label="Assigned to orders" value={totalAssigned} />
        <StatCard label="Lines" value={mine.length} sub={`${colours.length} colour${colours.length === 1 ? "" : "s"}`} />
      </div>
      <Card className="p-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <SearchBox className="col-span-2 md:col-span-1" value={f.q} onChange={(v) => setF({ ...f, q: v })} placeholder="Search colour, tipping, supplier…" />
          <select className={inputCls} value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} aria-label="Size filter"><option value="">All sizes</option>{SIZES.map((z) => <option key={z} value={z}>Size {z}</option>)}</select>
          <select className={inputCls} value={f.tip} onChange={(e) => setF({ ...f, tip: e.target.value })} aria-label="Tipping filter"><option value="">Any tipping</option><option value="none">No tipping</option><option value="single">Single</option><option value="double">Double</option></select>
          <select className={inputCls} value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} aria-label="Stock filter"><option value="">All stock</option><option value="in">In stock</option><option value="out">Out of stock</option></select>
        </div>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="cc-table">
          <thead className="bg-stone-50 text-stone-500 text-xs uppercase"><tr>
            <th className="w-6"></th><th className="text-left px-3 py-2">Size</th><th className="text-left px-3 py-2">Colour</th><th className="text-left px-3 py-2">Tipping</th>
            <th className="text-right px-3 py-2">In stock</th><th className="text-right px-3 py-2">Assigned</th><th className="px-3 py-2"></th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {shown.map((r) => {
              const mineA = allocs.filter((a) => a.item_id === r.id && a.status === "Assigned");
              return (
                <Fragment key={r.id}>
                  <tr data-cc-row>
                    <td className="pl-2"><button className="text-stone-400" onClick={() => setOpen({ ...open, [r.id]: !open[r.id] })} aria-label="Show orders">{open[r.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                    <td className="px-3 py-2 font-mono font-semibold">{r.size}</td>
                    <td className="px-3 py-2"><Dot c={r.color} />{r.color}</td>
                    <td className="px-3 py-2 text-xs">{r.tipping_type !== "none" && <><Dot c={r.tipping_color} />{r.tipping_type === "double" && r.tipping_color2 && <Dot c={r.tipping_color2} />}</>}{tipText(r)}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{r.quantity}</td>
                    <td className="px-3 py-2 text-right font-mono text-stone-500">{assignedOf(r.id)}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {canWrite && <>
                        <button onClick={() => adjust(r, 10)} className="text-stone-400 hover:text-emerald-700 p-1" title="Add 10"><Plus size={14} /></button>
                        <button onClick={() => adjust(r, -1)} className="text-stone-400 hover:text-amber-700 p-1" title="Remove 1"><Minus size={14} /></button>
                        <button disabled={r.quantity <= 0} onClick={() => setModal({ type: "assign", item: r })} className="text-xs rounded-md border border-indigo-300 text-indigo-800 px-2 py-1 ml-1 hover:bg-indigo-50 disabled:opacity-40"><Link2 size={11} className="inline mr-1" />Assign to order</button>
                      </>}
                      {canDelete && <button onClick={() => del(r)} className="text-stone-400 hover:text-rose-700 p-1 ml-1" title="Delete"><Trash2 size={13} /></button>}
                    </td>
                  </tr>
                  {open[r.id] && <tr><td></td><td colSpan={6} className="px-3 pb-3 text-xs bg-stone-50/60">
                    {r.supplier && <div className="text-stone-500 mb-1">Supplier: {r.supplier}{r.rate ? ` · ₹${r.rate} each` : ""}{r.notes ? ` · ${r.notes}` : ""}</div>}
                    {mineA.length === 0 ? <span className="text-stone-400">Not assigned to any order.</span> : mineA.map((a) => (
                      <div key={a.id} className="flex items-center gap-2 py-0.5"><b>{a.quantity}</b> → {ordLabel(a.order_id)} <span className="text-stone-400">by {a.created_by}</span>
                        {canWrite && <button onClick={() => release(a)} className="text-indigo-700 hover:underline inline-flex items-center gap-0.5"><Undo2 size={11} />Release</button>}</div>
                    ))}
                  </td></tr>}
                </Fragment>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-stone-400">{mine.length === 0 ? `No ${kind}s added yet.` : "Nothing matches these filters."}</td></tr>}
          </tbody>
        </table>
      </Card>
      {modal?.type === "add" && <AddModal kind={kind} onClose={() => setModal(null)} onSaved={load} />}
      {modal?.type === "assign" && <AssignModal item={modal.item} orders={orders} onClose={() => setModal(null)} onSaved={load} />}
    </div>
  );
}

function ColorInput({ label, value, onChange, required }) {
  return <Field label={label}><input required={required} list="cc-colors" className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. White" aria-label={label} /></Field>;
}

function AddModal({ kind, onClose, onSaved }) {
  const [f, setF] = useState({ size: "14", color: "", tipping_type: "none", tip1: "", tip2: "", qty: "", rate: "", supplier: "", notes: "" });
  const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const submit = async (e) => {
    e.preventDefault(); setError(""); setSaving(true);
    const { data, error: er } = await supabase.rpc("collar_cuff_save", { p_kind: kind, p_size: Number(f.size), p_color: f.color, p_tipping_type: f.tipping_type, p_tip1: f.tipping_type === "none" ? "" : f.tip1, p_tip2: f.tipping_type === "double" ? f.tip2 : "", p_qty: Number(f.qty) || 0, p_rate: f.rate === "" ? null : Number(f.rate), p_supplier: f.supplier, p_notes: f.notes });
    setSaving(false);
    if (er || !data?.ok) return setError(er?.message || data?.error || "Could not save");
    onSaved(); onClose();
  };
  return (
    <Modal title={`Add ${kind}`} onClose={onClose}>
      <form onSubmit={submit}>
        <datalist id="cc-colors">{COLOR_NAMES.map((c) => <option key={c} value={c} />)}</datalist>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Size"><select className={inputCls} value={f.size} onChange={(e) => set("size")(e.target.value)} aria-label="Size">{SIZES.map((z) => <option key={z} value={z}>{z}</option>)}</select></Field>
          <ColorInput required label={`${kind === "collar" ? "Collar" : "Cuff"} colour`} value={f.color} onChange={set("color")} />
          <Field label="Tipping"><select className={inputCls} value={f.tipping_type} onChange={(e) => set("tipping_type")(e.target.value)} aria-label="Tipping type"><option value="none">No tipping</option><option value="single">Single stripe</option><option value="double">Double stripe</option></select></Field>
          <div />
          {f.tipping_type !== "none" && <ColorInput required label={f.tipping_type === "double" ? "Tipping colour 1" : "Tipping colour"} value={f.tip1} onChange={set("tip1")} />}
          {f.tipping_type === "double" && <ColorInput label="Tipping colour 2 (blank = same)" value={f.tip2} onChange={set("tip2")} />}
          <Field label="Quantity received"><input type="number" min="0" className={inputCls} value={f.qty} onChange={(e) => set("qty")(e.target.value)} aria-label="Quantity" /></Field>
          <Field label="Rate each (₹, optional)"><input type="number" min="0" step="any" className={inputCls} value={f.rate} onChange={(e) => set("rate")(e.target.value)} /></Field>
          <Field label="Supplier (optional)"><input className={inputCls} value={f.supplier} onChange={(e) => set("supplier")(e.target.value)} /></Field>
          <Field label="Notes (optional)"><input className={inputCls} value={f.notes} onChange={(e) => set("notes")(e.target.value)} /></Field>
        </div>
        <p className="text-[11px] text-stone-400 mb-2">Adding the same size, colour and tipping again adds to the existing line.</p>
        {error && <p className="text-xs text-rose-600 mb-2">{error}</p>}
        <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></div>
      </form>
    </Modal>
  );
}

function AssignModal({ item, orders, onClose, onSaved }) {
  const [oq, setOq] = useState(""); const [orderId, setOrderId] = useState(""); const [qty, setQty] = useState(""); const [note, setNote] = useState("");
  const [spec, setSpec] = useState(null); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const list = useMemo(() => orders.filter((o) => o.id === orderId || matchQ(oq, o.order_number, o.customer_name)), [orders, oq, orderId]);
  useEffect(() => { setSpec(null); if (!orderId) return; supabase.from("order_specs").select("spec").eq("order_id", orderId).maybeSingle().then(({ data }) => setSpec(data?.spec?.tshirt || null)); }, [orderId]);
  const submit = async (e) => {
    e.preventDefault(); setError("");
    if (!orderId) return setError("Choose the order.");
    if (!(Number(qty) > 0)) return setError("Enter the quantity.");
    setSaving(true);
    const { data, error: er } = await supabase.rpc("collar_cuff_assign", { p_item: item.id, p_order: orderId, p_qty: Math.floor(Number(qty)), p_note: note });
    setSaving(false);
    if (er || !data?.ok) return setError(er?.message || data?.error || "Could not assign");
    onSaved(); onClose();
  };
  const want = spec && (item.kind === "collar"
    ? `${spec.collar_color || "—"}${spec.tipping ? `, ${(spec.collar_tipping_type || spec.tipping_type) === "double" ? "double" : "single"} ${spec.tipping_color || ""} tipping` : ""}`
    : `${spec.cuff_color || spec.collar_color || "—"}${spec.tipping ? `, ${(spec.cuff_tipping_type || spec.tipping_type) === "double" ? "double" : "single"} ${spec.cuff_tipping_color || spec.tipping_color || ""} tipping` : ""}`);
  return (
    <Modal title={`Assign ${item.kind} to an order`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="text-sm text-stone-600 mb-3">Size <b>{item.size}</b> · {item.color} · {tipText(item)} · in stock <b>{item.quantity}</b></p>
        <Field label="Order">
          <SearchBox value={oq} onChange={setOq} placeholder="Search order number or customer…" className="mb-1" />
          <select required className={inputCls} value={orderId} onChange={(e) => setOrderId(e.target.value)} aria-label="Order">
            <option value="">— select order ({list.length}) —</option>
            {list.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
          </select>
        </Field>
        {want && <p className="text-xs bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 mb-3" data-testid="cc-spec-hint">Order spec asks for: <b>{want}</b></p>}
        <Field label={`Quantity (max ${item.quantity})`}><input type="number" min="1" max={item.quantity} className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Assign quantity" /></Field>
        <Field label="Note (optional)"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p className="text-xs text-rose-600 mb-2">{error}</p>}
        <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Assigning…" : "Assign"}</Btn></div>
      </form>
    </Modal>
  );
}
