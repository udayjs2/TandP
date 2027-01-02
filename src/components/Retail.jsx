import SubIcon from "./SubIcon";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Store, LayoutDashboard, ScanLine, FileText, Users, BarChart3, Settings, Trash2, Plus, Gift, Share2, Printer, CheckCircle2, Ban, ChevronRight, Shirt } from "lucide-react";
import { supabase } from "../supabaseClient";
import { fetchAll } from "../lib/fetchAll";
import { todayStr } from "../lib/helpers";
import { Card, StatCard, Btn, Field, inputCls, Modal, SearchBox, matchQ } from "./ui";
import ScanBox from "./ScanBox";
import RetailInvoicePrint from "./retail/RetailInvoicePrint";
import RetailReport from "./reports/RetailReport";
import Shop from "./retail/Shop";
import StampAdmin from "./retail/StampAdmin";
import Referrals from "./retail/Referrals";
import { NAVY, rs, dmy, UpiQr, STATUS_LABEL, STATUS_CLS } from "./retail/common";

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "sale", label: "New sale", icon: ScanLine },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "customers", label: "Customers", icon: Users },
  { id: "stamps", label: "Stamp card", icon: Gift },
  { id: "referrals", label: "Referrals", icon: Share2 },
  { id: "reporting", label: "Reporting", icon: BarChart3 },
  { id: "config", label: "Configuration", icon: Settings, adminOnly: true },
  { id: "products", label: "Products", icon: Shirt },
];
const DEFAULT_SETTINGS = { shop_name: "T&P Textiles — Retail", address: "", phone: "", gst_number: "", upi_id: "paytmqr5d4wiq@ptys", payee_name: "ROYAL DINIYS", default_gst: 0, footer_note: "" };

