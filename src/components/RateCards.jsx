import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Pencil, Copy } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn, Modal, SearchBox, matchQ } from "./ui";
import { fmtMoney, todayStr } from "../lib/helpers";
import { classRangeLabel, cleanBulk, costTotal, itemLabel, SAMPLE_ITEMS, cardIsCurrent, round2, finalFrom, discFrom, normSizes, sizesLabel, parseSizes, sizesOverlap, garmentKey, GARMENT_OPTS } from "../lib/rateCard";

const UNITS = ["set", "piece", "pair", "kg", "metre"];
const CLASS_OPTS = [["", "Not class-based"], [0, "Pre-primary (LKG/UKG)"], ...Array.from({ length: 12 }, (_, i) => [i + 1, `Class ${i + 1}`])];
const COSTS = [["fabric", "Fabric"], ["stitching", "Stitching"], ["printing", "Printing"], ["labour", "Labour"], ["overhead", "Overhead"]];
const keyOf = (i) => `${String(i.category).trim().toLowerCase()}|${String(i.description).trim().toLowerCase()}`;
const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

export default function RateCards({ profile }) {
  const role = profile?.role;
  const canEdit = ["admin", "hr", "gm", "pm", "sales_manager"].includes(role);
  const canCost = ["admin", "finance", "gm", "pm"].includes(role);
  const [view, setView] = useState("standard");
  const [cards, setCards] = useState([]);
  const [items, setItems] = useState([]);
  const [costs, setCosts] = useState({});
  const [customers, setCustomers] = useState([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [cardForm, setCardForm] = useState(null);
  const [itemForm, setItemForm] = useState(null);

  const load = async () => {
    const [c, i, cu] = await Promise.all([
      supabase.from("rate_cards").select("*").order("created_at", { ascending: false }),
      supabase.from("rate_card_items").select("*").order("sort_no").order("created_at"),
      supabase.from("sales_customers").select("id, name").order("name"),
    ]);
    if (c.error) setErr(c.error.message);
    setCards(c.data || []); setItems(i.data || []); setCustomers(cu.data || []);
    if (canCost) {
      const { data } = await supabase.from("rate_card_item_costs").select("*");
      const m = {}; (data || []).forEach((r) => { m[r.item_id] = r; }); setCosts(m);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const stdCost = useMemo(() => {   // cost of a product, found through the standard card (customer cards reuse it)
    const m = {};
    items.forEach((i) => { const c = cards.find((x) => x.id === i.rate_card_id); if (c?.kind === "standard" && costs[i.id]) m[keyOf(i)] = costs[i.id]; });
    return m;
  }, [items, cards, costs]);

  const loadSample = async () => {
    const { data: c, error } = await supabase.from("rate_cards").insert({ name: "T&P Standard Rate Card", kind: "standard", valid_from: todayStr(), gst_percent: 5, created_by: profile?.name || null }).select().single();
    if (error) return setErr(error.message);
    const { error: e2 } = await supabase.from("rate_card_items").insert(SAMPLE_ITEMS.map((s, k) => ({ ...s, rate_card_id: c.id, sort_no: k })));
    if (e2) setErr(e2.message);
    load();
  };
  const delCard = async (c) => { if (!window.confirm(`Delete "${c.name}" and all its prices?`)) return; const { error } = await supabase.from("rate_cards").delete().eq("id", c.id); if (error) setErr(error.message); load(); };
  const delItem = async (i) => { if (!window.confirm(`Delete ${itemLabel(i)}?`)) return; const { error } = await supabase.from("rate_card_items").delete().eq("id", i.id); if (error) setErr(error.message); load(); };
  const toggle = async (c) => { await supabase.from("rate_cards").update({ is_active: !c.is_active }).eq("id", c.id); load(); };

  const today = todayStr();
  const shown = cards.filter((c) => c.kind === (view === "customer" ? "customer" : "standard"));
  const tabBtn = (id, label) => <button key={id} type="button" onClick={() => setView(id)} data-testid={`rc-tab-${id}`} className={`px-3 py-1.5 text-sm rounded-lg border ${view === id ? "bg-[#2f3f87] text-white border-[#2f3f87]" : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"}`}>{label}</button>;

  return (
    <div className="space-y-4 min-w-0" data-testid="rate-cards">
      <div className="flex flex-wrap gap-2 items-center">
        {tabBtn("standard", "Product Rate Card")}
        {tabBtn("customer", "Customer-Specific Rate Cards")}
        {canCost && tabBtn("cost", "Production Cost Sheet")}
        <SearchBox value={q} onChange={setQ} placeholder="Search products…" className="ml-auto w-full sm:w-64" />
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}

      {view !== "cost" && (
        <>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs text-stone-500">{view === "standard" ? "Standard selling prices. Quotations and order agreements use these unless the customer has their own card." : "Negotiated prices for one school or customer. These override the standard price for the same product."}</p>
            {canEdit && <Btn onClick={() => setCardForm({ kind: view === "customer" ? "customer" : "standard" })} data-testid="rc-new-card"><Plus size={14} /> {view === "customer" ? "New customer card" : "New rate card"}</Btn>}
          </div>
          {shown.length === 0 && (
            <Card className="p-6 text-sm text-stone-500 text-center">
              No {view === "customer" ? "customer-specific" : "product"} rate card yet.
              {canEdit && view === "standard" && <div className="mt-3"><Btn variant="ghost" onClick={loadSample} data-testid="rc-sample">Start with the T&amp;P example prices (₹350 / 370 / 410 …)</Btn></div>}
            </Card>
          )}
          {shown.map((c) => {
            const rows = items.filter((i) => i.rate_card_id === c.id && matchQ(q, itemLabel(i)));
            const live = cardIsCurrent(c, today);
            return (
              <Card key={c.id} className="p-4 min-w-0" data-testid="rc-card">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-stone-900 truncate">{c.name}{c.kind === "customer" && c.customer_name ? ` — ${c.customer_name}` : ""}</div>
                    <div className="text-xs text-stone-500 mt-0.5">
                      Valid {c.valid_from || "any time"} → {c.valid_to || "no end date"} · GST {c.gst_percent ?? "—"}%
                      <span className={`ml-2 rounded-full px-2 py-0.5 ${live ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"}`}>{live ? "In force" : c.is_active === false ? "Switched off" : "Expired / not started"}</span>
                    </div>
                    {c.notes && <div className="text-xs text-stone-600 mt-1">{c.notes}</div>}
                  </div>
                  {canEdit && (
                    <div className="flex gap-1.5 flex-wrap">
                      <Btn variant="ghost" onClick={() => setItemForm({ rate_card_id: c.id })} data-testid="rc-add-item"><Plus size={14} /> Product</Btn>
                      <Btn variant="ghost" onClick={() => setCardForm(c)}><Pencil size={14} /> Edit</Btn>
                      <Btn variant="ghost" onClick={() => toggle(c)}>{c.is_active === false ? "Switch on" : "Switch off"}</Btn>
                      <Btn variant="ghost" onClick={() => delCard(c)}><Trash2 size={14} /></Btn>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto max-w-full">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-stone-500 uppercase"><tr>
                      <th className="text-left py-1 pr-2">Product</th><th className="text-left pr-2">Description</th><th className="text-left pr-2">Unit</th><th className="text-right pr-2">Rate</th>
                      <th className="text-right pr-2">MOQ</th><th className="text-right pr-2">Extra</th><th className="text-left pr-2">Bulk discount</th><th className="text-left pr-2">Classes</th><th className="text-left pr-2">Sizes</th><th></th></tr></thead>
                    <tbody className="divide-y divide-stone-100">
                      {rows.map((i) => (
                        <tr key={i.id} data-testid="rc-row">
                          <td className="py-1.5 pr-2 font-medium">{i.category}</td><td className="pr-2">{i.description}</td><td className="pr-2">{i.unit}</td>
                          <td className="text-right font-mono pr-2">{fmtMoney(i.rate)}{Number(i.discount_pct) > 0 && <div className="text-[10px] text-stone-400 font-sans"><s>{fmtMoney(i.list_rate)}</s> · {Number(i.discount_pct)}% off</div>}</td>
                          <td className="text-right font-mono pr-2">{i.moq || "No MOQ"}</td>
                          <td className="text-right font-mono pr-2" title={i.extra_note || ""}>{Number(i.extra_charges) ? fmtMoney(i.extra_charges) : "—"}</td>
                          <td className="pr-2 text-xs">{cleanBulk(i.bulk_tiers).map((t) => `${t.min_qty}+ → ${fmtMoney(t.rate)}${t.discount_pct ? ` (${t.discount_pct}% off)` : ""}`).join(", ") || "—"}</td>
                          <td className="pr-2 text-xs">{classRangeLabel(i.class_from, i.class_to) || "—"}</td>
                          <td className="pr-2 text-xs">{sizesLabel(i.sizes) || "—"}</td>
                          <td className="text-right whitespace-nowrap">{canEdit && <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => setItemForm(i)}>edit</button>} {canEdit && <button type="button" className="text-xs text-rose-600 hover:underline ml-2" onClick={() => delItem(i)}>delete</button>}</td>
                        </tr>
                      ))}
                      {!rows.length && <tr><td colSpan={10} className="py-3 text-center text-xs text-stone-400">No products{q ? " match" : " yet"}.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}
        </>
      )}

      {view === "cost" && canCost && <CostSheet cards={cards} items={items} costs={costs} stdCost={stdCost} q={q} onSaved={load} setErr={setErr} canEdit={canEdit || canCost} />}
      {cardForm && <CardModal card={cardForm} customers={customers} cards={cards} items={items} profile={profile} onClose={() => setCardForm(null)} onSaved={() => { setCardForm(null); load(); }} />}
      {itemForm && <ItemModal item={itemForm} siblings={items.filter((i) => i.rate_card_id === itemForm.rate_card_id)} onClose={() => setItemForm(null)} onSaved={() => { setItemForm(null); load(); }} />}
    </div>
  );
}

function CardModal({ card, customers, cards, items, profile, onClose, onSaved }) {
  const isNew = !card.id;
  const [f, setF] = useState({ name: card.name || (card.kind === "customer" ? "" : "T&P Standard Rate Card"), customer_id: card.customer_id || "", customer_name: card.customer_name || "", valid_from: card.valid_from || todayStr(), valid_to: card.valid_to || "", gst_percent: card.gst_percent ?? 5, notes: card.notes || "", copy: true });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const std = cards.find((c) => c.kind === "standard" && c.is_active !== false);
  const save = async () => {
    setErr("");
    if (!f.name.trim()) return setErr("Give the card a name.");
    if (card.kind === "customer" && !f.customer_name.trim()) return setErr("Choose or type the school / customer.");
    setBusy(true);
    const row = { name: f.name.trim(), kind: card.kind, customer_id: f.customer_id || null, customer_name: card.kind === "customer" ? f.customer_name.trim() : null, valid_from: f.valid_from || null, valid_to: f.valid_to || null, gst_percent: num(f.gst_percent), notes: f.notes || null };
    const r = isNew ? await supabase.from("rate_cards").insert({ ...row, created_by: profile?.name || null }).select().single() : await supabase.from("rate_cards").update(row).eq("id", card.id).select().single();
    if (r.error) { setBusy(false); return setErr(r.error.message); }
    if (isNew && card.kind === "customer" && f.copy && std) {
      const src = items.filter((i) => i.rate_card_id === std.id);
      if (src.length) { const { error } = await supabase.from("rate_card_items").insert(src.map((i, k) => ({ rate_card_id: r.data.id, category: i.category, description: i.description, unit: i.unit, rate: i.rate, list_rate: i.list_rate, discount_pct: i.discount_pct, moq: i.moq, extra_charges: i.extra_charges, extra_note: i.extra_note, bulk_tiers: i.bulk_tiers, class_from: i.class_from, class_to: i.class_to, sizes: i.sizes, garment: i.garment, sort_no: k }))); if (error) { setBusy(false); return setErr(error.message); } }
    }
    setBusy(false); onSaved();
  };
  return (
    <Modal title={isNew ? (card.kind === "customer" ? "New customer-specific rate card" : "New rate card") : "Edit rate card"} onClose={onClose}>
      <Field label="Card name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="rc-name" /></Field>
      {card.kind === "customer" && (
        <Field label="School / customer">
          <select className={inputCls} value={f.customer_id} onChange={(e) => { const c = customers.find((x) => x.id === e.target.value); setF({ ...f, customer_id: e.target.value, customer_name: c ? c.name : f.customer_name }); }}>
            <option value="">— pick from Customers or type below —</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className={inputCls + " mt-1.5"} placeholder="Customer / school name" value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value, customer_id: "" })} data-testid="rc-customer" />
        </Field>
      )}
      <div className="grid grid-cols-3 gap-3">
        <Field label="Valid from"><input type="date" className={inputCls} value={f.valid_from} onChange={(e) => setF({ ...f, valid_from: e.target.value })} /></Field>
        <Field label="Valid until"><input type="date" className={inputCls} value={f.valid_to} onChange={(e) => setF({ ...f, valid_to: e.target.value })} /></Field>
        <Field label="GST %"><input type="number" min="0" max="100" className={inputCls} value={f.gst_percent} onChange={(e) => setF({ ...f, gst_percent: e.target.value })} /></Field>
      </div>
      <Field label="Notes (optional)"><input className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {isNew && card.kind === "customer" && std && <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={f.copy} onChange={(e) => setF({ ...f, copy: e.target.checked })} /><Copy size={13} /> Start from the standard card's products and prices</label>}
      {err && <p className="text-xs text-rose-600 mb-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-3"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={save} data-testid="rc-save-card">Save</Btn></div>
    </Modal>
  );
}

const inRng = (a, b, c, d) => a <= d && c <= b;   // two class ranges overlap
const clsRange = (r) => (r.class_from === "" || r.class_from === null || r.class_from === undefined ? [0, 99] : [Number(r.class_from), Number(r.class_to ?? r.class_from)]);
const show = (n) => (n === "" || n === null || n === undefined ? "" : String(round2(n)));

// One product, priced for one or more class groups at once. Per group: list price, discount % and final price are linked both ways.
function ItemModal({ item, siblings = [], onClose, onSaved }) {
  const isEdit = !!item.id;
  const mkRow = (i) => { const list = i.list_rate ?? i.rate ?? ""; const fin = i.rate ?? ""; return { id: i.id, class_from: i.class_from ?? "", class_to: i.class_to ?? "", list: show(list), disc: show(i.discount_pct ?? (list !== "" && fin !== "" && Number(list) > 0 ? discFrom(list, fin) : "")), fin: show(fin), sizes: i.sizes || "" }; };
  const [f, setF] = useState({ category: item.category || "", description: item.description || "", unit: item.unit || "set", moq: item.moq ?? "", extra_charges: item.extra_charges ?? "", extra_note: item.extra_note || "", garment: item.garment || "" });
  const [rows, setRows] = useState([item.id ? mkRow(item) : { class_from: "", class_to: "", list: "", disc: "", fin: "", sizes: "" }]);
  const [bulk, setBulk] = useState((item.bulk_tiers || []).map((t) => ({ min_qty: t.min_qty, disc: t.discount_pct ?? "", common: t.discount_pct === undefined || t.discount_pct === null ? t.rate : "" })));
  const [same, setSame] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  const setRow = (i, p) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const onList = (i, v) => setRows((rs) => rs.map((r, k) => { if (k !== i) return r; const n = { ...r, list: v }; if (v !== "" && r.disc !== "") n.fin = show(finalFrom(v, r.disc)); else if (v !== "" && r.fin !== "") n.disc = show(discFrom(v, r.fin)); return n; }));
  const onDisc = (i, v) => setRows((rs) => rs.map((r, k) => (k !== i ? r : { ...r, disc: v, fin: r.list !== "" ? show(finalFrom(r.list, v === "" ? 0 : v)) : r.fin })));
  const onFin = (i, v) => setRows((rs) => rs.map((r, k) => { if (k !== i) return r; if ((r.list === "" || Number(v) > Number(r.list)) && v !== "") return { ...r, fin: v, list: v, disc: "0" }; return { ...r, fin: v, disc: v === "" ? "" : show(discFrom(r.list, v)) }; }));
  const applySame = (v) => { setSame(v); if (v === "") return; setRows((rs) => rs.map((r) => (r.list === "" ? { ...r, list: v, fin: v, disc: "0" } : { ...r, fin: v, disc: show(discFrom(r.list, v)) }))); };
  const onFromCls = (i, v) => setRow(i, { class_from: v, class_to: v === "" ? "" : (rows[i].class_to === "" || Number(rows[i].class_to) < Number(v) ? v : rows[i].class_to) });

  // bulk tiers work off each class row's final price: a % off, or one common rate for all the classes
  const baseOf = (r) => Number(r.fin) || 0;
  const tierRate = (t, r) => (t.common !== "" && t.common !== null && t.common !== undefined ? Number(t.common) : t.disc !== "" ? round2(baseOf(r) * (1 - Number(t.disc) / 100)) : 0);
  const updT = (i, p) => setBulk((b) => b.map((t, k) => (k === i ? { ...t, ...p } : t)));
  const onTierDisc = (i, v) => updT(i, { disc: v, common: "" });
  const onTierPrice = (i, v) => updT(i, { common: v, disc: rows.length === 1 && v !== "" && baseOf(rows[0]) > 0 ? show(discFrom(baseOf(rows[0]), v)) : "" });
  const rowName = (r) => [r.class_from === "" ? "" : classRangeLabel(r.class_from, r.class_to), parseSizes(r.sizes).length ? `sizes ${sizesLabel(r.sizes)}` : ""].filter(Boolean).join(", ") || "All";
  const garmentNow = f.garment || garmentKey(`${f.category} ${f.description}`);

  const save = async () => {
    setErr("");
    if (!f.category.trim()) return setErr("Enter the product / category name.");
    if (rows.length > 1 && rows.some((r) => r.class_from === "" && !parseSizes(r.sizes).length)) return setErr("With several rows, give every row its classes and/or its sizes.");
    if (rows.some((r) => parseSizes(r.sizes).length) && !garmentNow) return setErr("Sizes are counted from the Measurements — choose the garment (T-shirt, Pant, Short or Skirt).");
    for (const r of rows) { if (r.fin === "" || !(Number(r.fin) >= 0)) return setErr(`Enter the price for ${rowName(r)}.`); if (Number(r.disc) < 0 || Number(r.disc) > 100) return setErr("Discount must be between 0 and 100 %."); if (r.class_from !== "" && Number(r.class_to) < Number(r.class_from)) return setErr("'To class' must not be below 'From class'."); }
    for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) { const [x1, x2] = clsRange(rows[a]), [y1, y2] = clsRange(rows[b]); if (rows.length > 1 && inRng(x1, x2, y1, y2) && sizesOverlap(rows[a].sizes, rows[b].sizes)) return setErr(`${rowName(rows[a])} and ${rowName(rows[b])} overlap — a class / size can only have one price.`); }
    const others = siblings.filter((s) => s.id !== item.id && !rows.some((r) => r.id === s.id) && s.category.trim().toLowerCase() === f.category.trim().toLowerCase() && String(s.description || "").trim().toLowerCase() === f.description.trim().toLowerCase() && true);
    for (const r of rows) for (const s of others) { const [x1, x2] = clsRange(r), [y1, y2] = clsRange(s); if (inRng(x1, x2, y1, y2) && sizesOverlap(r.sizes, s.sizes)) return setErr(`${rowName(r)} is already priced on this card for the same product (${[classRangeLabel(s.class_from, s.class_to), s.sizes ? `sizes ${sizesLabel(s.sizes)}` : ""].filter(Boolean).join(", ") || "all classes"}). Edit that one instead.`); }
    for (const t of bulk) if ((t.min_qty !== "" || t.disc !== "" || t.common !== "") && !(Number(t.min_qty) > 0 && (Number(t.common) > 0 || (t.disc !== "" && Number(t.disc) >= 0 && Number(t.disc) <= 100)))) return setErr("Each bulk tier needs a quantity and either a discount % (0–100) or a price.");
    setBusy(true);
    const shared = { category: f.category.trim(), description: f.description.trim(), unit: f.unit, moq: num(f.moq), extra_charges: Number(f.extra_charges) || 0, extra_note: f.extra_note || null, garment: garmentNow || null };
    const tiersFor = (r) => cleanBulk(bulk.filter((t) => Number(t.min_qty) > 0).map((t) => { const rate = tierRate(t, r); return { min_qty: t.min_qty, rate, discount_pct: t.common !== "" ? (baseOf(r) > 0 ? discFrom(baseOf(r), rate) : "") : t.disc }; }));
    let order = 0;
    for (const r of rows) {
      const cf = num(r.class_from); const ct = cf === null ? null : num(r.class_to) ?? cf;
      const row = { ...shared, rate: Number(r.fin), list_rate: r.list === "" ? Number(r.fin) : Number(r.list), discount_pct: r.disc === "" ? 0 : Number(r.disc), class_from: cf, class_to: ct, sizes: normSizes(r.sizes) || null, bulk_tiers: tiersFor(r) };
      const res = r.id ? await supabase.from("rate_card_items").update(row).eq("id", r.id) : await supabase.from("rate_card_items").insert({ ...row, rate_card_id: item.rate_card_id, sort_no: 999 + order++ });
      if (res.error) { setBusy(false); return setErr(res.error.message); }
    }
    setBusy(false); onSaved();
  };

  return (
    <Modal title={isEdit ? "Edit product" : "Add product"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Product / category"><input className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} data-testid="rci-category" /></Field>
        <Field label="Description"><input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="rci-desc" /></Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Unit"><select className={inputCls} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="MOQ (blank = none)"><input type="number" min="0" className={inputCls} value={f.moq} onChange={(e) => setF({ ...f, moq: e.target.value })} /></Field>
        <Field label="Extra charges ₹ / unit"><input type="number" min="0" className={inputCls} value={f.extra_charges} onChange={(e) => setF({ ...f, extra_charges: e.target.value })} /></Field>
      </div>
      <Field label="Garment (used to count sizes from the Measurements)">
        <select className={inputCls} value={f.garment} onChange={(e) => setF({ ...f, garment: e.target.value })} data-testid="rci-garment">
          {GARMENT_OPTS.map(([v, l]) => <option key={l} value={v}>{v === "" && garmentKey(`${f.category} ${f.description}`) ? `Auto — ${GARMENT_OPTS.find(([k]) => k === garmentKey(`${f.category} ${f.description}`))?.[1]}` : l}</option>)}
        </select>
      </Field>
      <Field label="What the extra charge is for"><input className={inputCls} placeholder="e.g. logo embroidery" value={f.extra_note} onChange={(e) => setF({ ...f, extra_note: e.target.value })} /></Field>

      <div className="flex items-end justify-between gap-2 flex-wrap mt-1 mb-1">
        <div className="text-xs font-semibold text-stone-700">Prices by class group</div>
        {rows.length > 1 || rows[0].class_from !== "" ? <label className="text-[11px] text-stone-500 flex items-center gap-1.5">Same agreed price for all classes ₹ <input type="number" min="0" className={inputCls + " !py-0.5 w-24"} value={same} onChange={(e) => applySame(e.target.value)} data-testid="rci-same" /></label> : null}
      </div>
      <p className="text-[11px] text-stone-500 mb-2">Type the list price and a discount %, or type the price the customer agreed and the discount is worked out (e.g. list ₹247, agreed ₹160 → 35.22 % off).</p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="rounded-lg border border-stone-200 bg-stone-50 p-2 grid grid-cols-2 sm:grid-cols-4 gap-2 items-end" data-testid="rci-row">
            <label className="text-[11px] text-stone-500 sm:col-span-2">Classes from<select className={inputCls + " !py-1"} value={r.class_from} onChange={(e) => onFromCls(i, e.target.value)} data-testid="rci-from">{CLASS_OPTS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></label>
            <label className="text-[11px] text-stone-500 sm:col-span-2">To class<select className={inputCls + " !py-1"} value={r.class_to} disabled={r.class_from === ""} onChange={(e) => setRow(i, { class_to: e.target.value })} data-testid="rci-to">{CLASS_OPTS.slice(1).map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></label>
            <label className="text-[11px] text-stone-500 col-span-2 sm:col-span-4">Sizes (optional) — your own range, e.g. 22,23,24,25 · 22-26 · 22.24.26
              <input className={inputCls + " !py-1"} value={r.sizes} onChange={(e) => setRow(i, { sizes: e.target.value })} onBlur={() => setRow(i, { sizes: normSizes(rows[i].sizes) })} placeholder="All sizes" data-testid="rci-sizes" />
              {parseSizes(r.sizes).length > 0 && <span className="text-emerald-800">= {sizesLabel(r.sizes)} ({parseSizes(r.sizes).length} sizes)</span>}
            </label>
            <label className="text-[11px] text-stone-500">List ₹<input type="number" min="0" className={inputCls + " !py-1 text-right"} value={r.list} onChange={(e) => onList(i, e.target.value)} data-testid="rci-list" /></label>
            <label className="text-[11px] text-stone-500">Discount %<input type="number" min="0" max="100" step="0.01" className={inputCls + " !py-1 text-right"} value={r.disc} onChange={(e) => onDisc(i, e.target.value)} data-testid="rci-disc" /></label>
            <label className="text-[11px] text-stone-500">Final / agreed ₹<input type="number" min="0" className={inputCls + " !py-1 text-right font-semibold"} value={r.fin} onChange={(e) => onFin(i, e.target.value)} data-testid="rci-fin" /></label>
            {rows.length > 1 ? <button type="button" className="text-stone-400 hover:text-rose-600 pb-2" aria-label="Remove class group" onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 size={14} /></button> : <span />}
          </div>
        ))}
      </div>
      <button type="button" className="text-xs text-indigo-700 hover:underline mt-1.5 mb-3" onClick={() => { const last = rows[rows.length - 1] || {}; setRows([...rows, { class_from: "", class_to: "", list: last.list || "", disc: last.disc || "", fin: last.list ? show(finalFrom(last.list, last.disc || 0)) : "", sizes: "" }]); }} data-testid="rci-add-row">+ Add another class group (e.g. 1st–5th, 6th–10th)</button>

      <div className="text-xs font-semibold text-stone-700 mb-0.5">Bulk-order discount</div>
      <p className="text-[11px] text-stone-500 mb-2">Once the order reaches the quantity, this lower price applies. Use a discount % off each group's price, or one common price for every class.</p>
      {bulk.map((t, i) => (
        <div key={i} className="mb-2" data-testid="rci-tier">
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
            <label className="text-[11px] text-stone-500">From quantity<input type="number" min="1" className={inputCls + " !py-1"} value={t.min_qty} onChange={(e) => updT(i, { min_qty: e.target.value })} data-testid="rci-tier-qty" /></label>
            <label className="text-[11px] text-stone-500">Discount %<input type="number" min="0" max="100" step="0.01" className={inputCls + " !py-1"} placeholder={t.common !== "" && rows.length > 1 ? "varies" : ""} value={t.disc} onChange={(e) => onTierDisc(i, e.target.value)} data-testid="rci-tier-disc" /></label>
            <label className="text-[11px] text-stone-500">{rows.length > 1 ? "Common price ₹ (all classes)" : "Price ₹"}<input type="number" min="0" className={inputCls + " !py-1"} value={t.common !== "" ? t.common : t.disc !== "" && rows.length === 1 && baseOf(rows[0]) > 0 ? show(tierRate(t, rows[0])) : ""} onChange={(e) => onTierPrice(i, e.target.value)} data-testid="rci-tier-price" /></label>
            <button type="button" className="text-stone-400 hover:text-rose-600 pb-2" aria-label="Remove bulk tier" onClick={() => setBulk(bulk.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
          </div>
          {Number(t.min_qty) > 0 && (t.disc !== "" || t.common !== "") && rows.some((r) => baseOf(r) > 0) && <div className="text-[11px] text-emerald-800 mt-0.5" data-testid="rci-tier-preview">{Number(t.min_qty)}+ pcs → {rows.map((r) => `${rowName(r)}: ₹${show(tierRate(t, r))}`).join(" · ")}</div>}
        </div>
      ))}
      <button type="button" className="text-xs text-indigo-700 hover:underline mb-2" onClick={() => setBulk([...bulk, { min_qty: "", disc: "", common: "" }])} data-testid="rci-add-tier">+ Add a bulk tier</button>
      {err && <p className="text-xs text-rose-600 mb-2" data-testid="rci-err">{err}</p>}
      <div className="flex justify-end gap-2 mt-3"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={save} data-testid="rci-save">Save</Btn></div>
    </Modal>
  );
}

// Production cost sheet: fabric / stitching / printing / labour / overhead per product, with the margin against the selling rate
function CostSheet({ cards, items, costs, stdCost, q, onSaved, setErr }) {
  const [draft, setDraft] = useState({});
  const rows = items.filter((i) => matchQ(q, itemLabel(i)));
  const std = rows.filter((i) => cards.find((c) => c.id === i.rate_card_id)?.kind === "standard");
  const cust = rows.filter((i) => cards.find((c) => c.id === i.rate_card_id)?.kind === "customer");
  const val = (i, k) => draft[i.id]?.[k] ?? costs[i.id]?.[k] ?? "";
  const cur = (i) => ({ ...(costs[i.id] || {}), ...(draft[i.id] || {}) });
  const save = async (i) => {
    const d = cur(i); const row = { item_id: i.id, note: d.note || null, updated_at: new Date().toISOString() };
    COSTS.forEach(([k]) => { row[k] = Number(d[k]) || 0; });
    const { error } = await supabase.from("rate_card_item_costs").upsert(row);
    if (error) return setErr(error.message);
    setDraft((x) => { const n = { ...x }; delete n[i.id]; return n; }); onSaved();
  };
  const Margin = ({ rate, cost }) => {
    if (!cost) return <span className="text-stone-400">—</span>;
    const m = rate - cost, p = rate ? (m / rate) * 100 : 0;
    return <span className={m < 0 ? "text-rose-700" : p < 10 ? "text-amber-700" : "text-emerald-700"}>{fmtMoney(m)} <span className="text-xs">({p.toFixed(1)}%)</span></span>;
  };
  return (
    <div className="space-y-4" data-testid="cost-sheet">
      <Card className="p-4 min-w-0">
        <div className="font-semibold mb-1">Production cost per unit</div>
        <p className="text-xs text-stone-500 mb-3">Enter what it costs to make one unit. Margin = selling rate − total cost. Only Admin, Finance, GM and PM can see this sheet — the Sales team cannot.</p>
        <div className="overflow-x-auto max-w-full"><table className="w-full text-sm">
          <thead className="text-xs text-stone-500 uppercase"><tr><th className="text-left py-1 pr-2">Product</th>{COSTS.map(([, l]) => <th key={l} className="text-right pr-2">{l}</th>)}<th className="text-right pr-2">Total cost</th><th className="text-right pr-2">Rate</th><th className="text-right pr-2">Margin</th><th></th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {std.map((i) => (
              <tr key={i.id} data-testid="cost-row">
                <td className="py-1.5 pr-2 min-w-[140px]">{itemLabel(i)}</td>
                {COSTS.map(([k, l]) => <td key={k} className="pr-2"><input type="number" min="0" aria-label={`${l} cost for ${itemLabel(i)}`} className={inputCls + " !py-1 w-20 text-right"} value={val(i, k)} onChange={(e) => setDraft({ ...draft, [i.id]: { ...(draft[i.id] || {}), [k]: e.target.value } })} /></td>)}
                <td className="text-right font-mono pr-2">{fmtMoney(costTotal(cur(i)))}</td>
                <td className="text-right font-mono pr-2">{fmtMoney(i.rate)}</td>
                <td className="text-right font-mono pr-2"><Margin rate={Number(i.rate)} cost={costTotal(cur(i))} /></td>
                <td>{draft[i.id] && <Btn onClick={() => save(i)}>Save</Btn>}</td>
              </tr>
            ))}
            {!std.length && <tr><td colSpan={9} className="py-3 text-center text-xs text-stone-400">Add products to the Product Rate Card first.</td></tr>}
          </tbody></table></div>
      </Card>
      {cust.length > 0 && (
        <Card className="p-4 min-w-0">
          <div className="font-semibold mb-1">Margin on customer-specific prices</div>
          <p className="text-xs text-stone-500 mb-3">Uses the cost entered above for the same product.</p>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-stone-500 uppercase"><tr><th className="text-left py-1">Card</th><th className="text-left">Product</th><th className="text-right">Negotiated rate</th><th className="text-right">Cost</th><th className="text-right">Margin</th></tr></thead>
            <tbody className="divide-y divide-stone-100">{cust.map((i) => { const c = stdCost[keyOf(i)]; const t = c ? costTotal(c) : 0; return (
              <tr key={i.id}><td className="py-1.5">{cards.find((x) => x.id === i.rate_card_id)?.customer_name}</td><td>{itemLabel(i)}</td><td className="text-right font-mono">{fmtMoney(i.rate)}</td><td className="text-right font-mono">{t ? fmtMoney(t) : "—"}</td><td className="text-right font-mono"><Margin rate={Number(i.rate)} cost={t} /></td></tr>); })}</tbody></table></div>
        </Card>
      )}
    </div>
  );
}
