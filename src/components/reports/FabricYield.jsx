import { useState } from "react";
import ReportView from "../ReportView";
import { inputCls } from "../ui";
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
  const state = useData(async () => {
    const [fabrics, usage, entries, receipts, orders] = await Promise.all([
      fetchAll(() => supabase.from("inventory_fabric").select("*").order("fabric_type")),
      safeAll(() => supabase.from("fabric_usage").select("fabric_id, cutting_entry_id, kg_used, meters_used, restored").order("created_at")),
      safeAll(() => supabase.from("cutting_entries").select("id, order_id, item_description, sizes, completed_sizes, status").order("created_at")),
      safeAll(() => supabase.from("fabric_receipts").select("fabric_id, order_id, kg, meters, received_on, fabric_label").order("received_on")),
      safeAll(() => supabase.from("orders").select("id, order_number, customer_name").order("order_number", { ascending: false })),
    ]);
    return { fabrics, usage, entries, receipts, orders };
  }, "fabric-yield");

  const controls = (
    <>
      {state.data && (
        <select className={inputCls + " w-auto"} value={fabricId} onChange={(e) => setFabricId(e.target.value)} aria-label="Fabric">
          <option value="">All fabrics</option>
          {state.data.fabrics.map((f) => <option key={f.id} value={f.id}>{name(f)}</option>)}
        </select>
      )}
      {state.data && (
        <select className={inputCls + " w-auto max-w-[14rem]"} value={orderId} onChange={(e) => setOrderId(e.target.value)} aria-label="Order" data-testid="fy-order">
          <option value="">Statement for an order…</option>
          {state.data.orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
        </select>
      )}
      {state.data && (
        <details className="relative" data-testid="fy-multi">
          <summary className={inputCls + " w-auto cursor-pointer list-none select-none"}>{picked.length ? `${picked.length} fabric${picked.length === 1 ? "" : "s"} selected` : "Pick several fabrics…"}</summary>
          <div className="absolute z-20 mt-1 w-72 max-h-72 overflow-auto bg-white border border-stone-200 rounded-lg shadow-lg p-2 space-y-1">
            {state.data.fabrics.map((f) => (
              <label key={f.id} className="flex items-start gap-2 text-sm cursor-pointer"><input type="checkbox" className="mt-1" checked={picked.includes(f.id)} onChange={() => setPicked((p) => (p.includes(f.id) ? p.filter((x) => x !== f.id) : [...p, f.id]))} /> <span>{name(f)}</span></label>
            ))}
            {picked.length > 0 && <button className="text-xs underline text-stone-500" onClick={() => setPicked([])}>Clear selection</button>}
          </div>
        </details>
      )}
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
      const leftKg = orderId && buyKg > 0 ? Math.max(0, buyKg - usedKg) : Number(f.stock_kg || 0);
      const leftM = orderId && buyM > 0 ? Math.max(0, buyM - usedM) : Number(f.stock_meters || 0);
      const perKg = cut > 0 && usedKg > 0 ? usedKg / cut : 0, perM = cut > 0 && usedM > 0 ? usedM / cut : 0;
      const more = perKg > 0 ? Math.floor(leftKg / perKg) : perM > 0 ? Math.floor(leftM / perM) : null;
      return { f, cut, made, usedKg, usedM, buyKg, buyM, leftKg, leftM, items, more, perKg, perM, noBuy: orderId && buyKg === 0 && buyM === 0 };
    }).filter(Boolean);
    const T = (fn) => sum(rows, fn);
    const title = order ? `Fabric statement — ${order.order_number} (${order.customer_name})` : "Fabric statement — selected fabrics";
    const missingBuy = rows.filter((r) => r.noBuy).length;
    const purchases = recRows.filter((r) => ids.includes(r.fabric_id)).map((r) => { const f = d.fabrics.find((x) => x.id === r.fabric_id); return [r.received_on ? new Date(r.received_on).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—", f ? name(f) : r.fabric_label || "—", r1(Number(r.kg || 0)), r1(Number(r.meters || 0))]; });
    const garments = []; rows.forEach((r) => Object.entries(r.items).forEach(([it, x]) => garments.push([it, name(r.f), r1(x.kg), r1(x.m), Math.round(x.cut), Math.round(x.made), x.cut > 0 ? (x.kg > 0 ? `${(x.kg / x.cut).toFixed(3)} kg` : x.m > 0 ? `${(x.m / x.cut).toFixed(2)} m` : "—") : "—"])));
    return (
      <ReportView
        title={title}
        subtitle="Fabric purchased, used, dresses made and fabric left - T&P Textiles"
        filename={`fabric-statement-${order ? order.order_number : "selected"}`}
        controls={controls}
        kpis={[
          { label: "Fabric purchased", value: `${r1(T((r) => r.buyKg))} kg`, sub: T((r) => r.buyM) > 0 ? `+ ${r1(T((r) => r.buyM))} m` : undefined },
          { label: "Fabric used", value: `${r1(T((r) => r.usedKg))} kg`, sub: T((r) => r.usedM) > 0 ? `+ ${r1(T((r) => r.usedM))} m` : undefined },
          { label: "Dresses made", value: String(Math.round(T((r) => r.made))), tone: "good", sub: `${Math.round(T((r) => r.cut))} pieces cut` },
          { label: "Fabric left", value: `${r1(T((r) => r.leftKg))} kg`, sub: T((r) => r.leftM) > 0 ? `+ ${r1(T((r) => r.leftM))} m` : undefined },
          { label: "More dresses possible", value: String(T((r) => r.more || 0)), tone: "good", sub: "at the same fabric per dress" },
        ]}
        charts={[]}
        tables={[
          { heading: "Fabric statement", columns: [{ label: "Fabric" }, { label: "Purchased (kg)", type: "num" }, { label: "Purchased (m)", type: "num" }, { label: "Used (kg)", type: "num" }, { label: "Used (m)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Left (kg)", type: "num" }, { label: "Left (m)", type: "num" }, { label: "More dresses possible", type: "int" }],
            rows: rows.map((r) => [name(r.f), r1(r.buyKg), r1(r.buyM), r1(r.usedKg), r1(r.usedM), Math.round(r.cut), Math.round(r.made), r1(r.leftKg), r1(r.leftM), r.more == null ? "—" : r.more]) },
          ...(garments.length ? [{ heading: "By garment", columns: [{ label: "Garment" }, { label: "Fabric" }, { label: "Used (kg)", type: "num" }, { label: "Used (m)", type: "num" }, { label: "Pieces cut", type: "int" }, { label: "Dresses made", type: "int" }, { label: "Fabric per dress" }], rows: garments }] : []),
          ...(purchases.length ? [{ heading: "Fabric received", columns: [{ label: "Date" }, { label: "Fabric" }, { label: "Kg", type: "num" }, { label: "Metres", type: "num" }], rows: purchases }] : []),
        ]}
        footnote={`${order ? "Only cutting and receipts for this order are counted. " : ""}Fabric left = fabric bought for the order minus fabric used${missingBuy ? ` (${missingBuy} fabric(s) have no purchase logged against this order, so their left-over is the stock in hand now)` : ""}. Dresses made are the pieces stitched against the cutting entries; more dresses possible = fabric left ÷ the average fabric per dress so far.`}
      />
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