export default function Retail({ profile, initial }) {
  const [tab, setTab] = useState(NAV.some((n) => n.id === initial && (!n.adminOnly || profile?.role === "admin")) ? initial : "dashboard");
  const [invoices, setInvoices] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null); // invoice shown in the detail modal
  const canConfig = profile?.role === "admin"; // Configuration: Admin only, even for people the Admin granted Retail to

  const load = useCallback(async () => {
    try {
      const rows = await fetchAll(() => supabase.from("retail_invoices").select("*").order("id", { ascending: false }));
      setInvoices(rows);
      const { data: s } = await supabase.from("retail_settings").select("*").eq("id", 1).maybeSingle();
      if (s) setSettings({ ...DEFAULT_SETTINGS, ...s });
      setErr("");
    } catch (e) { setErr(`${e.message} — run supabase/migration_92.sql in the Supabase SQL editor.`); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const ch = supabase.channel("retail_inv").on("postgres_changes", { event: "*", schema: "public", table: "retail_invoices" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  return (
    <div data-testid="retail">
      <div className="rounded-xl overflow-hidden border border-stone-200 bg-white shadow-sm">
        <div className="flex items-center gap-1 px-3 overflow-x-auto" style={{ background: NAVY }}>
          <div className="flex items-center gap-2 text-white font-semibold pr-4 py-3"><Store size={18} /> Retail</div>
          {NAV.filter((n) => !n.adminOnly || canConfig).map((n) => (
            <button key={n.id} data-testid={`retail-nav-${n.id}`} onClick={() => setTab(n.id)}
              className={`flex items-center gap-1.5 px-3 py-3 text-sm whitespace-nowrap border-b-2 ${tab === n.id ? "text-white border-white font-semibold" : "text-indigo-100 border-transparent hover:text-white"}`}>
              <SubIcon label={n.label} fallback={n.icon} size={26} /> {n.label}
            </button>
          ))}
        </div>
        <div className="p-4 bg-stone-50">
          {err && <p className="text-sm text-rose-600 mb-3">{err}</p>}
          {tab === "dashboard" && <RetailDashboard invoices={invoices} onOpen={setOpen} go={setTab} />}
          {tab === "sale" && <NewSale settings={settings} profile={profile} onDone={(inv) => { load(); setOpen(inv); setTab("invoices"); }} />}
          {tab === "products" && <Shop profile={profile} section="all" />}
          {tab === "invoices" && <InvoiceList invoices={invoices} onOpen={setOpen} />}
          {tab === "customers" && <Customers invoices={invoices} />}
          {tab === "stamps" && <StampAdmin profile={profile} />}
          {tab === "referrals" && <Referrals profile={profile} />}
          {tab === "reporting" && <RetailReport />}
          {tab === "config" && canConfig && <Config settings={settings} onSaved={load} />}
        </div>
      </div>
      {open && <InvoiceDetail id={open.id} settings={settings} profile={profile} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

const paidAmt = (r) => Number(r.paid_amount ?? r.total) || 0;

function RetailDashboard({ invoices, onOpen, go }) {
  const t = todayStr(), m = t.slice(0, 7);
  const paid = invoices.filter((r) => r.status === "Paid");
  const unpaid = invoices.filter((r) => r.status === "Unpaid");
  const sumP = (rows) => rows.reduce((s, r) => s + paidAmt(r), 0);
  const today = paid.filter((r) => (r.paid_at || r.invoice_date || "").slice(0, 10) === t);
  const month = paid.filter((r) => (r.paid_at || r.invoice_date || "").slice(0, 7) === m);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Received today" value={rs(sumP(today))} sub={`${today.length} invoice${today.length === 1 ? "" : "s"}`} tone="good" />
        <StatCard label="Received this month" value={rs(sumP(month))} sub={`${month.length} invoices`} tone="good" />
        <StatCard label="Total received from Retail" value={rs(sumP(paid))} sub={`${paid.length} paid invoices`} tone="good" />
        <StatCard label="Awaiting payment" value={rs(unpaid.reduce((s, r) => s + Number(r.total), 0))} sub={`${unpaid.length} invoice${unpaid.length === 1 ? "" : "s"}`} tone={unpaid.length ? "warn" : "slate"} onClick={unpaid.length ? () => go("invoices") : undefined} />
      </div>
      <Card className="p-3">
        <div className="flex justify-between items-center mb-2"><h3 className="text-sm font-semibold">Recent invoices</h3><Btn onClick={() => go("sale")}><Plus size={14} /> New sale</Btn></div>
        <InvoiceTable rows={invoices.slice(0, 8)} onOpen={onOpen} />
      </Card>
    </div>
  );
}

function InvoiceTable({ rows, onOpen }) {
  return (
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-xs text-stone-500 border-b border-stone-200 text-left"><th className="py-2 pr-3">Number</th><th className="pr-3">Customer</th><th className="pr-3">Invoice Date</th><th className="pr-3 text-right">Total</th><th>Status</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id} data-testid={`retail-row-${r.number}`} onClick={() => onOpen(r)} className="border-b border-stone-100 hover:bg-indigo-50/50 cursor-pointer">
          <td className="py-2 pr-3 font-medium" style={{ color: NAVY }}>{r.number}</td><td className="pr-3">{r.customer_name || "Walk-in"}</td><td className="pr-3">{dmy(r.invoice_date)}</td>
          <td className="pr-3 text-right font-mono">{rs(r.total)}</td><td><span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_CLS[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
        </tr>))}
        {!rows.length && <tr><td colSpan={5} className="py-6 text-center text-stone-400">No invoices yet.</td></tr>}</tbody>
    </table></div>
  );
}

function InvoiceList({ invoices, onOpen }) {
  const [q, setQ] = useState("");
  const [flt, setFlt] = useState("all");
  const rows = invoices.filter((r) => (flt === "all" || r.status === flt) && matchQ(q, r.number, r.customer_name, r.customer_phone));
  const unpaid = invoices.filter((r) => r.status === "Unpaid").length;
  return (
    <div className="space-y-3">
      <div className="rounded-lg px-4 py-3 text-sm text-white flex flex-wrap items-center gap-2" style={{ background: NAVY }}>
        <b>Retail invoices</b><span className="opacity-80">· {unpaid} waiting for payment</span>
        <span className="ml-auto flex items-center gap-1 text-xs"><span className="bg-white/20 rounded px-2 py-0.5">1 Scan items</span><ChevronRight size={12} /><span className="bg-white/20 rounded px-2 py-0.5">2 Customer pays via QR</span><ChevronRight size={12} /><span className="bg-white/20 rounded px-2 py-0.5">3 Payment received</span></span>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <SearchBox value={q} onChange={setQ} placeholder="Search number, customer, mobile…" />
        {["all", "Unpaid", "Paid", "Cancelled"].map((f) => <button key={f} onClick={() => setFlt(f)} className={`text-xs px-3 py-1.5 rounded-full border ${flt === f ? "text-white border-transparent" : "bg-white border-stone-300 text-stone-600"}`} style={flt === f ? { background: NAVY } : {}}>{f === "all" ? "All" : STATUS_LABEL[f]}</button>)}
      </div>
      <Card className="p-3"><InvoiceTable rows={rows} onOpen={onOpen} /></Card>
    </div>
  );
}

function Customers({ invoices }) {
  const rows = useMemo(() => {
    const m = {};
    invoices.filter((r) => r.status !== "Cancelled" && (r.customer_name || r.customer_phone)).forEach((r) => {
      const k = (r.customer_phone || r.customer_name).toLowerCase();
      const c = (m[k] ||= { name: r.customer_name || "—", phone: r.customer_phone || "", n: 0, billed: 0, paid: 0, last: "" });
      c.n++; c.billed += Number(r.total); if (r.status === "Paid") c.paid += paidAmt(r); if (r.invoice_date > c.last) c.last = r.invoice_date;
    });
    return Object.values(m).sort((a, b) => b.billed - a.billed);
  }, [invoices]);
  return (
    <Card className="p-3 overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-xs text-stone-500 border-b text-left"><th className="py-2">Customer</th><th>Mobile</th><th className="text-right">Invoices</th><th className="text-right">Billed</th><th className="text-right">Paid</th><th className="text-right">Last</th></tr></thead>
      <tbody>{rows.map((c, i) => <tr key={i} className="border-b border-stone-100"><td className="py-2">{c.name}</td><td>{c.phone}</td><td className="text-right">{c.n}</td><td className="text-right font-mono">{rs(c.billed)}</td><td className="text-right font-mono">{rs(c.paid)}</td><td className="text-right">{dmy(c.last)}</td></tr>)}
        {!rows.length && <tr><td colSpan={6} className="py-6 text-center text-stone-400">Customers appear here once an invoice has a name or mobile number.</td></tr>}</tbody>
    </table></Card>
  );
}

// ---------- New sale: scan several items, then create the invoice ----------
function NewSale({ settings, profile, onDone }) {
  const [lines, setLines] = useState([]);
  const [cust, setCust] = useState({ name: "", phone: "" });
  const [notes, setNotes] = useState("");
  const [disc, setDisc] = useState("");
  const [refCode, setRefCode] = useState("");
  const [ref, setRef] = useState(null);         // result of checking the referral code: { ok, referrer, pct, reward } | { ok:false, error }
  const [credit, setCredit] = useState(null);   // reward credit of the customer: { count, amount, unit }
  const [useCredit, setUseCredit] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lastKid, setLastKid] = useState(null); // the T&P Kids dress just scanned (photo + price card; the photo is never printed)
  const dg = Number(settings.default_gst) || 0;

  const addLine = (l) => setLines((prev) => {
    const i = prev.findIndex((x) => l.key && x.key === l.key);
    return i >= 0 ? prev.map((x, k) => (k === i ? { ...x, qty: Number(x.qty) + 1 } : x)) : [...prev, l];
  });
  const onScan = async (code) => {
    const { data, error } = await supabase.rpc("scan_code", { p_code: code });
    if (error) return setMsg({ bad: true, text: error.message });
    if (data?.kind === "order_item") {
      const it = data.item;
      addLine({ key: `o:${it.order_id}:${it.item_description}:${data.size || ""}`, kind: "order_item", order_id: it.order_id, item_description: it.item_description, size: data.size || null, description: `${it.item_description}${data.size ? ` — size ${data.size}` : ""}`, qty: 1, unit_price: it.unit_price || 0, gst_rate: dg, left: it.balance });
      if (!cust.name && it.customer_name) setCust((c) => ({ ...c, name: c.name || "" }));
      return setMsg({ bad: false, text: `Added ${it.item_description}${data.size ? ` · ${data.size}` : ""} (${it.order_number})${Number(it.balance) <= 0 ? " — ⚠ none left in finished-goods store" : ""}` });
    }
    if (data?.kind === "kids") {
      const k = data.kids;
      const gstR = k.gst_rate ?? dg;
      addLine({ key: `k:${k.size_id}`, kind: "kids", kids_size_id: k.size_id, description: `${k.name} — size ${k.size}`, qty: 1, unit_price: k.price || 0, gst_rate: gstR, left: k.qty, image_url: k.image_url, barcode: k.barcode });
      setLastKid({ ...k, gst_rate: gstR });
      return setMsg({ bad: false, text: `Added ${k.name} · ${k.size}${Number(k.qty) <= 0 ? " — ⚠ none left in T&P Kids stock" : ""}${Number(k.price) <= 0 ? " — ⚠ price not set, enter the rate" : ""}` });
    }
    if (data?.kind === "product") {
      const p = data.product;
      addLine({ key: `p:${p.id}`, kind: "product", product_id: p.id, description: `${p.name}${p.size ? ` — ${p.size}` : ""}${p.color ? ` · ${p.color}` : ""}`, qty: 1, unit_price: p.price || 0, gst_rate: p.gst_rate ?? dg, left: p.stock_qty });
      return setMsg({ bad: false, text: `Added ${p.name}` });
    }
    setMsg({ bad: true, text: `Unknown barcode ${code}.` });
  };
  const upd = (i, patch) => setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const sub = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0);
  const gst0 = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0) * (Number(l.gst_rate) || 0) / 100, 0);
  const phone10 = String(cust.phone || "").replace(/\D/g, "").slice(-10);
  useEffect(() => { // reward credit the customer has earned by referring friends
    setUseCredit(false);
    if (phone10.length !== 10) { setCredit(null); return; }
    let live = true;
    supabase.rpc("referral_credit", { p_phone: phone10 }).then(({ data }) => { if (live) setCredit(data?.ok && data.count > 0 ? data : null); });
    return () => { live = false; };
  }, [phone10]);
  useEffect(() => { setRef(null); }, [refCode, phone10]);
  const checkRef = async () => {
    const { data, error } = await supabase.rpc("referral_check", { p_code: refCode, p_phone: phone10 });
    setRef(error ? { ok: false, error: error.message } : data);
    if (data?.ok) setUseCredit(false);
  };
  const refOk = !!ref?.ok;
  const creditK = useCredit && credit && !refOk ? Math.min(credit.count, Math.floor(sub / (Number(credit.unit) || 100))) : 0;
  const manualDp = Math.min(100, Math.max(0, Number(disc) || 0));
  const dp = refOk ? Number(ref.pct) : creditK > 0 && sub > 0 ? (creditK * Number(credit.unit)) / sub * 100 : manualDp;
  const discAmt = Math.round(sub * dp) / 100;       // discount comes off first, GST is charged on what is left
  const gst = gst0 * (1 - dp / 100);

  const create = async () => {
    if (!lines.length) return setMsg({ bad: true, text: "Scan at least one item first." });
    if (lines.some((l) => !l.description || !(Number(l.qty) > 0))) return setMsg({ bad: true, text: "Every line needs a description and quantity." });
    setBusy(true);
    const payload = lines.map((l) => ({ kind: l.kind, order_id: l.order_id || null, item_description: l.item_description || null, size: l.size || null, product_id: l.product_id || null, kids_size_id: l.kids_size_id || null, description: l.description, qty: Number(l.qty), unit_price: Number(l.unit_price) || 0, gst_rate: Number(l.gst_rate) || 0 }));
    const { data, error } = await supabase.rpc("retail_create_invoice", { p_customer: cust.name || null, p_phone: cust.phone || null, p_lines: payload, p_notes: notes || null, p_discount: dp });
    if (error || !data?.ok) { setBusy(false); return setMsg({ bad: true, text: error?.message || data?.error || "Could not create invoice" }); }
    let warn = "";
    if (refOk) { const { data: r } = await supabase.rpc("referral_record", { p_invoice: data.id, p_code: refCode }); if (!r?.ok) warn = `Invoice created, but the referral was not recorded: ${r?.error}`; }
    if (creditK > 0) { const { data: r } = await supabase.rpc("referral_use_credit", { p_invoice: data.id, p_phone: phone10, p_count: creditK }); if (!r?.ok) warn = `Invoice created, but the reward credit was not marked as used: ${r?.error}`; }
    setBusy(false);
    if (warn) alert(warn);
    setLines([]); setCust({ name: "", phone: "" }); setNotes(""); setDisc(""); setRefCode(""); setRef(null); setCredit(null); setUseCredit(false); setMsg(null); setLastKid(null);
    onDone({ id: data.id });
  };

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card className="p-3 space-y-2">
        <h3 className="text-sm font-semibold">Scan uniform barcodes</h3>
        <p className="text-xs text-stone-500">Scan as many items as the customer is buying — scanning the same barcode again adds one more piece.</p>
        <ScanBox onScan={onScan} keepOpen />
        {msg && <p className={`text-sm ${msg.bad ? "text-rose-600" : "text-emerald-700"}`}>{msg.text}</p>}
        {lastKid && (
          <div className="flex gap-3 border border-indigo-200 bg-indigo-50/50 rounded-xl p-2.5" data-testid="kids-scan-card">
            {lastKid.image_url ? <img src={lastKid.image_url} alt={lastKid.name} className="w-24 h-32 object-cover rounded-lg" /> : <div className="w-24 h-32 rounded-lg bg-stone-100" />}
            <div className="text-sm space-y-0.5">
              <div className="text-[10px] uppercase tracking-wide text-indigo-700 font-semibold">T&P Kids</div>
              <div className="font-semibold">{lastKid.name}</div>
              <div>Size <b>{lastKid.size}</b> <span className="text-stone-400 font-mono text-xs">{lastKid.barcode}</span></div>
              <div>Price <b className="font-mono">{rs(lastKid.price)}</b> <span className="text-xs text-stone-500">+ {Number(lastKid.gst_rate) || 0}% GST</span></div>
              <div className={Number(lastKid.qty) > 0 ? "text-emerald-700" : "text-rose-600"}>{Number(lastKid.qty) > 0 ? `${lastKid.qty} in stock` : "Out of stock"}</div>
            </div>
          </div>
        )}
        <Btn variant="ghost" onClick={() => addLine({ kind: "manual", description: "", qty: 1, unit_price: 0, gst_rate: dg })}><Plus size={14} /> Add item manually</Btn>
      </Card>
      <Card className="p-3 space-y-3">
        <h3 className="text-sm font-semibold">Bill ({lines.length} line{lines.length === 1 ? "" : "s"})</h3>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Customer name"><input className={inputCls} value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} placeholder="Walk-in customer" /></Field>
          <Field label="Mobile"><input className={inputCls} value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} /></Field>
        </div>
        <div className="space-y-2">{lines.map((l, i) => (
          <div key={i} className="border border-stone-200 rounded-lg p-2 text-sm" data-testid="retail-line">
            <div className="flex gap-2 items-start">
              {l.image_url && <img src={l.image_url} alt="" className="w-10 h-14 object-cover rounded-md shrink-0" />}
              <input className={`${inputCls} flex-1`} value={l.description} onChange={(e) => upd(i, { description: e.target.value })} placeholder="Item" />
              <button aria-label="Remove line" onClick={() => setLines(lines.filter((_, k) => k !== i))} className="text-rose-500 p-1"><Trash2 size={16} /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-1.5">
              <label className="text-[10px] text-stone-500">Qty<input type="number" min="1" className={inputCls} value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></label>
              <label className="text-[10px] text-stone-500">Rate ₹<input type="number" min="0" className={inputCls} value={l.unit_price} onChange={(e) => upd(i, { unit_price: e.target.value })} /></label>
              <label className="text-[10px] text-stone-500">GST %<input type="number" min="0" className={inputCls} value={l.gst_rate} onChange={(e) => upd(i, { gst_rate: e.target.value })} /></label>
              <div className="text-[10px] text-stone-500">Amount<div className="py-2 font-mono text-sm text-stone-900">{rs((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}</div></div>
            </div>
            {l.left != null && Number(l.qty) > Number(l.left) && <p className="text-[11px] text-amber-700 mt-1">Only {Number(l.left)} in stock.</p>}
          </div>))}
          {!lines.length && <p className="text-sm text-stone-400 text-center py-6">Nothing scanned yet.</p>}
        </div>
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-2 space-y-1.5" data-testid="referral-box">
          <div className="text-xs font-semibold text-indigo-900">Referral</div>
          <div className="flex gap-2">
            <input className={`${inputCls} flex-1 uppercase`} placeholder="Friend's referral code (e.g. TPK7M2Q)" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase())} data-testid="ref-code" />
            <Btn variant="ghost" onClick={checkRef} disabled={!refCode.trim()} data-testid="ref-check">Apply</Btn>
          </div>
          {ref && <p className={`text-xs ${ref.ok ? "text-emerald-700" : "text-rose-600"}`} data-testid="ref-msg">{ref.ok ? `Code of ${ref.referrer} — ${ref.pct}% off this first purchase. ${ref.referrer} earns ${rs(ref.reward)} once this bill is paid.` : ref.error}</p>}
          {credit && !refOk && (
            <label className="flex items-center gap-2 text-xs text-stone-700" data-testid="credit-box"><input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} data-testid="credit-use" />
              <span>This customer has <b>{rs(credit.amount)}</b> referral reward ({credit.count} × {rs(credit.unit)}) — use it as discount on this bill{useCredit && creditK < credit.count ? ` (${creditK} of ${credit.count} fits this bill)` : ""}</span></label>
          )}
        </div>
        <Field label="Notes"><input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="text-sm space-y-0.5 border-t pt-2">
          <div className="flex justify-between"><span>Sub-total</span><span className="font-mono">{rs(sub)}</span></div>
          <div className="flex justify-between items-center"><label htmlFor="r-disc">Discount %</label><input id="r-disc" data-testid="retail-discount" disabled={refOk || creditK > 0} type="number" min="0" max="100" step="any" className={`${inputCls} w-24 text-right`} value={disc} onChange={(e) => setDisc(e.target.value)} placeholder="0" /></div>
          {discAmt > 0 && <div className="flex justify-between text-emerald-700"><span>Discount ({Math.round(dp * 100) / 100}%)</span><span className="font-mono">−{rs(discAmt)}</span></div>}
          <div className="flex justify-between"><span>GST</span><span className="font-mono">{rs(gst)}</span></div>
          <div className="flex justify-between font-bold text-base"><span>Total</span><span className="font-mono" data-testid="retail-total">{rs(sub - discAmt + gst)}</span></div>
        </div>
        <span data-testid="retail-create"><Btn onClick={create} disabled={busy || !lines.length}>{busy ? "Creating…" : "Create invoice & show QR"}</Btn></span>
      </Card>
    </div>
  );
}

