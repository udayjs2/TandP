import { useState } from "react";
import ReportView from "../ReportView";
import { inputCls, Btn } from "../ui";
import SearchSelect from "../SearchSelect";
import { supabase, fetchAll, useData, ReportShell, sum, sumSizes, safeAll } from "./common";

const r1 = (n) => Math.round(n * 10) / 10;
const name = (f) => `${f.fabric_type}${f.color ? ` - ${f.color}` : ""}${f.weight_gsm ? ` (${f.weight_gsm} GSM)` : ""}`;

// For every fabric: pieces cut, dresses made (stitched), fabric used, fabric per dress and — from what is left in
// stock — how many more dresses it should make at the same average use.
export default function FabricYield() {
  const [fabricId, setFabricId] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [orderId, setOrderId] = useState("");   // fabric statement for one order
  const [picked, setPicked] = useState([]);     // ...and/or several chosen fabrics
  const [rf, setRf] = useState({ open: false, msg: "" }); // add-received form state lives here so it survives the reload
  const [openSel, setOpenSel] = useState(""); // which search dropdown is open, kept here because the layout swaps when a selection is made
  const [rev, setRev] = useState(0);            // bump to reload after a received quantity is added
  const state = useData(async () => {
    const [fabrics, usage, entries, receipts, orders] = await Promise.all([
      fetchAll(() => supabase.from("inventory_fabric").select("*").order("fabric_type")),
      safeAll(() => supabase.from("fabric_usage").select("fabric_id, cutting_entry_id, kg_used, meters_used, restored").order("created_at")),
      safeAll(() => supabase.from("cutting_entries").select("id, order_id, item_description, sizes, completed_sizes, status").order("created_at")),
      safeAll(() => supabase.from("fabric_receipts").select("id, fabric_id, order_id, kg, meters, received_on, fabric_label, vendor, manual").order("received_on")),
      safeAll(() => supabase.from("orders").select("id, order_number, customer_name").order("order_number", { ascending: false })),
    ]);
    return { fabrics, usage, entries, receipts, orders };
  }, `fabric-yield-${rev}`);

  const controls = (
    <>
      {state.data && <SearchSelect className="w-60" testid="fy-fabric" open={openSel === "fy-fabric"} onOpenChange={(v) => setOpenSel(v ? "fy-fabric" : "")} value={fabricId} onChange={setFabricId} placeholder="All fabrics" clearLabel="All fabrics" options={state.data.fabrics.map((f) => ({ id: f.id, label: name(f) }))} />}
      {state.data && <SearchSelect className="w-60" testid="fy-order" open={openSel === "fy-order"} onOpenChange={(v) => setOpenSel(v ? "fy-order" : "")} value={orderId} onChange={setOrderId} placeholder="Statement for an order…" clearLabel="No order (all)" options={state.data.orders.map((o) => ({ id: o.id, label: `${o.order_number} — ${o.customer_name || ""}` }))} />}
      {state.data && <SearchSelect className="w-60" testid="fy-multi" open={openSel === "fy-multi"} onOpenChange={(v) => setOpenSel(v ? "fy-multi" : "")} multi value={picked} onChange={setPicked} placeholder="Pick several fabrics…" options={state.data.fabrics.map((f) => ({ id: f.id, label: name(f) }))} />}
      <label className="flex items-center gap-1.5 text-sm text-stone-600">
        <input type="checkbox" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} aria-label="Only fabric in stock" /> Only fabric in stock
      </label>
    </>
  );

  // ---- fabric statement: what was bought, used, how many dresses were made, what is left and how many more can be made —
  // for one order (e.g. a customer who supplied the fabric) and/or any number of chosen fabrics
  const statement = (d, entry, live) => {
    const order = d.orders.find((o) => o.id === orderId);
    const ofOrder = (e) => !orderId || e.order_id === orderId;
    const useRows = live.filter((u) => ofOrder(entry[u.cutting_entry_id]));
    const recRows = d.receipts.filter((r) => (!orderId || r.order_id === orderId));
    let ids = picked.length ? picked : [...new Set([...useRows.map((u) => u.fabric_id), ...recRows.map((r) => r.fabric_id)].filter(Boolean))];
    const entryKg = {}, entryParts = {};
    live.forEach((u) => { const k = u.cutting_entry_id; entryKg[k] = (entryKg[k] || 0) + Number(u.kg_used || 0) + Number(u.meters_used || 0); entryParts[k] = (entryParts[k] || 0) + 1; });
    const rows = ids.map((id) => {
      const f = d.fabrics.find((x) => x.id === id); if (!f) return null;
      let cut = 0, made = 0, usedKg = 0, usedM = 0; const items = {};
      useRows.filter((u) => u.fabric_id === id).forEach((u) => {
        const e = entry[u.cutting_entry_id]; const tot = entryKg[u.cutting_entry_id];
        const share = tot > 0 ? (Number(u.kg_used || 0) + Number(u.meters_used || 0)) / tot : 1 / entryParts[u.cutting_entry_id];
        const c = sumSizes(e.sizes) * share, m = sumSizes(e.completed_sizes) * share;
        cut += c; made += m; usedKg += Number(u.kg_used || 0); usedM += Number(u.meters_used || 0);
        const it = (items[e.item_description] = items[e.item_description] || { cut: 0, made: 0, kg: 0, m: 0 });
        it.cut += c; it.made += m; it.kg += Number(u.kg_used || 0); it.m += Number(u.meters_used || 0);
      });
      const recs = recRows.filter((r) => r.fabric_id === id);
      const buyKg = sum(recs, (r) => Number(r.kg || 0)), buyM = sum(recs, (r) => Number(r.meters || 0));
      // for an order: what is left of the fabric bought for it; otherwise (or if nothing was logged as bought for it) the stock now
      // no receipt or purchase recorded for this fabric: received is worked out as used + left (marked "est.")
      const est = buyKg === 0 && buyM === 0;
      const stockKg = Number(f.stock_kg || 0), stockM = Number(f.stock_meters || 0);
      const leftKg = orderId && !est && buyKg > 0 ? Math.max(0, buyKg - usedKg) : stockKg;
      const leftM = orderId && !est && buyM > 0 ? Math.max(0, buyM - usedM) : stockM;
      const perKg = cut > 0 && usedKg > 0 ? usedKg / cut : 0, perM = cut > 0 && usedM > 0 ? usedM / cut : 0;
      const more = perKg > 0 ? Math.floor(leftKg / perKg) : perM > 0 ? Math.floor(leftM / perM) : null;
      return { f, cut, made, usedKg, usedM, buyKg: est ? usedKg + stockKg : buyKg, buyM: est ? usedM + stockM : buyM, est, leftKg, leftM, items, more, perKg, perM, noBuy: est };
    }).filter(Boolean);
    const T = (fn) => sum(rows, fn);
    const title = order ? `Fabric statement — ${order.order_number} (${order.customer_name})` : "Fabric statement — selected fabrics";
    const missingBuy = rows.filter((r) => r.noBuy).length;
    const manual = recRows.filter((r) => r.manual && ids.includes(r.fabric_id));
    const purchases = recRows.filter((r) => ids.includes(r.fabric_id)).map((r) => { const f = d.fabrics.find((x) => x.id === r.fabric_id); return [r.received_on ? new Date(r.received_on).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—", f ? name(f) : r.fabric_label || "—", r1(Number(r.kg || 0)), r1(Number(r.meters || 0))]; });
    const garments = []; rows.forEach((r) => Object.entries(r.items).forEach(([it, x]) => garments.push([it, name(r.f), r1(x.kg), r1(x.m), Math.round(x.cut), Math.round(x.made), x.cut > 0 ? (x.kg > 0 ? `${(x.kg / x.cut).toFixed(3)} kg` : x.m > 0 ? `${(x.m / x.cut).toFixed(2)} m` : "—") : "—"])));
    return (
      <>
      <ReceiveForm d={d} orderId={orderId} order={order} manual={manual} rf={rf} setRf={setRf} onChanged={() => setRev((v) => v + 1)} />
      <ReportView
        title={title}
        subtitle="Fabric purchased, used, dresses made and fabric left - T&P Textiles"
        filename={`fabric-statement-${order ? order.order_number : "selected"}`}
        controls={controls}
        kpis={[
          { label: "Fabric received / purchased", value: `${r1(T((r) => r.buyKg))} kg`, sub: [T((r) => r.buyM) > 0 ? `+ ${r1(T((r) => r.buyM))} m` : null, missingBuy ? `${missingBuy} fabric(s) estimated (used + left)` : null].filter(Boolean).join(" · ") || undefined },
          { label: "Fabric used", value: `${r1(T((r) => r.usedKg))} kg`, sub: T((r) => r.usedM) > 0 ? `+ ${r1(T((r) => r.usedM))} m` : undefined },
          { label: "Dresses made", value: String(Math.round(T((r) => r.made))), tone: "good", sub: `${Math.round(T((r) => r.cut))} pieces cut` },
          { label: "Fabric left", value: `${r1(T((r) => r.leftKg))} kg`, sub: T((r) => r.leftM) > 0 ? `+ ${r1(T((r) => r.leftM))} m` : undefined },
          { label: "More dresses possible", value: String(T((r) => r.more || 0)), tone: "good", sub: "at the same fabric per dress" },
        ]}
        charts={[]}
        tables={[
          { heading: "Fabric statement", columns: [{ label: "Fabric" }, { label: "Purchased (kg)", type: "num" }, { label: "Purchased (m)", type: "num" }, { label: "Used (kg)", type: "num" }, { label: "Used (m)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Left (kg)", type: "num" }, { label: "Left (m)", type: "num" }, { label: "More dresses possible", type: "int" }],
            rows: rows.map((r) => [name(r.f) + (r.est ? " (est.)" : ""), r1(r.buyKg), r1(r.buyM), r1(r.usedKg), r1(r.usedM), Math.round(r.cut), Math.round(r.made), r1(r.leftKg), r1(r.leftM), r.more == null ? "—" : r.more]) },
          ...(garments.length ? [{ heading: "By garment", columns: [{ label: "Garment" }, { label: "Fabric" }, { label: "Used (kg)", type: "num" }, { label: "Used (m)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Fabric per dress" }], rows: garments }] : []),
          ...(purchases.length ? [{ heading: "Fabric received", columns: [{ label: "Date" }, { label: "Fabric" }, { label: "Kg", type: "num" }, { label: "Metres", type: "num" }], rows: purchases }] : []),
        ]}
        footnote={`${order ? "Only cutting and receipts for this order are counted. " : ""}Received / purchased comes from purchase receipts and from quantities added by hand${missingBuy ? `; where none is recorded (marked est.) it is worked out as fabric used + fabric in stock now` : ""}. Fabric left = received minus used for an order with receipts, otherwise the stock in hand now. Dresses made are the pieces stitched against those cutting entries.`}
      />
      </>
    );
  };

  return (
    <ReportShell state={state} controls={controls}>
      {(d) => {
        const entry = Object.fromEntries(d.entries.map((e) => [e.id, e]));
        const live = d.usage.filter((u) => !u.restored && entry[u.cutting_entry_id] && entry[u.cutting_entry_id].status !== "Rejected");
        if (orderId || picked.length) return statement(d, entry, live);
        // an entry that drew on more than one fabric is shared out by the fabric each one gave
        const entryKg = {};
        live.forEach((u) => { entryKg[u.cutting_entry_id] = (entryKg[u.cutting_entry_id] || 0) + Number(u.kg_used || 0) + Number(u.meters_used || 0); });
        const entryParts = {};
        live.forEach((u) => { entryParts[u.cutting_entry_id] = (entryParts[u.cutting_entry_id] || 0) + 1; });
        const byFabric = {}; // fabricId -> { kg, m, cut, made, items: { item -> same } }
        const bump = (o, kg, m, cut, made) => { o.kg += kg; o.m += m; o.cut += cut; o.made += made; };
        live.forEach((u) => {
          const e = entry[u.cutting_entry_id];
          const tot = entryKg[u.cutting_entry_id];
          const share = tot > 0 ? (Number(u.kg_used || 0) + Number(u.meters_used || 0)) / tot : 1 / entryParts[u.cutting_entry_id];
          const cut = sumSizes(e.sizes) * share, made = sumSizes(e.completed_sizes) * share;
          const f = (byFabric[u.fabric_id] = byFabric[u.fabric_id] || { kg: 0, m: 0, cut: 0, made: 0, items: {} });
          bump(f, Number(u.kg_used || 0), Number(u.meters_used || 0), cut, made);
          const it = (f.items[e.item_description] = f.items[e.item_description] || { kg: 0, m: 0, cut: 0, made: 0 });
          bump(it, Number(u.kg_used || 0), Number(u.meters_used || 0), cut, made);
        });
        // how many dresses the stock left would make at this much fabric per piece (kg first, else metres)
        const predict = (stockKg, stockM, o) => {
          if (!(o.cut > 0)) return null;
          if (o.kg > 0) return Math.floor(stockKg / (o.kg / o.cut));
          if (o.m > 0) return Math.floor(stockM / (o.m / o.cut));
          return null;
        };
        const per = (o) => (o.cut > 0 ? (o.kg > 0 ? `${(o.kg / o.cut).toFixed(3)} kg` : o.m > 0 ? `${(o.m / o.cut).toFixed(2)} m` : "—") : "—");

        let fabs = d.fabrics.filter((f) => (!fabricId || f.id === fabricId) && (!inStockOnly || Number(f.stock_kg) > 0 || Number(f.stock_meters) > 0));
        const summary = fabs.map((f) => {
          const o = byFabric[f.id] || { kg: 0, m: 0, cut: 0, made: 0, items: {} };
          const p = predict(Number(f.stock_kg || 0), Number(f.stock_meters || 0), o);
          return { f, o, p };
        });
        const summaryRows = summary.map(({ f, o, p }) => [
          name(f), r1(Number(f.stock_kg || 0)), r1(Number(f.stock_meters || 0)), r1(o.kg), Math.round(o.cut), Math.round(o.made), per(o), p == null ? "no cutting yet" : p,
        ]);
        const itemRows = [];
        summary.forEach(({ f, o }) => {
          Object.entries(o.items).sort((a, b) => b[1].cut - a[1].cut).forEach(([item, x]) => {
            const p = predict(Number(f.stock_kg || 0), Number(f.stock_meters || 0), x);
            itemRows.push([name(f), item, r1(x.kg), Math.round(x.cut), Math.round(x.made), per(x), p == null ? "—" : p]);
          });
        });
        const totalCut = Math.round(sum(summary, (s) => s.o.cut)), totalMade = Math.round(sum(summary, (s) => s.o.made));
        const totalLeftKg = r1(sum(summary, (s) => s.f.stock_kg));
        const totalPred = sum(summary, (s) => s.p || 0);
        const top = summary.filter((s) => s.p != null && s.p > 0).sort((a, b) => b.p - a.p).slice(0, 10);
        const noHistory = summary.filter((s) => s.p == null && (Number(s.f.stock_kg) > 0 || Number(s.f.stock_meters) > 0)).length;
        return (
          <ReportView
            title="Fabric yield & forecast"
            subtitle="All cutting to date, by fabric - T&P Textiles"
            filename="fabric-yield-forecast"
            controls={controls}
            kpis={[
              { label: "Pieces cut", value: String(totalCut), sub: `${summary.filter((s) => s.o.cut > 0).length} fabric(s) used` },
              { label: "Dresses made (stitched)", value: String(totalMade), tone: "good", sub: totalCut ? `${Math.round((totalMade / totalCut) * 100)}% of pieces cut` : undefined },
              { label: "Fabric left in stock", value: `${totalLeftKg} kg` },
              { label: "More dresses possible", value: String(totalPred), tone: "good", sub: noHistory ? `${noHistory} fabric(s) not cut yet - no estimate` : "from the fabric left" },
            ]}
            charts={top.length ? [{ type: "hbar", title: "More dresses the leftover fabric can make", labels: top.map((s) => name(s.f)), series: [{ name: "Dresses", values: top.map((s) => s.p) }] }] : []}
            tables={[
              { heading: "By fabric", columns: [{ label: "Fabric" }, { label: "Left (kg)", type: "num" }, { label: "Left (m)", type: "num" }, { label: "Used (kg)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Fabric per dress" }, { label: "More dresses possible" }], rows: summaryRows },
              { heading: "By fabric and garment", columns: [{ label: "Fabric" }, { label: "Garment" }, { label: "Used (kg)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Fabric per dress" }, { label: "More dresses possible" }], rows: itemRows },
            ]}
            footnote="Pieces cut and fabric used come from approved / submitted cutting entries (rejected entries give their fabric back). Dresses made are the pieces stitched against those entries. 'More dresses possible' = fabric left ÷ the average fabric one dress has used so far, for the same garment mix; larger sizes use more fabric, so treat it as an estimate. A fabric that has not been cut yet has no history to estimate from."
          />
        );
      }}
    </ReportShell>
  );
}


// Fabric that arrived without a purchase request (e.g. a customer's own fabric for job work): add the quantity received.
// It is recorded for the statements only; stock in Inventory is not changed.
function ReceiveForm({ d, orderId, order, manual, rf, setRf, onChanged }) {
  const open = rf.open; const setOpen = (v) => setRf((x) => ({ ...x, open: v }));
  const [f, setF] = useState({ fabric: "", source: "", kg: "", m: "", date: "" });
  const msg = rf.msg; const setMsg = (m) => setRf((x) => ({ ...x, msg: m }));
  const add = async () => {
    setMsg("");
    const { error } = await supabase.rpc("fabric_receipt_add", { p_fabric: f.fabric || null, p_order: orderId || null, p_kg: Number(f.kg) || 0, p_meters: Number(f.m) || 0, p_source: f.source || (order ? `Customer ${order.customer_name || ""}`.trim() : "Received"), p_date: f.date || null });
    if (error) return setMsg(error.message);
    setF({ ...f, kg: "", m: "" }); setMsg("Received quantity added."); onChanged();
  };
  const del = async (id) => { if (!confirm("Remove this received quantity?")) return; const { error } = await supabase.rpc("fabric_receipt_delete", { p_id: id }); if (error) setMsg(error.message); else onChanged(); };
  return (
    <div className="mb-3" data-testid="receive-form">
      <button className="text-sm text-indigo-700 hover:underline" onClick={() => setOpen(!open)}>{open ? "Hide" : "Add fabric received (no purchase request)"}</button>
      {open && (
        <div className="mt-2 border border-stone-200 rounded-xl p-3 bg-white">
          <p className="text-[11px] text-stone-500 mb-2">For fabric that came in without a purchase request — e.g. the customer gave the fabric. {order ? `It is recorded against ${order.order_number}. ` : "Choose an order above to record it against that order. "}It only feeds these statements; stock in Inventory is not changed.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-stone-500">Fabric<SearchSelect className="w-64" testid="rf-fabric" value={f.fabric} onChange={(v) => setF({ ...f, fabric: v })} placeholder="Select fabric…" options={d.fabrics.map((x) => ({ id: x.id, label: name(x) }))} /></label>
            <label className="text-xs text-stone-500">Received kg<input className={inputCls + " w-24 block"} inputMode="decimal" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} aria-label="Received kg" data-testid="rf-kg" /></label>
            <label className="text-xs text-stone-500">Received metres<input className={inputCls + " w-24 block"} inputMode="decimal" value={f.m} onChange={(e) => setF({ ...f, m: e.target.value })} aria-label="Received metres" data-testid="rf-m" /></label>
            <label className="text-xs text-stone-500">From<input className={inputCls + " w-40 block"} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="Customer / vendor" /></label>
            <label className="text-xs text-stone-500">Date<input type="date" className={inputCls + " block"} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
            <Btn onClick={add}>Add</Btn>
          </div>
          {msg && <p className="text-xs text-indigo-700 mt-2" data-testid="rf-msg">{msg}</p>}
          {manual.length > 0 && (
            <div className="mt-2 text-xs text-stone-600">
              {manual.map((m) => (
                <div key={m.id} className="flex items-center gap-2 py-0.5 border-t border-stone-100 first:border-0">
                  <span className="flex-1">{m.fabric_label} — {m.kg > 0 ? `${Number(m.kg)} kg` : ""}{m.kg > 0 && m.meters > 0 ? " + " : ""}{m.meters > 0 ? `${Number(m.meters)} m` : ""} · {m.vendor} · {m.received_on}</span>
                  <button className="text-stone-400 hover:text-rose-600" onClick={() => del(m.id)} aria-label="Remove received quantity">Remove</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
