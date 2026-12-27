import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Pencil, Copy } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn, Modal, SearchBox, matchQ } from "./ui";
import { fmtMoney, todayStr } from "../lib/helpers";
import { classRangeLabel, cleanBulk, costTotal, itemLabel, SAMPLE_ITEMS, cardIsCurrent } from "../lib/rateCard";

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
                      <th className="text-right pr-2">MOQ</th><th className="text-right pr-2">Extra</th><th className="text-left pr-2">Bulk discount</th><th className="text-left pr-2">Classes</th><th></th></tr></thead>
                    <tbody className="divide-y divide-stone-100">
                      {rows.map((i) => (
                        <tr key={i.id} data-testid="rc-row">
                          <td className="py-1.5 pr-2 font-medium">{i.category}</td><td className="pr-2">{i.description}</td><td className="pr-2">{i.unit}</td>
                          <td className="text-right font-mono pr-2">{fmtMoney(i.rate)}</td>
                          <td className="text-right font-mono pr-2">{i.moq || "No MOQ"}</td>
                          <td className="text-right font-mono pr-2" title={i.extra_note || ""}>{Number(i.extra_charges) ? fmtMoney(i.extra_charges) : "—"}</td>
                          <td className="pr-2 text-xs">{cleanBulk(i.bulk_tiers).map((t) => `${t.min_qty}+ → ${fmtMoney(t.rate)}`).join(", ") || "—"}</td>
                          <td className="pr-2 text-xs">{classRangeLabel(i.class_from, i.class_to) || "—"}</td>
                          <td className="text-right whitespace-nowrap">{canEdit && <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => setItemForm(i)}>edit</button>} {canEdit && <button type="button" className="text-xs text-rose-600 hover:underline ml-2" onClick={() => delItem(i)}>delete</button>}</td>
                        </tr>
                      ))}
                      {!rows.length && <tr><td colSpan={9} className="py-3 text-center text-xs text-stone-400">No products{q ? " match" : " yet"}.</td></tr>}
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
      {itemForm && <ItemModal item={itemForm} onClose={() => setItemForm(null)} onSaved={() => { setItemForm(null); load(); }} />}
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
      if (src.length) { const { error } = await supabase.from("rate_card_items").insert(src.map((i, k) => ({ rate_card_id: r.data.id, category: i.category, description: i.description, unit: i.unit, rate: i.rate, moq: i.moq, extra_charges: i.extra_charges, extra_note: i.extra_note, bulk_tiers: i.bulk_tiers, class_from: i.class_from, class_to: i.class_to, sort_no: k }))); if (error) { setBusy(false); return setErr(error.message); } }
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

function ItemModal({ item, onClose, onSaved }) {
  const [f, setF] = useState({ category: item.category || "", description: item.description || "", unit: item.unit || "set", rate: item.rate ?? "", moq: item.moq ?? "", extra_charges: item.extra_charges ?? "", extra_note: item.extra_note || "", class_from: item.class_from ?? "", class_to: item.class_to ?? "", bulk: (item.bulk_tiers || []).map((t) => ({ ...t })) });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr("");
    if (!f.category.trim()) return setErr("Enter the product / category name.");
    if (!(Number(f.rate) >= 0) || f.rate === "") return setErr("Enter the selling rate.");
    const cf = num(f.class_from); let ct = num(f.class_to); if (cf !== null && ct === null) ct = cf;
    if (cf !== null && ct < cf) return setErr("'Classes to' must not be below 'Classes from'.");
    setBusy(true);
    const row = { category: f.category.trim(), description: f.description.trim(), unit: f.unit, rate: Number(f.rate), moq: num(f.moq), extra_charges: Number(f.extra_charges) || 0, extra_note: f.extra_note || null, bulk_tiers: cleanBulk(f.bulk), class_from: cf, class_to: cf === null ? null : ct };
    const r = item.id ? await supabase.from("rate_card_items").update(row).eq("id", item.id) : await supabase.from("rate_card_items").insert({ ...row, rate_card_id: item.rate_card_id, sort_no: 999 });
    setBusy(false);
    if (r.error) return setErr(r.error.message);
    onSaved();
  };
  const upd = (i, p) => setF({ ...f, bulk: f.bulk.map((t, k) => (k === i ? { ...t, ...p } : t)) });
  return (
    <Modal title={item.id ? "Edit product" : "Add product"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Product / category"><input className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} data-testid="rci-category" /></Field>
        <Field label="Description"><input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="rci-desc" /></Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Unit"><select className={inputCls} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Selling rate ₹"><input type="number" min="0" className={inputCls} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} data-testid="rci-rate" /></Field>
        <Field label="MOQ (blank = none)"><input type="number" min="0" className={inputCls} value={f.moq} onChange={(e) => setF({ ...f, moq: e.target.value })} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Additional charges ₹ / unit"><input type="number" min="0" className={inputCls} value={f.extra_charges} onChange={(e) => setF({ ...f, extra_charges: e.target.value })} /></Field>
        <Field label="What the extra charge is for"><input className={inputCls} placeholder="e.g. logo embroidery" value={f.extra_note} onChange={(e) => setF({ ...f, extra_note: e.target.value })} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Applies to classes from"><select className={inputCls} value={f.class_from} onChange={(e) => setF({ ...f, class_from: e.target.value, class_to: e.target.value === "" ? "" : f.class_to })} data-testid="rci-from">{CLASS_OPTS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></Field>
        <Field label="…to class"><select className={inputCls} value={f.class_to} disabled={f.class_from === ""} onChange={(e) => setF({ ...f, class_to: e.target.value })} data-testid="rci-to">{CLASS_OPTS.slice(1).map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></Field>
      </div>
      <p className="text-[11px] text-stone-500 -mt-1 mb-2">Class-based products are counted from the Measurements (students in those classes) when an order agreement is made.</p>
      <div className="text-xs font-medium text-stone-600 mb-1">Bulk-order discount (rate once the quantity is reached)</div>
      {f.bulk.map((t, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 mb-1.5">
          <input type="number" min="1" className={inputCls} placeholder="From quantity" value={t.min_qty ?? ""} onChange={(e) => upd(i, { min_qty: e.target.value })} />
          <input type="number" min="0" className={inputCls} placeholder="Rate ₹" value={t.rate ?? ""} onChange={(e) => upd(i, { rate: e.target.value })} />
          <button type="button" className="text-stone-400 hover:text-rose-600" onClick={() => setF({ ...f, bulk: f.bulk.filter((_, k) => k !== i) })}><Trash2 size={14} /></button>
        </div>
      ))}
      <button type="button" className="text-xs text-indigo-700 hover:underline mb-2" onClick={() => setF({ ...f, bulk: [...f.bulk, { min_qty: "", rate: "" }] })}>+ Add a bulk tier</button>
      {err && <p className="text-xs text-rose-600 mb-2">{err}</p>}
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