// ---------- Invoice detail: QR to pay, mark payment received, print, cancel ----------
function InvoiceDetail({ id, settings, profile, onClose, onChanged }) {
  const [inv, setInv] = useState(null);
  const [lines, setLines] = useState([]);
  const [mode, setMode] = useState("UPI");
  const [ref, setRef] = useState("");
  const [amt, setAmt] = useState("");
  const [print, setPrint] = useState(false);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const { data } = await supabase.from("retail_invoices").select("*").eq("id", id).single();
    const { data: ls } = await supabase.from("retail_invoice_lines").select("*").eq("invoice_id", id).order("id");
    setInv(data); setLines(ls || []); if (data) setAmt(String(data.total));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!inv) return null;
  if (print) return <RetailInvoicePrint invoice={inv} lines={lines} settings={settings} onClose={() => setPrint(false)} />;

  const markPaid = async () => {
    const { data, error } = await supabase.rpc("retail_mark_paid", { p_id: inv.id, p_mode: mode, p_ref: ref || null, p_amount: Number(amt) || inv.total });
    if (error || !data?.ok) return setMsg(error?.message || data?.error);
    setMsg(""); await load(); onChanged();
  };
  const cancel = async () => {
    if (!confirm(`Cancel ${inv.number}? Items go back into stock.`)) return;
    const { data, error } = await supabase.rpc("retail_cancel", { p_id: inv.id });
    if (error || !data?.ok) return setMsg(error?.message || data?.error);
    await load(); onChanged();
  };
  return (
    <Modal title={`Invoice ${inv.number}`} onClose={onClose}>
      <div className="space-y-3 text-sm" data-testid="retail-detail">
        <div className="flex flex-wrap gap-2 items-center"><span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_CLS[inv.status]}`}>{STATUS_LABEL[inv.status]}</span>
          <span className="text-stone-500">{dmy(inv.invoice_date)} · {inv.customer_name || "Walk-in customer"} {inv.customer_phone}</span></div>
        <div className="overflow-x-auto max-w-full"><table className="w-full"><tbody>{lines.map((l) => <tr key={l.id} className="border-b border-stone-100"><td className="py-1">{l.description}</td><td className="text-right">{Number(l.qty)} × {rs(l.unit_price)}</td><td className="text-right font-mono">{rs(l.line_total)}</td></tr>)}
          {Number(inv.discount_amount) > 0 && <tr><td colSpan={2} className="text-right text-emerald-700 pt-2">Discount ({Number(inv.discount_percent)}%)</td><td className="text-right font-mono pt-2 text-emerald-700">−{rs(inv.discount_amount)}</td></tr>}
          <tr><td colSpan={2} className="text-right text-stone-500 pt-2">GST</td><td className="text-right font-mono pt-2">{rs(inv.gst_amount)}</td></tr>
          <tr className="font-bold"><td colSpan={2} className="text-right">Total</td><td className="text-right font-mono">{rs(inv.total)}</td></tr></tbody></table></div>
        {inv.status === "Unpaid" && (
          <div className="grid sm:grid-cols-2 gap-4 border rounded-lg p-3" style={{ borderColor: NAVY }}>
            <div className="text-center"><UpiQr settings={settings} inv={inv} size={180} /><div className="font-semibold mt-1">Scan to pay {rs(inv.total)}</div><div className="text-xs text-stone-500">{settings.payee_name} · {settings.upi_id}</div></div>
            <div className="space-y-2">
              <Field label="Payment mode"><select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}><option>UPI</option><option>Cash</option><option>Card</option></select></Field>
              <Field label="UPI / transaction reference"><input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
              <Field label="Amount received ₹"><input type="number" className={inputCls} value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
              <span data-testid="retail-markpaid"><Btn onClick={markPaid}><CheckCircle2 size={14} /> Mark payment received</Btn></span>
            </div>
          </div>)}
        {inv.status === "Paid" && <p className="text-emerald-700">Received {rs(inv.paid_amount)} by {inv.payment_mode}{inv.payment_ref ? ` · ref ${inv.payment_ref}` : ""} on {dmy(inv.paid_at)}{inv.received_by ? ` (${inv.received_by})` : ""}. Counted in Finance as “Received from Retail”.</p>}
        {msg && <p className="text-rose-600">{msg}</p>}
        <div className="flex gap-2 justify-between pt-1">
          <span data-testid="retail-print"><Btn onClick={() => setPrint(true)}><Printer size={14} /> Print / share invoice</Btn></span>
          {inv.status !== "Cancelled" && (inv.status === "Unpaid" || profile?.role === "admin") && <Btn variant="ghost" onClick={cancel}><Ban size={14} /> Cancel invoice</Btn>}
        </div>
      </div>
    </Modal>
  );
}

function Config({ settings, onSaved }) {
  const [f, setF] = useState(settings);
  const [msg, setMsg] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const { data, error } = await supabase.rpc("retail_save_settings", { p_shop: f.shop_name, p_address: f.address, p_phone: f.phone, p_gst: f.gst_number, p_upi: f.upi_id, p_payee: f.payee_name, p_default_gst: Number(f.default_gst) || 0, p_footer: f.footer_note });
    if (error || data?.ok === false) return setMsg(error?.message || data?.error);
    setMsg("Saved."); onSaved();
  };
  return (
    <Card className="p-4 max-w-2xl space-y-3">
      <h3 className="text-sm font-semibold">Retail settings</h3>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="UPI ID (Paytm QR)"><input className={inputCls} value={f.upi_id} onChange={set("upi_id")} /></Field>
        <Field label="Payee name"><input className={inputCls} value={f.payee_name} onChange={set("payee_name")} /></Field>
        <Field label="Shop name on invoice"><input className={inputCls} value={f.shop_name} onChange={set("shop_name")} /></Field>
        <Field label="Phone"><input className={inputCls} value={f.phone || ""} onChange={set("phone")} /></Field>
        <Field label="GST number"><input className={inputCls} value={f.gst_number || ""} onChange={set("gst_number")} /></Field>
        <Field label="Default GST % on scanned items"><input type="number" className={inputCls} value={f.default_gst} onChange={set("default_gst")} /></Field>
      </div>
      <Field label="Address"><input className={inputCls} value={f.address || ""} onChange={set("address")} /></Field>
      <Field label="Footer note"><input className={inputCls} value={f.footer_note || ""} onChange={set("footer_note")} /></Field>
      <div className="flex items-center gap-3"><Btn onClick={save}>Save settings</Btn><span className="text-sm text-emerald-700">{msg}</span></div>
    </Card>
  );
}
