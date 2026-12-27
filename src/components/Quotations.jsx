import { useEffect, useState } from "react";
import { Plus, Trash2, X, Printer, Send, Pencil } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Modal, Field, inputCls, Btn } from "./ui";
import GstInput from "./GstInput";
import RateCardPicker from "./RateCardPicker";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { fmtMoney, gstBreakup, itemsTotal, todayStr } from "../lib/helpers";

export const DEFAULT_QUOTE_TERMS = "1. Prices are per piece, as listed above.\n2. Delivery within the agreed time after order confirmation and advance payment.\n3. Advance as agreed at order confirmation; balance before dispatch.\n4. This quotation is valid until the date shown.";
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const blankItem = () => ({ description: "", quantity: "", price: "", gst_rate: 0, tiers: [] });

// Is this paper a quotation (prices only, no total) or an invoice (quantities, amounts and a total)?
export function AskDocKind({ onPick, onClose }) {
  return (
    <Modal title="Quotation or invoice?" onClose={onClose}>
      <p className="text-sm text-stone-600 mb-4">A <b>quotation</b> lists the price of each item or set and does <b>not</b> calculate a total. An <b>invoice</b> shows quantities, amounts and the total.</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" data-testid="kind-quotation" onClick={() => onPick("quotation")} className="border-2 border-indigo-900 rounded-xl p-4 text-left hover:bg-indigo-50"><div className="font-semibold text-indigo-900">Quotation</div><div className="text-xs text-stone-500 mt-1">Prices only — no total</div></button>
        <button type="button" data-testid="kind-invoice" onClick={() => onPick("invoice")} className="border-2 border-stone-300 rounded-xl p-4 text-left hover:bg-stone-50"><div className="font-semibold">Invoice</div><div className="text-xs text-stone-500 mt-1">Quantities, amounts and total</div></button>
      </div>
    </Modal>
  );
}

