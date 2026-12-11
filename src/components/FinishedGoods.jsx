import { useEffect, useMemo, useState } from "react";
import { Printer, Plus, Minus, PackageCheck, Download } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, inputCls, Btn, Modal } from "./ui";
import BarcodeView from "./BarcodeView";
import ScanBox from "./ScanBox";
import LabelPrintModal from "./LabelPrintModal";
import { itemSizes } from "../lib/garments";
import { sortSizes } from "../lib/measurements";
import { toPlain } from "./SizePlan";

const n0 = (v) => Math.round(Number(v) || 0);

// Dresses made per order, what has gone out, and the balance still in store. Scans move the count by 1 each.
export default function FinishedGoods() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("in"); // scan mode: in (made) | out (dispatched)
  const [log, setLog] = useState([]);
  const [msg, setMsg] = useState(null);
  const [last, setLast] = useState(null); // details of the most recent scan
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [labelLines, setLabelLines] = useState(null);
  const [pickFor, setPickFor] = useState(null);       // { order, item? } — choose which item to print barcodes for
  const [src, setSrc] = useState({ orders: [], cuts: [], plans: [], sizeLog: [] });

  const load = async () => {
    const { data, error: err } = await supabase.rpc("fg_items", { p_order: null });
    if (err) setError(err.message + " (run migration_64.sql)"); else setError("");
    setItems(Array.isArray(data) ? data : []);
    // sizes of each item: from the order (size details), the cutting plan and the cutting master's size-wise entries
    const [{ data: od }, { data: ce }, { data: pl }, { data: sl }] = await Promise.all([
      supabase.from("orders").select("id, items"),
      supabase.from("cutting_entries").select("order_id, item_description, sizes, status"),
      supabase.from("order_cutting_plans").select("order_id, item_description, sizes"),
      supabase.from("finished_goods_log").select("order_id, item_description, size, kind, qty").not("size", "is", null),
    ]);
    setSrc({ orders: od || [], cuts: ce || [], plans: pl || [], sizeLog: sl || [] });
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("fg-changes").on("postgres_changes", { event: "*", schema: "public", table: "finished_goods_log" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_deliveries" }, load).subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const orders = useMemo(() => {
    const m = new Map();
    (items || []).forEach((it) => {
      if (!m.has(it.order_id)) m.set(it.order_id, { id: it.order_id, number: it.order_number, customer: it.customer_name, status: it.status, items: [] });
      m.get(it.order_id).items.push(it);
    });
    return [...m.values()].map((o) => ({
      ...o,
      ordered: o.items.reduce((s, i) => s + Number(i.ordered), 0), made: o.items.reduce((s, i) => s + Number(i.made), 0),
      stitched: o.items.reduce((s, i) => s + Number(i.stitched), 0),
      dispatched: o.items.reduce((s, i) => s + Number(i.dispatched), 0), balance: o.items.reduce((s, i) => s + Number(i.balance), 0),
    }));
  }, [items]);

  const shown = orders.filter((o) => (!onlyOpen || o.balance > 0 || o.made < o.ordered || o.dispatched < o.ordered) && (!q.trim() || `${o.number} ${o.customer}`.toLowerCase().includes(q.trim().toLowerCase())));

  const handleScan = async (code) => {
    const { data, error: err } = await supabase.rpc("scan_code", { p_code: code });
    if (err) return setMsg({ bad: true, text: `${err.message} (run the latest migration — scan_code)` });
    if (data?.kind === "product") return setMsg({ bad: true, text: `${data.product?.name || code} is an own-product barcode, not a dress label. Sell it from Retail.` });
    if (data?.kind !== "order_item") { setLast(null); return setMsg({ bad: true, text: `Barcode "${code}" is not recognised. Read the code printed under the bars: if it is not on this page's list, print a fresh label from "Print barcodes…".` }); }
    const it = data.item;
    const { data: r, error: e2 } = await supabase.rpc("fg_add", { p_order: it.order_id, p_item: it.item_description, p_kind: mode, p_qty: 1, p_note: null, p_source: "scan", p_size: data.size || null });
    if (e2 || !r?.ok) { setLast({ it, size: data.size, mode, failed: e2?.message || r?.error }); return setMsg({ bad: true, text: e2?.message || r?.error }); }
    setLast({ it: r.item, size: data.size, mode, over: r.over });
    setMsg({ bad: false, text: `${it.order_number} · ${it.item_description}${data.size ? ` · size ${data.size}` : ""}: ${mode === "in" ? "+1 made" : "−1 dispatched"} → balance ${n0(r.item.balance)}${r.over ? " (this item was not logged as made — counted as made)" : ""}` });
    setLog((l) => [{ t: new Date().toLocaleTimeString(), code, mode, text: `${it.order_number} ${it.item_description}${data.size ? " · " + data.size : ""}` }, ...l].slice(0, 8));
    load();
  };

  const adjust = async (it, kind) => {
    const s = prompt(kind === "in" ? `How many "${it.item_description}" were made / added to store?` : `How many "${it.item_description}" are going out (dispatch)?`);
    const qty = Number(s);
    if (!s || !(qty > 0)) return;
    const { data, error: err } = await supabase.rpc("fg_add", { p_order: it.order_id, p_item: it.item_description, p_kind: kind, p_qty: qty, p_note: null, p_source: "manual" });
    if (err || !data?.ok) return alert(err?.message || data?.error);
    load();
  };
  // [{ size, qty }] for one item — every size on the order / plan / cutting entries, qty = pieces cut (else planned, else 1)
  const sizesFor = (orderId, item) => {
    const od = src.orders.find((x) => x.id === orderId);
    const it = (od?.items || []).find((i) => i.description === item.item_description);
    const cut = {}, plan = {};
    src.cuts.filter((c) => c.order_id === orderId && c.item_description === item.item_description && c.status !== "Rejected").forEach((c) => Object.entries(toPlain(c.sizes)).forEach(([k, v]) => { cut[k] = (cut[k] || 0) + (Number(v) || 0); }));
    src.plans.filter((c) => c.order_id === orderId && c.item_description === item.item_description).forEach((c) => Object.entries(toPlain(c.sizes)).forEach(([k, v]) => { plan[k] = (plan[k] || 0) + (Number(v) || 0); }));
    const names = sortSizes([...new Set([...itemSizes(it), ...Object.keys(plan), ...Object.keys(cut)].map(String))]);
    return names.map((z) => ({ size: z, qty: Math.max(1, Math.round(cut[z] || plan[z] || 1)) }));
  };
  // labels for the chosen items: one barcode per size when sizes are known, otherwise one for the whole item
  const makeLabelsFor = async (o, chosen, perSize) => {
    const lines = [];
    const base = await supabase.rpc("ensure_order_barcodes", { p_order: o.id });
    const itemCodes = Array.isArray(base.data) ? base.data : [];
    for (const it of chosen) {
      const sizes = perSize ? sizesFor(o.id, it) : [];
      if (sizes.length) {
        const { data, error: err } = await supabase.rpc("ensure_item_size_barcodes", { p_order: o.id, p_item_index: Number(it.item_index), p_sizes: sizes.map((x) => x.size) });
        if (err) { alert(err.message + " (run migration_91.sql)"); return; }
        (Array.isArray(data) ? data : []).forEach((b) => lines.push({ code: b.code, title: `${o.number} · ${it.item_description} · ${b.size}`, sub: `${o.customer} · Size ${b.size}`, copies: sizes.find((x) => x.size === b.size)?.qty || 1 }));
      } else {
        const b = itemCodes.find((x) => Number(x.item_index) === Number(it.item_index));
        if (b) lines.push({ code: b.code, title: `${o.number} · ${it.item_description}`, sub: o.customer, copies: Math.max(1, Math.round(it.ordered || 1)) });
      }
    }
    setPickFor(null);
    setLabelLines(lines);
    load();
  };
  const makeLabels = async (o) => {
    const { data } = await supabase.rpc("ensure_order_barcodes", { p_order: o.id });
    const list = Array.isArray(data) ? data : [];
    const qtyOf = (b) => Math.max(1, Math.round(o.items.find((i) => i.item_description === b.item_description)?.ordered || 1));
    setLabelLines(list.map((b) => ({ code: b.code, title: `${o.number} · ${b.item_description}`, sub: o.customer, copies: qtyOf(b) })));
    load();
  };
  const showCode = async (o) => { await supabase.rpc("ensure_order_barcodes", { p_order: o.id }); load(); };

  if (!items) return <p className="text-sm text-stone-500">Loading…</p>;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Finished goods by order</h2>
        <p className="text-xs text-stone-500">Dresses stitched count as made automatically. Dispatched dresses come off the balance; each barcode scan counts one dress (IN = extra made, OUT = dispatched).</p>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <Card className="p-3.5">
        <div className="flex gap-2 mb-2 flex-wrap items-center">
          {[["in", "Scan IN — extra dress made"], ["out", "Scan OUT — dispatch"]].map(([k, label]) => (
            <button key={k} onClick={() => setMode(k)} className={`text-sm px-3 py-1.5 rounded-lg border ${mode === k ? (k === "in" ? "bg-emerald-700 text-white border-emerald-700" : "bg-amber-600 text-white border-amber-600") : "bg-white text-stone-600 border-stone-200"}`}>{label}</button>
          ))}
        </div>
        <ScanBox onScan={handleScan} />
        {msg && <p className={`text-sm mt-2 ${msg.bad ? "text-rose-700" : "text-emerald-700"}`} role="status">{msg.text}</p>}
        {last && (
          <div className={`mt-2 rounded-lg border p-3 text-sm ${last.failed ? "border-rose-200 bg-rose-50" : last.mode === "in" ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`} data-testid="scan-details">
            <div className="font-semibold">{last.it.order_number} — {last.it.customer_name}</div>
            <div>{last.it.item_description}{last.size ? <span className="ml-2 px-1.5 py-0.5 rounded bg-white border text-xs">Size {last.size}</span> : null}</div>
            <div className="grid grid-cols-4 gap-2 mt-2 text-center text-xs">
              {[["Ordered", last.it.ordered], ["Made", last.it.made], ["Dispatched", last.it.dispatched], ["In store", last.it.balance]].map(([k, v]) => <div key={k} className="bg-white rounded border border-stone-200 py-1"><div className="font-mono text-base">{n0(v)}</div>{k}</div>)}
            </div>
          </div>
        )}
        {log.length > 0 && <div className="mt-2 text-[11px] text-stone-400 space-y-0.5">{log.map((l, i) => <div key={i}>{l.t} · {l.mode === "in" ? "IN" : "OUT"} · {l.code} · {l.text}</div>)}</div>}
      </Card>
      <div className="flex gap-2 flex-wrap items-center">
        <input className={inputCls + " w-56"} placeholder="Search order or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="text-sm flex items-center gap-1.5"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Only orders with work or stock left</label>
      </div>
      <div className="space-y-3">
        {shown.map((o) => (
          <Card key={o.id} className="p-3.5">
            <div className="flex justify-between gap-2 flex-wrap items-start">
              <div>
                <div className="font-semibold text-sm">{o.number} — {o.customer}</div>
                <div className="text-xs text-stone-500">{o.status} · ordered {n0(o.ordered)} · made {n0(o.made)} · dispatched {n0(o.dispatched)} · <b className="text-stone-800">balance in store {n0(o.balance)}</b></div>
              </div>
              <div className="flex gap-1.5 flex-wrap">
                                <span data-testid={`fg-print-${o.id}`}><Btn variant="ghost" onClick={() => setPickFor({ order: o })}><Printer size={13} /> Print barcodes…</Btn></span>
                {o.items.some((i) => !i.barcode) && <Btn variant="ghost" onClick={() => showCode(o)}>Generate barcodes</Btn>}
              </div>
            </div>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase text-stone-500 border-b border-stone-200"><th className="py-1">Item</th><th className="text-right">Ordered</th><th className="text-right">Stitched</th><th className="text-right">Made</th><th className="text-right">Dispatched</th><th className="text-right">Balance</th><th className="pl-3">Barcode</th><th></th></tr></thead>
                <tbody>
                  {o.items.map((i) => (
                    <tr key={i.item_index} className="border-b border-stone-100">
                      <td className="py-1.5">{i.item_description}{(() => { const m = {}; src.sizeLog.filter((l) => l.order_id === o.id && l.item_description === i.item_description).forEach((l) => { const e = (m[l.size] = m[l.size] || { in: 0, out: 0 }); e[l.kind] += Number(l.qty) || 0; });
                        const ks = sortSizes(Object.keys(m)); return ks.length ? <span className="block text-[10px] text-stone-400 font-mono">{ks.map((k) => `${k}: +${m[k].in} −${m[k].out}`).join(" · ")}</span> : null; })()}</td>
                      <td className="text-right font-mono">{n0(i.ordered)}</td><td className="text-right font-mono text-stone-500">{n0(i.stitched)}</td>
                      <td className="text-right font-mono">{n0(i.made)}</td><td className="text-right font-mono">{n0(i.dispatched)}</td>
                      <td className={`text-right font-mono font-semibold ${Number(i.balance) > 0 ? "text-emerald-700" : ""}`}>{n0(i.balance)}</td>
                      <td className="pl-3 text-[11px] font-mono text-stone-500">{i.barcode || "—"}</td>
                      <td className="text-right whitespace-nowrap">
                        <button onClick={() => setPickFor({ order: o, item: i })} title="Print barcodes for this item (one per size)" className="p-1 text-stone-400 hover:text-indigo-700" data-testid={`fg-print-item-${i.item_index}`}><Printer size={14} /></button>
                        <button onClick={() => adjust(i, "in")} title="Add made" className="p-1 text-stone-400 hover:text-emerald-700"><Plus size={14} /></button>
                        <button onClick={() => adjust(i, "out")} title="Dispatch out" className="p-1 text-stone-400 hover:text-amber-700"><Minus size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))}
        {shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm"><PackageCheck className="mx-auto mb-1" size={20} />No orders to show.</Card>}
      </div>
      {pickFor && <PrintPicker order={pickFor.order} first={pickFor.item} sizesFor={(it) => sizesFor(pickFor.order.id, it)} onPrint={(chosen, perSize) => makeLabelsFor(pickFor.order, chosen, perSize)} onClose={() => setPickFor(null)} />}
      {labelLines && <LabelPrintModal lines={labelLines} onClose={() => setLabelLines(null)} />}
    </div>
  );
}

// choose ONE item (or all) of the order and print its barcodes — a separate barcode for each size of the item
function PrintPicker({ order, first, sizesFor, onPrint, onClose }) {
  const [pick, setPick] = useState(first ? String(first.item_index) : String(order.items[0]?.item_index));
  const [perSize, setPerSize] = useState(true);
  const chosen = pick === "all" ? order.items : order.items.filter((i) => String(i.item_index) === pick);
  return (
    <Modal title={`Print barcodes — ${order.number}`} onClose={onClose}>
      <div className="p-4 space-y-3" data-testid="fg-picker">
        <p className="text-xs text-stone-500">Select the item to print. A separate barcode is made for each size of the item (sizes from the order and the cutting master's size-wise entries).</p>
        <div className="space-y-1.5">
          {order.items.map((i) => { const sz = sizesFor(i); return (
            <label key={i.item_index} className={`flex items-start gap-2 border rounded-lg p-2 cursor-pointer ${pick === String(i.item_index) ? "border-indigo-400 bg-indigo-50" : "border-stone-200"}`}>
              <input type="radio" name="fg-item" className="mt-1" checked={pick === String(i.item_index)} onChange={() => setPick(String(i.item_index))} data-item-radio={i.item_index} />
              <span className="text-sm"><b>{i.item_description}</b> <span className="text-xs text-stone-500">ordered {n0(i.ordered)}</span>
                <span className="block text-xs text-stone-500">{sz.length ? `${sz.length} sizes: ${sz.map((x) => `${x.size} ×${x.qty}`).join(", ")}` : "no sizes entered yet — one barcode for the whole item"}</span></span>
            </label>); })}
          {order.items.length > 1 && <label className="flex items-center gap-2 text-sm text-stone-600 px-2"><input type="radio" name="fg-item" checked={pick === "all"} onChange={() => setPick("all")} /> All items</label>}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={perSize} onChange={(e) => setPerSize(e.target.checked)} /> Separate barcode for each size</label>
        <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><span data-testid="fg-picker-go"><Btn disabled={!chosen.length} onClick={() => onPrint(chosen, perSize)}><Printer size={14} /> Generate labels</Btn></span></div>
      </div>
    </Modal>
  );
}
