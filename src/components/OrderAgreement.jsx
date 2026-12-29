import { useEffect, useRef, useState } from "react";
import GstInput from "./GstInput";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { X, FileText } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Modal, Field, inputCls, Btn } from "./ui";
import { todayStr, fmtMoney, orderItemsRequired } from "../lib/helpers";
import { fetchAll } from "../lib/fetchAll";
import { buildLines, itemExtra, itemLabel, linesTotal, mergedItems, parseSizes, pickCards, rateForQty } from "../lib/rateCard";
import { GarmentBlock, OtherBlock } from "./OrderPrint";

export function AgreementModal({ order, settings, onClose }) {
  const [f, setF] = useState({
    agreement_date: todayStr(),
    quotation_no: "",
    supplier_gstin: settings?.gstin || "",
    supplier_contact: settings?.phone || "",
    school_address: "",
    contact_person: "",
    mobile: "",
    customer_gstin: "",
    gst_percent: 5,
    advance_pct: 50,
    before_dispatch_pct: 0,
    balance_pct: 50,
    balance_days: 7,
    transportation: "As mutually agreed",
    unclaimed_goods_days: 15,
    show_spec: true,
  });
  const [lines, setLines] = useState([]);       // priced lines from measurements x rate card
  const [rc, setRc] = useState({ busy: false, msg: "", unpriced: [], students: 0, cards: null, items: [], cardName: "", cardId: null });
  const [pickItem, setPickItem] = useState("");
  const [choice, setChoice] = useState("auto"); // "auto" = this customer's card, else the standard card; or one chosen card
  const [rates, setRates] = useState((order.items || []).map((it) => ({ description: it.description, rate: "" })));
  const [saving, setSaving] = useState(false);
  const [agreement, setAgreement] = useState(null);
  const [saved, setSaved] = useState(null); // the agreement already generated for this order (edited in place)
  const [loading, setLoading] = useState(true);

  // reopen with what was entered last time, so only the changes need typing
  useEffect(() => {
    let alive = true;
    supabase.from("order_agreements").select("*").eq("order_id", order.id).order("created_at", { ascending: false }).limit(1)
      .then(({ data }) => {
        if (!alive) return;
        const a = data && data[0];
        if (a) {
          setSaved(a);
          setLines((a.rate_lines || []).map((l) => ({ ...l })));
          setRc((x) => ({ ...x, cardId: a.rate_card_id || null }));
          const keep = {};
          Object.keys(f).forEach((k) => { if (a[k] !== null && a[k] !== undefined) keep[k] = a[k]; });
          setF((x) => ({ ...x, ...keep }));
          setRates((order.items || []).map((it) => {
            const hit = (a.item_rates || []).find((r) => r.description === it.description);
            return { description: it.description, rate: hit && hit.rate ? String(hit.rate) : "" };
          }));
        }
        setLoading(false);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  const loadCards = async () => {
    if (rc.cards) return { cards: rc.cards, items: rc.items };
    const [c, i] = await Promise.all([supabase.from("rate_cards").select("*"), supabase.from("rate_card_items").select("*").order("sort_no")]);
    if (c.error) throw c.error;
    setRc((x) => ({ ...x, cards: c.data || [], items: i.data || [] }));
    return { cards: c.data || [], items: i.data || [] };
  };
  // count the students per class from the Measurements and price each class group from the rate card
  const idsFor = (cards) => {
    const p = pickCards(cards, order.customer_name, todayStr());
    const auto = [...p.customer.map((c) => c.id), ...p.standard.map((c) => c.id)];
    if (choice === "auto") return auto;
    return [choice, ...p.standard.map((c) => c.id).filter((x) => x !== choice)];   // the chosen card first, the standard card for anything it does not price
  };
  const calcFromMeasurements = async () => {
    setRc((x) => ({ ...x, busy: true, msg: "", unpriced: [], notes: [] }));
    try {
      const { cards, items } = await loadCards();
      const p = pickCards(cards, order.customer_name, todayStr());
      const ids = idsFor(cards);
      if (!ids.length) return setRc((x) => ({ ...x, busy: false, msg: "No rate card is in force for this customer. Add one in CRM & Sales → Rate Card (or save a Price Estimate with this customer's name)." }));
      const students = await fetchAll(() => supabase.from("measurement_students").select("id, class_name").eq("order_id", order.id));
      const merged = mergedItems(ids, cards, items);
      const needSizes = merged.some((i) => parseSizes(i.sizes).length);
      let records = [];
      if (needSizes && students.length) {
        const sid = students.map((x) => x.id);
        for (let k = 0; k < sid.length; k += 150) {
          const { data, error } = await supabase.from("measurement_records").select("student_id, item, size").in("student_id", sid.slice(k, k + 150));
          if (error) throw error;
          records = records.concat(data || []);
        }
      }
      const r = buildLines(merged, students, { orderItems: order.items || [], records });
      const auto = r.lines.map((l) => ({ ...l, auto: true }));
      const manual = lines.filter((l) => !l.auto && (l.class_from === undefined || l.class_from === null));
      setLines([...auto, ...manual]);
      const used = choice === "auto" ? (p.customer[0] || p.standard[0]) : cards.find((c) => c.id === choice);
      if (used && used.gst_percent !== null && used.gst_percent !== undefined) setF((x) => ({ ...x, gst_percent: used.gst_percent }));
      const cardName = ids.map((id) => cards.find((c) => c.id === id)?.name).filter(Boolean).join(" + ");
      let msg = "";
      if (!auto.length) msg = `${cardName} has ${merged.length} product${merged.length === 1 ? "" : "s"}, but none matched this order. ${students.length ? "" : "No measurements are uploaded for it, and "}${(order.items || []).length ? `the order's items (${(order.items || []).map((x) => x.description).join(", ")}) did not match a product by garment name (T-shirt / Pant / Short / Skirt).` : "the order has no items."} Use "Add a product from the rate card" below, or set the garment on the rate card product.`;
      else if (auto.some((l) => l.from_order)) msg = `Priced from the order's items (no class-wise products matched).${r.unmatchedOrder.length ? ` Not on the rate card: ${r.unmatchedOrder.join(", ")}.` : ""}`;
      setRc((x) => ({ ...x, busy: false, students: r.total, unpriced: r.unpriced, notes: r.notes, cardId: used?.id || null, cardName, msg }));
    } catch (e) { setRc((x) => ({ ...x, busy: false, msg: e.message })); }
  };
  // price automatically when the agreement is opened (nothing saved yet) and whenever another rate card is chosen
  const firstRun = useRef(true);
  useEffect(() => {
    if (loading) return;
    if (firstRun.current) { firstRun.current = false; if (saved && (saved.rate_lines || []).length) return; if (saved && saved.item_rates && (saved.item_rates || []).some((r) => Number(r.rate) > 0)) return; }
    calcFromMeasurements();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, choice]);
  // is there a saved product design (Order Spec) to print?
  const [design, setDesign] = useState(undefined);
  useEffect(() => {
    supabase.from("order_specs").select("spec").eq("order_id", order.id).maybeSingle().then(({ data }) => {
      const sp = data?.spec || null;
      const names = !sp ? [] : [["tshirt", "T-shirt"], ["pant", "Pant"]].filter(([k]) => sp[k] && sp[k].enabled !== false).map(([, n]) => n).concat((sp.variants || []).filter((v) => v && v.enabled !== false).map((v) => `${v.kind === "pant" ? "Pant" : "T-shirt"}${v.label ? ` (${v.label})` : ""}`)).concat((sp.others || []).filter((o) => o && o.enabled !== false).map((o) => o.name || o.type || "Garment"));
      setDesign(names);
    });
  }, [order.id]);
  const addCardLine = async () => {
    const { cards, items } = await loadCards();
    const it = mergedItems(idsFor(cards), cards, items).find((x) => x.id === pickItem);
    if (!it) return;
    setLines((l) => [...l, { label: itemLabel(it) + (itemExtra(it) ? ` (${itemExtra(it)})` : ""), qty: 1, rate: rateForQty(it, 1), source: it.source || "" }]);
    setPickItem("");
  };
  const cardItems = (() => {
    if (!rc.cards) return [];
    return mergedItems(idsFor(rc.cards), rc.cards, rc.items);
  })();
  useEffect(() => { loadCards().catch(() => {}); /* eslint-disable-next-line */ }, []);
  const updLine = (i, patch) => setLines((l) => l.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const updateRate = (idx, rate) => setRates(rates.map((r, i) => (i === idx ? { ...r, rate } : r)));

  const generate = async (e) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      order_id: order.id,
      ...f,
      gst_percent: Number(f.gst_percent) || 0,
      advance_pct: Number(f.advance_pct) || 0,
      before_dispatch_pct: Number(f.before_dispatch_pct) || 0,
      balance_pct: Number(f.balance_pct) || 0,
      balance_days: Number(f.balance_days) || 0,
      unclaimed_goods_days: Number(f.unclaimed_goods_days) || 0,
      item_rates: rates.map((r) => ({ description: r.description, rate: Number(r.rate) || 0 })),
      rate_lines: lines.filter((l) => String(l.label || "").trim() && Number(l.qty) > 0).map((l) => ({ label: String(l.label).trim(), qty: Number(l.qty), rate: Number(l.rate) || 0, ...(l.class_from !== undefined && l.class_from !== null ? { class_from: l.class_from, class_to: l.class_to } : {}), ...(l.source ? { source: l.source } : {}), ...(l.auto ? { auto: true } : {}) })),
      rate_card_id: rc.cardId || null,
    };
    const { data, error } = saved
      ? await supabase.from("order_agreements").update(payload).eq("id", saved.id).select().single()
      : await supabase.from("order_agreements").insert(payload).select().single();
    setSaving(false);
    if (error) {
      alert(`Couldn't generate agreement:\n${error.message}`);
      return;
    }
    setAgreement(data);
  };

  if (agreement) {
    return <PrintAgreement agreement={agreement} order={order} settings={settings} onClose={onClose} />;
  }

  return (
    <Modal title={`Order agreement — ${order.order_number}`} onClose={onClose}>
      <form onSubmit={generate}>
        {loading && <p className="text-xs text-stone-400 mb-2">Loading saved details…</p>}
        {saved && (
          <div className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 text-xs text-indigo-900 px-3 py-2" data-testid="agr-saved">
            An agreement was already generated on {new Date(saved.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}. Its details are filled in below — change the rates, GST or payment terms and press <b>Save &amp; view agreement</b>.
            {(order.agreement_status === "Agreed" || order.agreement_status === "Sent") && <div className="mt-1 text-amber-800">The customer has already been sent / agreed to this agreement ({order.agreement_status}). If you change the prices, send it to them again.</div>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Agreement date">
            <input type="date" className={inputCls} value={f.agreement_date} onChange={(e) => setF({ ...f, agreement_date: e.target.value })} />
          </Field>
          <Field label="Quotation No.">
            <input className={inputCls} value={f.quotation_no} onChange={(e) => setF({ ...f, quotation_no: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Supplier GSTIN">
            <GstInput value={f.supplier_gstin || ""} onChange={(v) => setF((p) => ({ ...p, supplier_gstin: v }))} />
          </Field>
          <Field label="Supplier contact">
            <input className={inputCls} value={f.supplier_contact} onChange={(e) => setF({ ...f, supplier_contact: e.target.value })} />
          </Field>
        </div>

        <div className="border-t border-stone-200 my-3 pt-3">
          <span className="block text-xs font-semibold text-stone-700 mb-2">School / customer details</span>
          <Field label="School address">
            <textarea rows={2} className={inputCls} value={f.school_address} onChange={(e) => setF({ ...f, school_address: e.target.value })} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Contact person">
              <input className={inputCls} value={f.contact_person} onChange={(e) => setF({ ...f, contact_person: e.target.value })} />
            </Field>
            <Field label="Mobile">
              <input className={inputCls} value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} />
            </Field>
            <Field label="Customer GSTIN (optional)">
              <GstInput value={f.customer_gstin || ""} onChange={(v) => setF((p) => ({ ...p, customer_gstin: v }))} />
            </Field>
          </div>
        </div>

        <div className="border-t border-stone-200 my-3 pt-3" data-testid="agr-ratecard">
          <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
            <span className="text-xs font-semibold text-stone-700">Order value from Measurements × Rate Card</span>
            <Btn variant="ghost" onClick={calcFromMeasurements} disabled={rc.busy} data-testid="agr-calc">{rc.busy ? "Calculating…" : lines.length ? "Recalculate from measurements" : "Calculate from measurements"}</Btn>
          </div>
          <p className="text-[11px] text-stone-500 mb-2">Counts the students in each class from the uploaded measurements and multiplies by the rate-card price for that class group (a customer-specific card wins over the standard one).</p>
          <Field label="Rate card to use">
            <select className={inputCls} value={choice} onChange={(e) => setChoice(e.target.value)} data-testid="agr-card-choice">
              <option value="auto">Automatic — this customer's card, else the standard card</option>
              {(rc.cards || []).filter((c) => c.is_active !== false).map((c) => <option key={c.id} value={c.id}>{c.kind === "customer" ? `Customer card — ${c.customer_name}: ${c.name}` : `Standard — ${c.name}`}</option>)}
            </select>
          </Field>
          {rc.msg && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-2" data-testid="agr-rc-msg">{rc.msg}</p>}
          {(rc.notes || []).length > 0 && <p className="text-xs text-amber-800 mb-1">{rc.notes.join(" · ")}</p>}
          {rc.cardName && <p className="text-xs text-emerald-800 mb-1">Priced from: {rc.cardName} · {rc.students} students measured</p>}
          {rc.unpriced.length > 0 && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-2" data-testid="agr-unpriced">Not priced (no rate-card product for these classes): {rc.unpriced.map((u) => `${u.cls} (${u.count})`).join(", ")}. Add a line below if they should be charged.</p>}
          {lines.length > 0 && (
            <div className="overflow-x-auto max-w-full mb-2"><table className="w-full text-sm">
              <thead className="text-xs text-stone-500 uppercase"><tr><th className="text-left py-1">Item</th><th className="text-right w-20">Qty</th><th className="text-right w-24">Rate ₹</th><th className="text-right w-24">Amount</th><th className="w-6"></th></tr></thead>
              <tbody>{lines.map((l, i) => (
                <tr key={i} data-testid="agr-line">
                  <td className="pr-2 py-1"><textarea rows={2} className={inputCls + " !py-1 text-xs"} value={l.label} onChange={(e) => updLine(i, { label: e.target.value })} aria-label="Line item" /></td>
                  <td className="pr-1"><input type="number" min="0" className={inputCls + " !py-1 text-right"} value={l.qty} onChange={(e) => updLine(i, { qty: e.target.value })} aria-label="Line qty" /></td>
                  <td className="pr-1"><input type="number" min="0" className={inputCls + " !py-1 text-right"} value={l.rate} onChange={(e) => updLine(i, { rate: e.target.value })} aria-label="Line rate" /></td>
                  <td className="text-right font-mono text-xs">{fmtMoney((Number(l.qty) || 0) * (Number(l.rate) || 0))}</td>
                  <td><button type="button" className="text-stone-400 hover:text-rose-600 text-xs" onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Remove line">✕</button></td>
                </tr>))}
              </tbody>
              <tfoot><tr><td colSpan={3} className="text-right text-xs font-semibold pt-1">Order value (before GST)</td><td className="text-right font-mono font-semibold pt-1" data-testid="agr-lines-total">{fmtMoney(linesTotal(lines))}</td><td></td></tr></tfoot>
            </table></div>
          )}
          <div className="flex gap-2 flex-wrap items-center">
            <select className={inputCls + " !w-auto max-w-[260px]"} value={pickItem} onFocus={() => loadCards().catch(() => {})} onChange={(e) => setPickItem(e.target.value)} aria-label="Add a rate card product">
              <option value="">+ Add a product from the rate card…</option>{cardItems.map((i) => <option key={i.id} value={i.id}>{itemLabel(i)}{itemExtra(i) ? ` (${itemExtra(i)})` : ""} — {fmtMoney(i.rate)}</option>)}
            </select>
            {pickItem && <Btn variant="ghost" onClick={addCardLine}>Add line</Btn>}
            <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => setLines([...lines, { label: "", qty: "", rate: "" }])}>+ Blank line</button>
          </div>
          {design !== undefined && (design.length > 0
            ? <p className="text-xs text-emerald-800 mt-3" data-testid="agr-design-ok">Product design on file: {design.join(", ")} — it prints as its own page in the agreement.</p>
            : <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-3" data-testid="agr-design-missing">No product design is saved for this order yet, so nothing can print. Open the order's <b>Order Spec</b>, fill in the T-shirt / pant design and press <b>Save</b>, then generate the agreement again.</p>)}
          <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={!!f.show_spec} onChange={(e) => setF({ ...f, show_spec: e.target.checked })} data-testid="agr-show-spec" /> Include the product design &amp; specification (Order Spec) in the agreement</label>
        </div>

        {lines.length === 0 && <div className="border-t border-stone-200 my-3 pt-3">
          <span className="block text-xs font-semibold text-stone-700 mb-2">Rate per item (for this order)</span>
          {rates.length === 0 && <p className="text-xs text-stone-400">This order has no items yet.</p>}
          {rates.map((r, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_100px] gap-2 mb-2 items-center">
              <span className="text-sm">{r.description}</span>
              <input type="number" min="0" placeholder="Rate ₹" className={inputCls} value={r.rate} onChange={(e) => updateRate(idx, e.target.value)} />
            </div>
          ))}
          </div>}
        <div className="border-t border-stone-200 my-3 pt-3">
          <Field label="GST %">
            <input type="number" min="0" className={inputCls + " w-24"} value={f.gst_percent} onChange={(e) => setF({ ...f, gst_percent: e.target.value })} />
          </Field>
        </div>

        <div className="border-t border-stone-200 my-3 pt-3">
          <span className="block text-xs font-semibold text-stone-700 mb-2">Payment terms</span>
          <div className="grid grid-cols-4 gap-2">
            <Field label="Advance %">
              <input type="number" min="0" className={inputCls} value={f.advance_pct} onChange={(e) => setF({ ...f, advance_pct: e.target.value })} />
            </Field>
            <Field label="Before dispatch %">
              <input type="number" min="0" className={inputCls} value={f.before_dispatch_pct} onChange={(e) => setF({ ...f, before_dispatch_pct: e.target.value })} />
            </Field>
            <Field label="Balance %">
              <input type="number" min="0" className={inputCls} value={f.balance_pct} onChange={(e) => setF({ ...f, balance_pct: e.target.value })} />
            </Field>
            <Field label="...within days">
              <input type="number" min="0" className={inputCls} value={f.balance_days} onChange={(e) => setF({ ...f, balance_days: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-2">
            <Field label="Transportation">
              <select className={inputCls} value={f.transportation} onChange={(e) => setF({ ...f, transportation: e.target.value })}>
                <option>Included in price</option>
                <option>Payable separately</option>
                <option>As mutually agreed</option>
              </select>
            </Field>
            <Field label="Unclaimed goods — storage charge after (days)">
              <input type="number" min="0" className={inputCls} value={f.unclaimed_goods_days} onChange={(e) => setF({ ...f, unclaimed_goods_days: e.target.value })} />
            </Field>
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving || loading}>{saving ? "Saving…" : saved ? "Save & view agreement" : "Generate agreement"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

export function PrintAgreement({ agreement, order, settings, onClose }) {
  const items = order.items || [];
  const aLines = (agreement.rate_lines || []).filter((l) => Number(l.qty) > 0);
  const useLines = aLines.length > 0;
  const [specRow, setSpecRow] = useState(null);
  const [specReady, setSpecReady] = useState(agreement.show_spec === false);
  useEffect(() => {
    if (agreement.show_spec === false) return;
    supabase.from("order_specs").select("spec, photos").eq("order_id", order.id).maybeSingle().then(({ data }) => { setSpecRow(data || null); setSpecReady(true); });
  }, [order.id, agreement.show_spec]);
  const rateFor = (desc) => (agreement.item_rates || []).find((r) => r.description === desc)?.rate || 0;
  const totalQty = useLines ? aLines.reduce((s, l) => s + Number(l.qty), 0) : orderItemsRequired(items);
  const subtotal = useLines ? linesTotal(aLines) : items.reduce((s, it) => s + (Number(it.quantity) || 0) * rateFor(it.description), 0);
  const spec = specRow?.spec || {};
  const photos = specRow?.photos || {};
  const specKinds = ["tshirt", "pant"].filter((k) => spec[k] && spec[k].enabled !== false);
  const specVariants = (Array.isArray(spec.variants) ? spec.variants : []).filter((v) => v && v.enabled !== false);
  const specOthers = (spec.others || []).filter((x) => x && x.enabled !== false);
  const hasSpec = agreement.show_spec !== false && (specKinds.length > 0 || specVariants.length > 0 || specOthers.length > 0);
  const gstAmount = (subtotal * Number(agreement.gst_percent || 0)) / 100;
  const grandTotal = subtotal + gstAmount;
  const businessName = settings?.business_name || "TandP Textiles";
  const businessAddress = settings?.address || "";

  return (
    <PrintSheet>
      <div className="no-print sticky top-0 flex justify-end gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <Btn variant="ghost" onClick={onClose}><X size={14} /> Close</Btn>
        <Btn disabled={!specReady} onClick={() => window.print()}><FileText size={14} /> {specReady ? "Print / Download" : "Loading design…"}</Btn>
      </div>

      <div id="print-agreement" className="print-page max-w-2xl mx-auto p-8 text-[12px] leading-relaxed">
        <PrintFrame header={<PrintHeader name={businessName.toUpperCase()} subtitle="SCHOOL UNIFORMS • GARMENT MANUFACTURING" address={businessAddress || "Chinthavaram Ponnavolu Road, Chillakuru Mandal, Nellore District, Andhra Pradesh - 524412"} phone={settings?.phone} gstin={settings?.gstin} />}>

        <h2 className="text-center text-base font-bold my-3">SCHOOL UNIFORM ORDER CONFIRMATION &amp; SUPPLY AGREEMENT</h2>

        <div className="flex justify-between text-xs mb-3">
          <span>Agreement Date: {agreement.agreement_date}</span>
          <span>Order / PO No.: {order.order_number}</span>
        </div>
        <div className="flex justify-between text-xs mb-3">
          <span>Quotation No.: {agreement.quotation_no || "—"}</span>
          <span>Expected Delivery: {order.due_date || "—"}</span>
        </div>

        <p className="font-bold mt-3 mb-1">1. PARTIES</p>
        <div className="grid grid-cols-2 gap-4 text-xs mb-3">
          <div>
            <p className="font-semibold">SUPPLIER / MANUFACTURER</p>
            <p>{businessName}</p>
            <p>{businessAddress}</p>
            <p>GSTIN: {agreement.supplier_gstin || "—"}</p>
            <p>Contact: {agreement.supplier_contact || "—"}</p>
          </div>
          <div>
            <p className="font-semibold">CUSTOMER / SCHOOL</p>
            <p>School Name: {order.customer_name}</p>
            <p>Address: {agreement.school_address || "—"}</p>
            <p>Contact Person: {agreement.contact_person || "—"}</p>
            <p>Mobile: {agreement.mobile || "—"} {agreement.customer_gstin ? `· GSTIN: ${agreement.customer_gstin}` : ""}</p>
          </div>
        </div>

        <p className="font-bold mb-1">2. ORDER CONFIRMATION</p>
        <table className="w-full border border-stone-500 border-collapse text-xs mb-1">
          <thead>
            <tr className="bg-stone-100">
              <th className="border border-stone-500 px-1.5 py-1 text-left">Item</th>
              <th className="border border-stone-500 px-1.5 py-1 text-right">Qty</th>
              <th className="border border-stone-500 px-1.5 py-1 text-right">Rate</th>
              <th className="border border-stone-500 px-1.5 py-1 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {useLines && aLines.map((l, i) => (
              <tr key={i} data-testid="print-line">
                <td className="border border-stone-500 px-1.5 py-1">{l.label}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{l.qty}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{fmtMoney(l.rate)}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{fmtMoney(Number(l.qty) * Number(l.rate))}</td>
              </tr>
            ))}
            {!useLines && items.map((it) => (
              <tr key={it.description}>
                <td className="border border-stone-500 px-1.5 py-1">{it.description}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{it.quantity}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{fmtMoney(rateFor(it.description))}</td>
                <td className="border border-stone-500 px-1.5 py-1 text-right">{fmtMoney((Number(it.quantity) || 0) * rateFor(it.description))}</td>
              </tr>
            ))}
            <tr className="font-semibold bg-stone-50">
              <td className="border border-stone-500 px-1.5 py-1">TOTAL</td>
              <td className="border border-stone-500 px-1.5 py-1 text-right">{totalQty}</td>
              <td className="border border-stone-500 px-1.5 py-1"></td>
              <td className="border border-stone-500 px-1.5 py-1 text-right">{fmtMoney(subtotal)}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-xs mb-3">GST: {agreement.gst_percent}% ({fmtMoney(gstAmount)}) &nbsp; Grand Total: <b>{fmtMoney(grandTotal)}</b></p>
        <p className="text-[11px] text-stone-500 mb-3">The quotation / purchase order, approved sample and order/size schedule form part of this Agreement.</p>

        <Clause n="3" title="DESIGN AND SAMPLE APPROVAL">
          Uniforms will be manufactured according to the approved design, fabric, colour, logo, embroidery/printing, stitching pattern and specifications. Where
          applicable, a sample will be provided for approval before bulk production. Bulk production will follow the approved sample; changes after approval may
          cause additional cost and/or delay.
        </Clause>
        <Clause n="4" title="FABRIC, COLOUR AND SPECIFICATIONS">
          Minor variations in fabric texture, colour, printing, embroidery and dye lots may occur. The Supplier will make reasonable efforts to maintain consistency
          with the approved sample.
        </Clause>
        <Clause n="5" title="SIZE AND QUANTITY">
          The Customer shall provide final size-wise quantities before bulk production and is responsible for verifying them. Changes after production starts are
          subject to availability and may incur additional charges. Customized uniforms may not be returnable merely due to a change of requirement.
        </Clause>
        <Clause n="6" title="PAYMENT TERMS">
          Advance: {agreement.advance_pct}% &nbsp; Before/At Dispatch: {agreement.before_dispatch_pct}% &nbsp; Balance: {agreement.balance_pct}% within{" "}
          {agreement.balance_days} days of delivery. Production may commence after receipt of the agreed advance. The Supplier may hold production/delivery for
          delayed payments.
        </Clause>
        <Clause n="7" title="DELIVERY">
          Delivery depends on timely approval, size confirmation, quantity and payment. Customer-caused delays may extend delivery. The Supplier is not responsible
          for delays beyond reasonable control, including transport disruption, natural disasters, strikes, government restrictions, material shortages or force
          majeure.
        </Clause>
        <Clause n="8" title="INSPECTION AND ACCEPTANCE">
          The Customer shall inspect goods within 7 days of delivery. Shortage, manufacturing defect or discrepancy must be reported in writing with reasonable
          details and photographs where applicable. Otherwise goods will be considered accepted, except defects not reasonably identifiable on inspection.
        </Clause>
        <Clause n="9" title="DEFECTIVE GOODS">
          For a genuine manufacturing defect, the Supplier may repair, replace or provide an appropriate adjustment/credit. Normal wear and tear, improper washing,
          misuse, alteration or incorrect handling are excluded.
        </Clause>
        <Clause n="10" title="CANCELLATION OF ORDER">
          Once bulk production has commenced, cancellation requires written consent. For customized uniforms, the Customer shall be responsible for fabric,
          printing, embroidery, stitching, production and other costs already incurred if cancelled or substantially reduced. Advance may be adjusted against such
          costs.
        </Clause>
        <Clause n="11" title="PRICE CHANGES">
          Prices are based on confirmed specifications and quantities. Changes to design, fabric, quantity, printing, embroidery, accessories or specifications may
          result in revised pricing.
        </Clause>
        <Clause n="12" title="LOGO, DESIGN AND CUSTOMER MATERIAL">
          The Customer confirms it has the right to provide and authorize use of the school's name, logo, emblem, artwork and other materials. The Customer is
          responsible for third-party claims arising from Customer-supplied materials.
        </Clause>
        <Clause n="13" title="TRANSPORTATION">
          Transportation: {agreement.transportation}. Responsibility after delivery to the Customer or its authorized transporter shall be as mutually agreed.
        </Clause>
        <Clause n="14" title="UNCLAIMED / DELAYED GOODS">
          If completed goods remain uncollected for more than {agreement.unclaimed_goods_days} days after notification, the Supplier may charge reasonable storage
          and handling costs.
        </Clause>
        <Clause n="15" title="CONFIDENTIALITY">
          Both Parties shall keep commercially sensitive information, pricing, designs and business information confidential, except where disclosure is required
          by law.
        </Clause>
        <Clause n="16" title="DISPUTE RESOLUTION">
          The Parties shall first attempt to resolve disputes through mutual discussion. If unresolved, the matter shall be subject to applicable Indian law and
          courts having appropriate jurisdiction at Nellore, Andhra Pradesh.
        </Clause>
        <Clause n="17" title="ENTIRE AGREEMENT">
          This Agreement, quotation, purchase order, approved sample, size schedule and written specifications constitute the understanding between the Parties.
          Amendments should be made in writing and acknowledged by both Parties.
        </Clause>

        </PrintFrame>
        {hasSpec && (
          <div style={{ breakBefore: "page", pageBreakBefore: "always" }} data-testid="print-spec">
            <PrintFrame header={<PrintHeader name={businessName.toUpperCase()} subtitle="SCHOOL UNIFORMS • GARMENT MANUFACTURING" address={businessAddress || "Chinthavaram Ponnavolu Road, Chillakuru Mandal, Nellore District, Andhra Pradesh - 524412"} phone={settings?.phone} gstin={settings?.gstin} />}>
              <h2 className="text-center text-base font-bold my-3">PRODUCT DESIGN &amp; SPECIFICATION</h2>
              <p className="text-xs mb-3">Order / PO No.: {order.order_number} · {order.customer_name}. This is the design the Customer is approving; bulk production follows it.</p>
              <div className="space-y-3">
                {specKinds.map((k) => <GarmentBlock key={k} kind={k} spec={spec[k]} photos={photos[k] || []} />)}
                {specVariants.map((v) => <GarmentBlock key={v.id} kind={v.kind} spec={v} photos={photos[`v:${v.id}`] || []} />)}
                {specOthers.map((x) => <OtherBlock key={x.id} other={x} photos={photos[`other-${x.id}`] || []} />)}
              </div>
            </PrintFrame>
          </div>
        )}
        {/* ===== PAGE 2 (the company header repeats on every printed page) ===== */}
        {/* part 2 is its own framed block that always starts on a fresh page, with the same company header */}
        <div style={{ breakBefore: "page", pageBreakBefore: "always" }}>
        <PrintFrame header={<PrintHeader name={businessName.toUpperCase()} subtitle="SCHOOL UNIFORMS • GARMENT MANUFACTURING" address={businessAddress || "Chinthavaram Ponnavolu Road, Chillakuru Mandal, Nellore District, Andhra Pradesh - 524412"} phone={settings?.phone} gstin={settings?.gstin} />}>
        <h2 className="text-center text-base font-bold my-3">ORDER / SIZE SCHEDULE &amp; SIGNATURE PAGE</h2>

        <p className="font-bold mb-1">A. CUSTOMER &amp; ORDER DETAILS</p>
        <div className="text-xs mb-3 space-y-0.5">
          <p>School Name: {order.customer_name}</p>
          <p>School Address: {agreement.school_address || "—"}</p>
          <p>Contact Person: {agreement.contact_person || "—"} &nbsp; Mobile: {agreement.mobile || "—"}</p>
          <p>PO / Order No.: {order.order_number} &nbsp; Order Date: {order.order_date}</p>
          <p>Quotation No.: {agreement.quotation_no || "—"} &nbsp; Delivery Date: {order.due_date || "—"}</p>
        </div>

        <p className="font-bold mb-1">B. SIZE-WISE ORDER SCHEDULE</p>
        <table className="w-full border border-stone-500 border-collapse text-[10px] mb-3">
          <thead>
            <tr className="bg-stone-100">
              <th className="border border-stone-500 px-1 py-1">Item</th>
              <th className="border border-stone-500 px-1 py-1">2XS</th>
              <th className="border border-stone-500 px-1 py-1">XS</th>
              <th className="border border-stone-500 px-1 py-1">S</th>
              <th className="border border-stone-500 px-1 py-1">M</th>
              <th className="border border-stone-500 px-1 py-1">L</th>
              <th className="border border-stone-500 px-1 py-1">XL</th>
              <th className="border border-stone-500 px-1 py-1">2XL</th>
              <th className="border border-stone-500 px-1 py-1">Total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.description}>
                <td className="border border-stone-500 px-1 py-2">{it.description}</td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2"></td>
                <td className="border border-stone-500 px-1 py-2 text-right">{it.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[10px] text-stone-500 mb-3">Size-wise breakdown to be filled in by hand and attached, or completed before bulk production.</p>

        <p className="font-bold mb-1">C. SPECIFICATION / APPROVAL CHECKLIST</p>
        <div className="grid grid-cols-2 gap-1 text-xs mb-4">
          <p>Fabric approved ☐ Yes ☐ No</p>
          <p>Colour approved ☐ Yes ☐ No</p>
          <p>Sample approved ☐ Yes ☐ No</p>
          <p>Logo/artwork approved ☐ Yes ☐ No</p>
          <p>Size chart approved ☐ Yes ☐ No</p>
          <p>Quantity confirmed ☐ Yes ☐ No</p>
          <p>Printing / embroidery ☐ Included ☐ N/A</p>
          <p>Transport ☐ Included ☐ Extra</p>
        </div>

        <p className="font-bold mb-1">D. CUSTOMER CONFIRMATION</p>
        <p className="text-xs mb-4">
          I/We confirm that the order details, quantities, sizes, specifications, prices, payment terms and delivery conditions have been reviewed and accepted.
          The approved sample and this schedule shall be treated as the basis for bulk production.
        </p>

        <div className="grid grid-cols-2 gap-8 text-xs mt-6">
          <div>
            <p className="font-semibold mb-6">FOR {businessName.toUpperCase()}</p>
            <p className="border-t border-stone-400 pt-1">Signature</p>
            <p className="mt-4">Name: _______________________</p>
            <p>Designation: _______________________</p>
            <p>Date: ___ / ___ / ______</p>
            <p className="mt-2 text-stone-400">Company Seal</p>
          </div>
          <div>
            <p className="font-semibold mb-6">FOR CUSTOMER / SCHOOL</p>
            <p className="border-t border-stone-400 pt-1">Signature</p>
            <p className="mt-4">Authorized Person: _______________________</p>
            <p>Designation: _______________________</p>
            <p>Date: ___ / ___ / ______</p>
            <p className="mt-2 text-stone-400">School Seal</p>
          </div>
        </div>
        </PrintFrame>
        </div>
      </div>
    </PrintSheet>
  );
}

function Clause({ n, title, children }) {
  return (
    <div className="mb-2">
      <p><span className="font-bold">{n}. {title}.</span> <span>{children}</span></p>
    </div>
  );
}