// "LKG, UKG, Pre-primary — 350", "1st to 5th — 370", "6th to 10th — 400": a price for each set, instead of one rate
export const CLASS_TIERS = ["LKG, UKG, Pre-primary", "1st to 5th", "6th to 10th"];
export const cleanTiers = (tiers) => (tiers || []).filter((t) => String(t.label || "").trim() && Number(t.price) > 0).map((t) => ({ label: String(t.label).trim(), price: Number(t.price), qty: Number(t.qty) > 0 ? Number(t.qty) : null }));
export function SetPrices({ tiers = [], onChange, defaultPrice = "" }) {
  const upd = (i, patch) => onChange(tiers.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  return (
    <div className="mt-1 mb-2 pl-3 border-l-2 border-indigo-100" data-testid="set-prices">
      <div className="text-[11px] text-stone-500 mb-1">Price for each set (e.g. LKG, UKG, Pre-primary 350 · 1st to 5th 370 · 6th to 10th 400). Quantity is optional and only used on an invoice.</div>
      {tiers.map((t, i) => (
        <div key={i} className="grid grid-cols-12 gap-2 mb-1.5 items-center" data-testid="set-price-row">
          <input className={inputCls + " col-span-12 sm:col-span-6"} placeholder="Set / class group" value={t.label || ""} onChange={(e) => upd(i, { label: e.target.value })} aria-label="Set name" />
          <input type="number" min="0" className={inputCls + " col-span-5 sm:col-span-3"} placeholder="Price ₹" value={t.price ?? ""} onChange={(e) => upd(i, { price: e.target.value })} aria-label="Set price" />
          <input type="number" min="0" className={inputCls + " col-span-5 sm:col-span-2"} placeholder="Qty" value={t.qty ?? ""} onChange={(e) => upd(i, { qty: e.target.value })} aria-label="Set quantity" />
          <button type="button" onClick={() => onChange(tiers.filter((_, k) => k !== i))} className="col-span-2 sm:col-span-1 text-stone-400 hover:text-rose-600" aria-label="Remove set"><Trash2 size={14} /></button>
        </div>
      ))}
      <div className="flex gap-3 flex-wrap">
        <button type="button" onClick={() => onChange([...tiers, { label: "", price: "", qty: "" }])} className="text-xs text-indigo-700 hover:underline" data-testid="add-set-price">+ Add a set price</button>
        {tiers.every((t) => !String(t.label || "").trim()) && <button type="button" onClick={() => onChange(CLASS_TIERS.map((label) => ({ label, price: defaultPrice, qty: "" })))} className="text-xs text-indigo-700 hover:underline" data-testid="add-class-sets">+ School class groups</button>}
      </div>
    </div>
  );
}

// total of an invoice: items with a quantity × rate, plus set prices that have a quantity
export const invoiceItems = (items) => (items || []).flatMap((it) => {
  const t = cleanTiers(it.tiers);
  if (t.length) return t.filter((x) => x.qty).map((x) => ({ ...it, description: `${it.description} — ${x.label}`, quantity: x.qty, price: x.price, tiers: undefined }));
  return Number(it.quantity) > 0 ? [it] : [];
});

export const quoteTotal = (q) => gstBreakup(invoiceItems(q.items), q.gst_type || "").total;

// Create / edit a quotation for a lead. "Save" keeps a draft; "Save & mark sent" also logs a Quotation activity (the lead moves to "Quotation Sent").
export function QuotationModal({ lead, quote, profile, onClose, onSaved }) {
  const [f, setF] = useState(() => quote ? {
    ...quote, items: quote.items?.length ? quote.items : [blankItem()], valid_until: quote.valid_until || "", customer_gstin: quote.customer_gstin || "", terms: quote.terms ?? DEFAULT_QUOTE_TERMS,
  } : {
    quote_date: todayStr(), valid_until: addDays(todayStr(), 15), customer_name: lead.company_name || "", customer_address: lead.address || "", customer_gstin: "",
    items: [blankItem()], gst_type: "", terms: DEFAULT_QUOTE_TERMS, notes: "", status: "Draft",
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [pickRc, setPickRc] = useState(false);
  const fromRateCard = (lines, info) => setF((p) => ({
    ...p,
    items: [...p.items.filter((it) => it.description.trim() || Number(it.quantity) > 0 || cleanTiers(it.tiers).length), ...lines],
    notes: p.notes || info.notes || "",
    valid_until: info.valid_to && (!p.valid_until || info.valid_to < p.valid_until) ? info.valid_to : p.valid_until,
  }));
  const upd = (i, patch) => setF((p) => ({ ...p, items: p.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) }));
  const clean = f.items.filter((it) => it.description.trim() && (Number(it.quantity) > 0 || cleanTiers(it.tiers).length)).map((it) => {
    const tiers = cleanTiers(it.tiers);
    return { description: it.description.trim(), quantity: Number(it.quantity) || 0, price: Number(it.price) || 0, gst_rate: Number(it.gst_rate) || 0, ...(tiers.length ? { tiers } : {}) };
  });
  const gb = gstBreakup(invoiceItems(clean), f.gst_type);
  const save = async (markSent) => {
    setErr("");
    if (!f.customer_name.trim()) return setErr("Enter the customer name.");
    if (!clean.length) return setErr("Add at least one item with a quantity, or with set prices.");
    setSaving(true);
    const row = {
      lead_id: lead.id, quote_date: f.quote_date, valid_until: f.valid_until || null, customer_name: f.customer_name.trim(), customer_address: f.customer_address || null,
      customer_gstin: f.customer_gstin || null, items: clean, gst_type: f.gst_type, total: Math.round(gb.total * 100) / 100, terms: f.terms || null, notes: f.notes || null,
      status: markSent ? "Sent" : f.status === "Sent" ? "Sent" : "Draft", created_by: quote?.created_by || profile?.name || null,
    };
    const q = quote?.id ? await supabase.from("lead_quotations").update(row).eq("id", quote.id).select().single() : await supabase.from("lead_quotations").insert(row).select().single();
    if (q.error) { setSaving(false); return setErr(q.error.message); }
    if (markSent && quote?.status !== "Sent") {
      const { error } = await supabase.from("lead_activities").insert({
        lead_id: lead.id, kind: "Quotation", activity_date: todayStr(), notes: `Quotation ${q.data.quote_number} sent`, quotation_value: row.total, logged_by: profile?.name || null,
      });
      if (error) setErr("Saved, but couldn't log the activity: " + error.message);
    } else if (row.status === "Sent") await supabase.from("sales_leads").update({ quotation_value: row.total }).eq("id", lead.id);
    setSaving(false);
    onSaved(q.data);
    onClose();
  };
  return (
    <Modal title={quote ? `Quotation ${quote.quote_number}` : "New quotation"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Quotation date"><input type="date" className={inputCls} value={f.quote_date} onChange={(e) => setF({ ...f, quote_date: e.target.value })} /></Field>
        <Field label="Valid until"><input type="date" className={inputCls} value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></Field>
      </div>
      <Field label="Customer / school name"><input className={inputCls} value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value })} /></Field>
      <Field label="Address"><textarea rows={2} className={inputCls} value={f.customer_address || ""} onChange={(e) => setF({ ...f, customer_address: e.target.value })} /></Field>
      <Field label="Customer GSTIN (optional)"><GstInput value={f.customer_gstin} onChange={(v) => setF((p) => ({ ...p, customer_gstin: v }))} /></Field>
      <div className="flex items-center justify-between mb-1"><div className="text-xs font-medium text-stone-600">Items</div><button type="button" onClick={() => setPickRc(true)} className="text-xs text-indigo-700 hover:underline" data-testid="quote-from-ratecard">Fill from rate card</button></div>
      {f.items.map((it, i) => (
        <div key={i} data-testid="quote-item"><div className="grid grid-cols-12 gap-2 mb-2 items-center" data-testid="quote-row">
          <input className={inputCls + " col-span-12 sm:col-span-5"} placeholder="Item (e.g. School shirt, boys, half sleeve)" value={it.description} onChange={(e) => upd(i, { description: e.target.value })} />
          <input type="number" min="0" className={inputCls + " col-span-4 sm:col-span-2"} placeholder="Qty" value={it.quantity} onChange={(e) => upd(i, { quantity: e.target.value })} />
          <input type="number" min="0" step="0.01" className={inputCls + " col-span-4 sm:col-span-2"} placeholder="Rate ₹" value={it.price} onChange={(e) => upd(i, { price: e.target.value })} />
          {f.gst_type ? <input type="number" min="0" className={inputCls + " col-span-3 sm:col-span-2"} placeholder="GST %" value={it.gst_rate} onChange={(e) => upd(i, { gst_rate: e.target.value })} /> : <span className="col-span-2 text-right text-xs font-mono text-stone-500">{fmtMoney((Number(it.quantity) || 0) * (Number(it.price) || 0))}</span>}
          {f.items.length > 1 ? <button type="button" onClick={() => setF((p) => ({ ...p, items: p.items.filter((_, k) => k !== i) }))} className="col-span-1 text-stone-400 hover:text-rose-600 justify-self-end"><Trash2 size={15} /></button> : <span className="col-span-1" />}
        </div>
        {(it.tiers || []).length > 0
          ? <SetPrices tiers={it.tiers} onChange={(tiers) => upd(i, { tiers })} defaultPrice={it.price} />
          : <button type="button" onClick={() => upd(i, { tiers: [{ label: "", price: "", qty: "" }] })} className="text-[11px] text-indigo-700 hover:underline mb-2 -mt-1" data-testid="use-set-prices">Price by set instead (LKG, UKG… / 1st to 5th…)</button>}
        </div>
      ))}
      <button type="button" onClick={() => setF((p) => ({ ...p, items: [...p.items, blankItem()] }))} className="text-xs text-indigo-700 hover:underline mb-3">+ Add item</button>
      <Field label="GST on this quotation">
        <select className={inputCls} value={f.gst_type} onChange={(e) => setF({ ...f, gst_type: e.target.value })} aria-label="GST type">
          <option value="">No GST (prices are final)</option>
          <option value="intra">CGST + SGST (same state)</option>
          <option value="inter">IGST (other state)</option>
        </select>
      </Field>
      <div className="text-sm text-right mb-3 font-mono" data-testid="quote-total">{f.gst_type ? `Taxable ${fmtMoney(gb.taxable)} + GST ${fmtMoney(gb.gst)} = ` : ""}<b>Total {fmtMoney(gb.total)}</b> <span className="text-[11px] text-stone-400 font-sans">(for your records — a printed quotation shows no total)</span></div>
      <Field label="Terms & conditions"><textarea rows={4} className={inputCls} value={f.terms || ""} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
      <Field label="Notes (optional, printed)"><input className={inputCls} value={f.notes || ""} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {err && <p className="text-xs text-rose-600 mb-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-3">
        <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
        <Btn variant="ghost" disabled={saving} onClick={() => save(false)}>Save draft</Btn>
        <Btn disabled={saving} onClick={() => save(true)}><Send size={14} /> Save &amp; mark sent</Btn>
      </div>
      {pickRc && <RateCardPicker customerName={f.customer_name} onAdd={fromRateCard} onClose={() => setPickRc(false)} />}
    </Modal>
  );
}

export function PrintQuotation({ quote, settings, onClose }) {
  const [kind, setKind] = useState(null); // asked first: "quotation" (no total) or "invoice"
  if (!kind) return <AskDocKind onPick={setKind} onClose={onClose} />;
  const isQuote = kind === "quotation";
  const items = isQuote ? (quote.items || []) : invoiceItems(quote.items);
  const gb = gstBreakup(invoiceItems(quote.items), quote.gst_type || "");
  const hasGst = !!quote.gst_type;
  const th = "border border-stone-800 px-2 py-1.5 bg-stone-50 text-left";
  const td = "border border-stone-800 px-2 py-1.5";
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 flex justify-end gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <Btn variant="ghost" onClick={onClose}><X size={14} /> Close preview</Btn>
        <Btn onClick={() => window.print()}><Printer size={14} /> Print</Btn>
      </div>
      <div id="print-quotation" className="print-page max-w-2xl mx-auto"><div>
        <PrintFrame header={<PrintHeader name={settings.business_name || "T&P Textiles"} address={settings.address} phone={settings.phone} gstin={settings.gstin} />}>
          <h2 className="text-center text-lg font-bold uppercase tracking-wide mb-4" data-testid="doc-title">{isQuote ? "Quotation" : "Invoice"}</h2>
          <table className="w-full text-sm border border-stone-800 border-collapse mb-4"><tbody><tr>
            <td className={td + " font-semibold w-1/4 bg-stone-50"}>{isQuote ? "Quotation No." : "Ref. No."}</td><td className={td + " w-1/4"}>{quote.quote_number}</td>
            <td className={td + " font-semibold w-1/4 bg-stone-50"}>Date</td><td className={td + " w-1/4"}>{quote.quote_date}</td>
          </tr>{quote.valid_until && <tr><td className={td + " font-semibold bg-stone-50"}>Valid until</td><td className={td} colSpan={3}>{quote.valid_until}</td></tr>}</tbody></table>
          <table className="w-full text-sm border border-stone-800 border-collapse mb-4"><tbody><tr>
            <td className={td + " font-semibold w-1/4 bg-stone-50 align-top"}>To</td>
            <td className={td}><div className="font-semibold">{quote.customer_name}</div>{quote.customer_address && <div className="whitespace-pre-line">{quote.customer_address}</div>}{quote.customer_gstin && <div>GSTIN: {quote.customer_gstin}</div>}</td>
          </tr></tbody></table>
          {isQuote ? (
            <table className="w-full text-sm border border-stone-800 border-collapse mb-3" data-testid="quote-print-table">
              <thead><tr><th className={th}>#</th><th className={th}>Description</th><th className={th + " text-right"}>Price{hasGst ? " (+ GST)" : ""}</th></tr></thead>
              <tbody>
                {items.map((it, i) => {
                  const tiers = cleanTiers(it.tiers);
                  return tiers.length ? [
                    <tr key={i + "h"}><td className={td} rowSpan={tiers.length + 1}>{i + 1}</td><td className={td + " font-medium"} colSpan={2}>{it.description} <span className="text-[11px] font-normal text-stone-500">— price per set</span></td></tr>,
                    ...tiers.map((t, k) => <tr key={i + "t" + k}><td className={td + " pl-4"}>{t.label}</td><td className={td + " text-right"}>{fmtMoney(t.price)}</td></tr>),
                  ] : <tr key={i}><td className={td}>{i + 1}</td><td className={td}>{it.description}</td><td className={td + " text-right"}>{fmtMoney(it.price)} <span className="text-[11px] text-stone-500">per piece</span></td></tr>;
                })}
              </tbody>
            </table>
          ) : (
          <table className="w-full text-sm border border-stone-800 border-collapse mb-3">
            <thead><tr><th className={th}>#</th><th className={th}>Description</th><th className={th + " text-right"}>Qty</th><th className={th + " text-right"}>Rate</th>{hasGst && <th className={th + " text-right"}>GST %</th>}<th className={th + " text-right"}>Amount</th></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i}><td className={td}>{i + 1}</td><td className={td}>{it.description}</td><td className={td + " text-right"}>{it.quantity}</td><td className={td + " text-right"}>{fmtMoney(it.price)}</td>{hasGst && <td className={td + " text-right"}>{it.gst_rate || 0}</td>}<td className={td + " text-right"}>{fmtMoney((Number(it.quantity) || 0) * (Number(it.price) || 0))}</td></tr>
              ))}
              {hasGst && <tr><td className={td + " text-right"} colSpan={hasGst ? 5 : 4}>Taxable value</td><td className={td + " text-right"}>{fmtMoney(gb.taxable)}</td></tr>}
              {hasGst && gb.byRate.map((r) => quote.gst_type === "intra"
                ? [<tr key={r.rate + "c"}><td className={td + " text-right"} colSpan={5}>CGST @ {r.rate / 2}%</td><td className={td + " text-right"}>{fmtMoney(r.gst / 2)}</td></tr>, <tr key={r.rate + "s"}><td className={td + " text-right"} colSpan={5}>SGST @ {r.rate / 2}%</td><td className={td + " text-right"}>{fmtMoney(r.gst / 2)}</td></tr>]
                : <tr key={r.rate}><td className={td + " text-right"} colSpan={5}>IGST @ {r.rate}%</td><td className={td + " text-right"}>{fmtMoney(r.gst)}</td></tr>)}
              <tr><td className={td + " text-right font-bold"} colSpan={hasGst ? 5 : 4}>Total</td><td className={td + " text-right font-bold"}>{fmtMoney(gb.total)}</td></tr>
            </tbody>
          </table>
          )}
          {!hasGst && <p className="text-[11px] text-stone-500 mb-3">Prices are final (no GST charged).</p>}
          {isQuote && hasGst && <p className="text-[11px] text-stone-500 mb-3">GST extra as applicable ({quote.gst_type === "intra" ? "CGST + SGST" : "IGST"}). This is a quotation, so no total is calculated.</p>}
          {quote.notes && <p className="text-sm mb-3">{quote.notes}</p>}
          {quote.terms && <div className="mb-4"><div className="font-semibold text-sm mb-1">Terms &amp; conditions</div><div className="text-sm text-stone-700 whitespace-pre-line leading-relaxed">{quote.terms}</div></div>}
          <div className="flex justify-end mt-10 text-sm"><div className="text-center"><div className="border-t border-stone-800 pt-1 px-8">Authorised signatory</div><div className="text-xs text-stone-500">For {settings.business_name || "T&P Textiles"}</div></div></div>
        </PrintFrame>
      </div></div>
    </PrintSheet>
  );
}
