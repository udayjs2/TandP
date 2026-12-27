import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { Modal, Btn, SearchBox, matchQ } from "./ui";
import { fmtMoney, todayStr } from "../lib/helpers";
import { itemExtra, itemLabel, mergedItems, pickCards } from "../lib/rateCard";

// Choose products from the rate cards (the customer's own card first, then the standard card).
// onAdd(items, info) gets quotation lines grouped by product: one line per category, each product a "set price".
export default function RateCardPicker({ customerName, onAdd, onClose }) {
  const [cards, setCards] = useState(null);
  const [items, setItems] = useState([]);
  const [sel, setSel] = useState({});
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const [c, i] = await Promise.all([supabase.from("rate_cards").select("*"), supabase.from("rate_card_items").select("*").order("sort_no")]);
      if (c.error) setErr(c.error.message);
      setCards(c.data || []); setItems(i.data || []);
    })();
  }, []);
  const today = todayStr();
  const { cust, std, merged } = useMemo(() => {
    if (!cards) return { cust: [], std: [], merged: [] };
    const p = pickCards(cards, customerName, today);
    const ids = [...p.customer.map((c) => c.id), ...p.standard.map((c) => c.id)];
    return { cust: p.customer, std: p.standard, merged: mergedItems(ids, cards, items) };
  }, [cards, items, customerName, today]);
  const shown = merged.filter((i) => matchQ(q, itemLabel(i)));
  const add = () => {
    const chosen = merged.filter((i) => sel[i.id]);
    if (!chosen.length) return setErr("Tick at least one product.");
    const byCat = new Map();
    chosen.forEach((i) => { const k = i.category; byCat.set(k, [...(byCat.get(k) || []), i]); });
    const gstOf = (i) => { const c = cards.find((x) => x.id === i.rate_card_id); return Number(c?.gst_percent) || 0; };
    const lines = [...byCat.entries()].map(([cat, list]) => ({
      description: cat, quantity: "", price: "", gst_rate: gstOf(list[0]),
      tiers: list.map((i) => ({ label: [i.description || `Per ${i.unit}`, itemExtra(i)].filter(Boolean).join(" — "), price: i.rate, qty: "" })),
    }));
    const moq = chosen.filter((i) => Number(i.moq) > 0).map((i) => `${itemLabel(i)}: MOQ ${i.moq}`);
    const extra = chosen.filter((i) => Number(i.extra_charges) > 0).map((i) => `${itemLabel(i)}: + ${fmtMoney(i.extra_charges)}${i.extra_note ? ` ${i.extra_note}` : ""} per ${i.unit}`);
    const bulk = chosen.filter((i) => (i.bulk_tiers || []).length).map((i) => `${itemLabel(i)}: ${i.bulk_tiers.map((t) => `${t.min_qty}+ at ${fmtMoney(t.rate)}`).join(", ")}`);
    const ends = [...cust, ...std].map((c) => c.valid_to).filter(Boolean).sort();
    onAdd(lines, { notes: [...moq, ...extra, ...(bulk.length ? ["Bulk rates — " + bulk.join("; ")] : [])].join(" | "), valid_to: ends[0] || "" });
    onClose();
  };
  return (
    <Modal title="Fill from rate card" onClose={onClose}>
      {!cards && <p className="text-sm text-stone-500">Loading rate cards…</p>}
      {cards && !merged.length && <p className="text-sm text-stone-500" data-testid="rcp-empty">No rate card in force. Add one under CRM &amp; Sales → Rate Card, or enter the prices by hand.</p>}
      {cards && merged.length > 0 && (
        <>
          <p className="text-xs text-stone-500 mb-2">{cust.length ? <>Using <b>{cust.map((c) => c.name).join(", ")}</b> (this customer) with the standard card for the rest.</> : "Using the standard rate card."}</p>
          <SearchBox value={q} onChange={setQ} placeholder="Search products…" className="mb-2" />
          <div className="max-h-[50vh] overflow-y-auto border border-stone-200 rounded-lg divide-y divide-stone-100">
            {shown.map((i) => (
              <label key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-indigo-50" data-testid="rcp-item">
                <input type="checkbox" checked={!!sel[i.id]} onChange={(e) => setSel({ ...sel, [i.id]: e.target.checked })} />
                <span className="flex-1 min-w-0 truncate">{itemLabel(i)}{itemExtra(i) && <span className="text-stone-500"> · {itemExtra(i)}</span>}{i.source && cust.some((c) => c.name === i.source) && <span className="ml-2 text-[10px] text-emerald-700 bg-emerald-50 rounded-full px-1.5">customer price</span>}</span>
                <span className="font-mono text-xs">{fmtMoney(i.rate)}<span className="text-stone-400"> /{i.unit}</span></span>
              </label>
            ))}
          </div>
          <div className="flex gap-3 mt-2 text-xs"><button type="button" className="text-indigo-700 hover:underline" onClick={() => setSel(Object.fromEntries(shown.map((i) => [i.id, true])))}>Tick all shown</button><button type="button" className="text-stone-500 hover:underline" onClick={() => setSel({})}>Clear</button></div>
        </>
      )}
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-3"><Btn variant="ghost" onClick={onClose}>Cancel</Btn>{merged.length > 0 && <Btn onClick={add} data-testid="rcp-add">Add to quotation</Btn>}</div>
    </Modal>
  );
}
