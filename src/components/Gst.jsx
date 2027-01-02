import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Plus, Trash2, Pencil, Upload, Loader2, FileSpreadsheet, ExternalLink, RefreshCw } from "lucide-react";
import { supabase } from "../supabaseClient";
import { fetchAll } from "../lib/fetchAll";
import { Card, Modal, Field, inputCls, Btn, StatCard } from "./ui";
import { todayStr, fmtDMY } from "../lib/helpers";
import { GST_STATES, gstinValid, cleanGstin } from "../lib/gst";
import {
  r2, windowOf, fyWindow, keyOfDate, fyKeyOfDate, prevKey, nextKey, keysBetween, dueDates, annualDue, salesRows, gstr1, ledger, outwardTax, itcOf,
  cmp08, reconcile, parse2BJson, parse2BCsv, stateCodeOf, B2CL_LIMIT,
} from "../lib/gstReturns";

const m2 = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stName = (c) => (c ? `${c} ${GST_STATES[c] || ""}` : "—");
const Th = ({ children, right }) => <th className={`px-2 py-2 text-xs font-semibold text-stone-600 whitespace-nowrap ${right ? "text-right" : "text-left"}`}>{children}</th>;
const Td = ({ children, right, className = "" }) => <td className={`px-2 py-1.5 text-sm ${right ? "text-right font-mono" : ""} ${className}`}>{children}</td>;
const Table = ({ children }) => <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">{children}</table></div>;
const Sec = ({ title, note, children, actions }) => (
  <Card className="p-4 mb-4">
    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
      <div><h3 className="font-semibold text-stone-900">{title}</h3>{note && <p className="text-xs text-stone-500">{note}</p>}</div>
      {actions}
    </div>
    {children}
  </Card>
);
const Empty = ({ children }) => <p className="text-sm text-stone-500 py-3">{children}</p>;
const Chip = ({ tone, children }) => {
  const t = { good: "bg-emerald-50 text-emerald-800", warn: "bg-amber-50 text-amber-800", bad: "bg-rose-50 text-rose-800", slate: "bg-stone-100 text-stone-700" }[tone || "slate"];
  return <span className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded-full ${t}`}>{children}</span>;
};
const daysTo = (d) => Math.round((new Date(d + "T00:00:00Z") - new Date(todayStr() + "T00:00:00Z")) / 864e5);

async function loadRange(from, to, ownState) {
  const inv = await fetchAll(() => supabase.from("invoices").select("id,invoice_number,customer_name,customer_gstin,issue_date,status,gst_type,items").gte("issue_date", from).lte("issue_date", to).order("id"));
  const { data: ret, error } = await supabase.rpc("gst_retail_sales", { p_from: from, p_to: to });
  if (error) throw error;
  const bills = await fetchAll(() => supabase.from("gst_purchase_bills").select("*").gte("bill_date", from).lte("bill_date", to).order("id"));
  return { ...salesRows({ invoices: inv, retail: ret || [], ownState, from, to }), bills: bills.map((b) => ({ ...b, taxable: Number(b.taxable), igst: Number(b.igst), cgst: Number(b.cgst), sgst: Number(b.sgst), cess: Number(b.cess) })) };
}

export default function Gst({ profile }) {
  const [settings, setSettings] = useState(null);
  const [tab, setTab] = useState("overview");
  const [key, setKey] = useState("");
  const [data, setData] = useState(null);
  const [filings, setFilings] = useState([]);
  const [notices, setNotices] = useState([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState("");

  const freq = settings?.filing_freq || "monthly";
  const scheme = settings?.scheme || "regular";
  const ownState = settings?.state_code || "37";

  const loadSettings = useCallback(async () => {
    const { data: s, error } = await supabase.from("gst_settings").select("*").eq("id", 1).maybeSingle();
    if (error) { setErr(error.message.includes("gst_settings") ? "The GST tables are not set up yet — run migration_142.sql in Supabase, then reload." : error.message); setBusy(false); return; }
    setSettings(s);
  }, []);
  useEffect(() => { loadSettings(); }, [loadSettings]);
  useEffect(() => { if (settings && !key) setKey(prevKey(settings.filing_freq, keyOfDate(settings.filing_freq, todayStr()))); }, [settings, key]);

  const ledgerFromKey = useMemo(() => (settings?.ledger_from ? keyOfDate(freq, settings.ledger_from.length === 7 ? settings.ledger_from + "-01" : settings.ledger_from) : ""), [settings, freq]);
  const win = key ? windowOf(freq, key) : null;

  const reload = useCallback(async () => {
    if (!settings || !key) return;
    setBusy(true); setErr("");
    try {
      const startKey = ledgerFromKey && ledgerFromKey < key ? ledgerFromKey : key;
      const from = windowOf(freq, startKey).from, to = windowOf(freq, key).to;
      const d = await loadRange(from, to, ownState);
      setData(d);
      const [f, n] = await Promise.all([supabase.from("gst_filings").select("*").order("due_date", { ascending: false }), supabase.from("gst_notices").select("*").order("issue_date", { ascending: false })]);
      setFilings(f.data || []); setNotices(n.data || []);
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }, [settings, key, freq, ownState, ledgerFromKey]);
  useEffect(() => { reload(); }, [reload]);

  const opening = { i: Number(settings?.opening_igst) || 0, c: Number(settings?.opening_cgst) || 0, s: Number(settings?.opening_sgst) || 0 };
  const computed = useMemo(() => {
    if (!data || !win) return null;
    const periodRows = data.rows.filter((r) => r.date >= win.from && r.date <= win.to);
    const startKey = ledgerFromKey && ledgerFromKey < key ? ledgerFromKey : key;
    const led = ledger({ freq, fromKey: startKey, toKey: key, sales: data.rows, bills: data.bills, opening: startKey === ledgerFromKey ? opening : { i: 0, c: 0, s: 0 } });
    const periodBills = data.bills.filter((b) => b.bill_date >= win.from && b.bill_date <= win.to);
    const skippedNoGst = data.skipped.noGst.filter((i) => i.issue_date >= win.from && i.issue_date <= win.to);
    return { periodRows, g1: gstr1(periodRows), led, row: led[led.length - 1], periodBills, skippedNoGst, warnings: data.warnings };
    // eslint-disable-next-line
  }, [data, win?.from, win?.to, key, freq, ledgerFromKey, settings]);

  if (err && !settings) return <Card className="p-5 text-sm text-rose-700">{err}</Card>;
  if (!settings) return <div className="p-6 text-stone-500 flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> Loading GST…</div>;

  const tabs = scheme === "composition"
    ? [["overview", "Overview"], ["cmp", "CMP-08"], ["filings", "Filing tracker"], ["notices", "Notices"], ["annual", "Annual (GSTR-4)"], ["settings", "Settings"]]
    : [["overview", "Overview"], ["gstr1", "GSTR-1"], ["gstr3b", "GSTR-3B"], ["itc", "Purchases & ITC"], ["recon", "2B & IMS"], ["filings", "Filing tracker"], ["notices", "Notices"], ["annual", "Annual (GSTR-9)"], ["settings", "Settings"]];
  const ctx = { settings, freq, scheme, ownState, pkey: key, win, data, computed, filings, notices, reload, setTab, profile, opening };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <div><h2 className="text-lg font-semibold text-stone-900">GST</h2><p className="text-xs text-stone-500">{settings.gstin ? `GSTIN ${settings.gstin}` : "GSTIN not set — add it in Settings"} · {scheme === "composition" ? "Composition scheme" : freq === "quarterly" ? "Regular · quarterly (QRMP)" : "Regular · monthly"}</p></div>
        {!["annual", "settings", "notices", "filings"].includes(tab) && <PeriodPicker freq={freq} value={key} onChange={setKey} />}
        <Btn variant="ghost" onClick={reload}><RefreshCw size={14} /> Refresh</Btn>
      </div>
      <div className="flex gap-1 overflow-x-auto mb-4 border-b border-stone-200">
        {tabs.map(([id, label]) => <button key={id} onClick={() => setTab(id)} className={`px-3 py-2 text-sm whitespace-nowrap border-b-2 -mb-px ${tab === id ? "border-indigo-900 text-indigo-900 font-semibold" : "border-transparent text-stone-500 hover:text-stone-800"}`}>{label}</button>)}
      </div>
      {err && <Card className="p-3 mb-3 text-sm text-rose-700">{err}</Card>}
      {busy && !computed && tab !== "settings" && <div className="text-stone-500 text-sm flex items-center gap-2"><Loader2 className="animate-spin" size={14} /> Calculating…</div>}
      {tab === "overview" && computed && <Overview {...ctx} />}
      {tab === "gstr1" && computed && <Gstr1 {...ctx} />}
      {tab === "gstr3b" && computed && <Gstr3b {...ctx} />}
      {tab === "cmp" && computed && <Cmp {...ctx} />}
      {tab === "itc" && computed && <Purchases {...ctx} />}
      {tab === "recon" && computed && <Recon {...ctx} />}
      {tab === "filings" && <Filings {...ctx} />}
      {tab === "notices" && <Notices {...ctx} />}
      {tab === "annual" && <Annual {...ctx} />}
      {tab === "settings" && <Settings {...ctx} onSaved={() => { loadSettings(); setKey(""); }} />}
    </div>
  );
}

function PeriodPicker({ freq, value, onChange }) {
  if (freq !== "quarterly") return <label className="text-xs text-stone-500">Month<input type="month" className={`${inputCls} block w-40`} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} /></label>;
  const [fy, q] = value.split("-Q");
  const thisFy = Number(fyKeyOfDate(todayStr()));
  return (
    <div className="flex gap-2">
      <label className="text-xs text-stone-500">Financial year<select className={`${inputCls} block`} value={fy} onChange={(e) => onChange(`${e.target.value}-Q${q}`)}>{[thisFy + 1, thisFy, thisFy - 1, thisFy - 2].map((y) => <option key={y} value={y}>{y}-{String(y + 1).slice(2)}</option>)}</select></label>
      <label className="text-xs text-stone-500">Quarter<select className={`${inputCls} block`} value={q} onChange={(e) => onChange(`${fy}-Q${e.target.value}`)}>{[["1", "Apr–Jun"], ["2", "Jul–Sep"], ["3", "Oct–Dec"], ["4", "Jan–Mar"]].map(([n, l]) => <option key={n} value={n}>Q{n} ({l})</option>)}</select></label>
    </div>
  );
}

const NoPortalNote = () => (
  <p className="text-xs text-stone-500 mb-3">These figures are prepared from your invoices, retail sales and purchase bills. The return itself is filed on the GST portal with your own login and OTP/DSC; after filing, record the ARN in the Filing tracker. <a className="text-indigo-700 inline-flex items-center gap-0.5" href="https://www.gst.gov.in" target="_blank" rel="noreferrer">gst.gov.in <ExternalLink size={11} /></a></p>
);

// ---------------------------------------------------------------- Overview
function Overview({ settings, freq, scheme, pkey: key, win, computed, filings, notices, setTab }) {
  const { row, g1, skippedNoGst, warnings, periodBills } = computed;
  const warn = [];
  if (!settings.gstin) warn.push("Your GSTIN is not saved (Settings).");
  else if (!gstinValid(settings.gstin)) warn.push("The GSTIN saved in Settings is not a valid 15-character GSTIN.");
  if (skippedNoGst.length) warn.push(`${skippedNoGst.length} invoice(s) in this period have no GST type set, so they are not in any return (${m2(skippedNoGst.reduce((s, i) => s + (i.items || []).reduce((a, it) => a + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0), 0))} value). Open them in Invoices and choose CGST+SGST or IGST if GST applies.`);
  g1.hsnIssues.forEach((w) => warn.push(w));
  warnings.filter((w) => true).slice(0, 6).forEach((w) => warn.push(w));
  const noInv = periodBills.filter((b) => !b.invoice_no).length;
  if (noInv) warn.push(`${noInv} purchase bill(s) have no supplier invoice number (needed for ITC and 2B matching).`);
  const openN = notices.filter((n) => n.status === "Open").length;
  if (openN) warn.push(`${openN} GST notice(s) are open.`);
  const dues = scheme === "composition" ? dueDates({ scheme, freq: "quarterly", key: keyOfDate("quarterly", win.to) }) : dueDates({ scheme, freq, key, stateCode: settings.state_code });
  return (
    <div>
      <NoPortalNote />
      <p className="text-sm font-medium text-stone-700 mb-2">{win.label}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatCard label="Taxable sales" value={m2(row.out.taxable + row.out.nil)} sub={`${g1.totals.docs} invoices`} />
        <StatCard label="Output tax" value={m2(row.out.igst + row.out.cgst + row.out.sgst)} sub={`IGST ${m2(row.out.igst)} · CGST ${m2(row.out.cgst)} · SGST ${m2(row.out.sgst)}`} />
        <StatCard label="Input tax credit" value={m2(row.itc.igst + row.itc.cgst + row.itc.sgst)} sub={`${row.itc.n} purchase bills`} tone="good" />
        <StatCard label="Cash to pay" value={m2(row.payable)} sub="after using ITC" tone={row.payable > 0 ? "warn" : "good"} />
      </div>
      <Sec title="Due dates for this period" note="Standard dates — check the portal if the Government has extended them.">
        {dues.map((d) => {
          const f = filings.find((x) => x.return_type === d.type && x.period === d.period);
          const left = daysTo(f?.due_date || d.due);
          return <div key={d.type} className="flex flex-wrap items-center gap-3 py-1.5 border-b border-stone-100 last:border-0 text-sm"><b className="w-20">{d.type}</b><span className="text-stone-600">due {fmtDMY(f?.due_date || d.due)}</span>{f?.status === "Filed" ? <Chip tone="good">Filed {fmtDMY(f.filed_on)} {f.arn ? `· ARN ${f.arn}` : ""}</Chip> : left < 0 ? <Chip tone="bad">{-left} day(s) overdue</Chip> : <Chip tone={left <= 5 ? "warn" : "slate"}>{left} day(s) left</Chip>}</div>;
        })}
        <div className="mt-2"><Btn variant="ghost" onClick={() => setTab("filings")}>Open filing tracker</Btn></div>
      </Sec>
      <Sec title="Things to check before filing">
        {warn.length ? <ul className="space-y-1.5">{warn.map((w, i) => <li key={i} className="text-sm flex gap-2"><AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" /> <span>{w}</span></li>)}</ul> : <p className="text-sm text-emerald-700 flex items-center gap-2"><CheckCircle2 size={15} /> Nothing needs attention for this period.</p>}
      </Sec>
    </div>
  );
}

// ---------------------------------------------------------------- GSTR-1
function Gstr1({ settings, win, pkey: key, computed, filings, reload }) {
  const { g1 } = computed;
  const [filing, setFiling] = useState(null);
  const f = filings.find((x) => x.return_type === "GSTR-1" && x.period === key);
  const exp = async () => { const { exportGstr1 } = await import("../lib/gstExport"); await exportGstr1({ g1, period: win.label, gstin: settings.gstin }); };
  const docTable = (list) => (
    <Table><thead><tr className="bg-stone-50"><Th>Invoice</Th><Th>Date</Th><Th>Customer</Th><Th>GSTIN</Th><Th>Place of supply</Th><Th right>Rate</Th><Th right>Taxable</Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th><Th right>Invoice value</Th></tr></thead>
      <tbody>{list.flatMap((d) => d.rates.map((x, i) => <tr key={d.docKey + x.rate} className="border-t border-stone-100"><Td>{i === 0 ? d.number : ""}</Td><Td>{i === 0 ? fmtDMY(d.date) : ""}</Td><Td>{i === 0 ? d.party : ""}</Td><Td className="font-mono text-xs">{i === 0 ? d.gstin : ""}</Td><Td>{i === 0 ? stName(d.pos) : ""}</Td><Td right>{x.rate}%</Td><Td right>{m2(x.taxable)}</Td><Td right>{m2(x.igst)}</Td><Td right>{m2(x.cgst)}</Td><Td right>{m2(x.sgst)}</Td><Td right>{i === 0 ? m2(d.value) : ""}</Td></tr>))}</tbody></Table>
  );
  return (
    <div>
      <NoPortalNote />
      <div className="flex flex-wrap gap-2 mb-3">
        <Btn onClick={exp}><FileSpreadsheet size={14} /> Download GSTR-1 workbook</Btn>
        <Btn variant="ghost" onClick={() => setFiling({ return_type: "GSTR-1", period: key })}>{f?.status === "Filed" ? `Filed ${fmtDMY(f.filed_on)} · edit` : "Record filing (ARN)"}</Btn>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
        <StatCard label="Invoices" value={g1.totals.docs} /><StatCard label="Taxable value" value={m2(g1.totals.taxable)} /><StatCard label="IGST" value={m2(g1.totals.igst)} /><StatCard label="CGST" value={m2(g1.totals.cgst)} /><StatCard label="SGST" value={m2(g1.totals.sgst)} />
      </div>
      {g1.hsnIssues.map((w, i) => <p key={i} className="text-sm text-amber-700 mb-2 flex gap-2"><AlertTriangle size={15} className="shrink-0 mt-0.5" />{w}</p>)}
      <Sec title="4A — B2B invoices (customers with GSTIN)">{g1.b2b.length ? docTable(g1.b2b) : <Empty>No B2B invoices in this period.</Empty>}</Sec>
      <Sec title="5 — B2C large" note={`Inter-state sales to unregistered customers with invoice value above ${m2(B2CL_LIMIT)}, reported invoice by invoice.`}>{g1.b2cl.length ? docTable(g1.b2cl) : <Empty>None.</Empty>}</Sec>
      <Sec title="7 — B2C small (state-wise, rate-wise)" note="Retail counter sales and other sales to unregistered customers.">
        {g1.b2cs.length ? <Table><thead><tr className="bg-stone-50"><Th>Supply</Th><Th>Place of supply</Th><Th right>Rate</Th><Th right>Taxable</Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th><Th right>Invoices</Th></tr></thead><tbody>{g1.b2cs.map((x) => <tr key={x.supply + x.pos + x.rate} className="border-t border-stone-100"><Td>{x.supply === "INTER" ? "Inter-State" : "Intra-State"}</Td><Td>{x.pos ? stName(x.pos) : <span className="text-rose-700">state missing</span>}</Td><Td right>{x.rate}%</Td><Td right>{m2(x.taxable)}</Td><Td right>{m2(x.igst)}</Td><Td right>{m2(x.cgst)}</Td><Td right>{m2(x.sgst)}</Td><Td right>{x.docs}</Td></tr>)}</tbody></Table> : <Empty>None.</Empty>}
      </Sec>
      <Sec title="12 — HSN-wise summary">
        {g1.hsn.length ? <Table><thead><tr className="bg-stone-50"><Th>HSN</Th><Th>UQC</Th><Th right>Quantity</Th><Th right>Rate</Th><Th right>Taxable</Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th><Th right>Total</Th></tr></thead><tbody>{g1.hsn.map((x) => <tr key={x.hsn + x.rate} className="border-t border-stone-100"><Td>{x.hsn || <span className="text-rose-700">missing</span>}</Td><Td>{x.uqc}</Td><Td right>{x.qty}</Td><Td right>{x.rate}%</Td><Td right>{m2(x.taxable)}</Td><Td right>{m2(x.igst)}</Td><Td right>{m2(x.cgst)}</Td><Td right>{m2(x.sgst)}</Td><Td right>{m2(x.total)}</Td></tr>)}</tbody></Table> : <Empty>None.</Empty>}
      </Sec>
      <Sec title="13 — Documents issued">
        {g1.docsIssued.length ? <Table><thead><tr className="bg-stone-50"><Th>Series</Th><Th>From</Th><Th>To</Th><Th right>Total</Th></tr></thead><tbody>{g1.docsIssued.map((x) => <tr key={x.label} className="border-t border-stone-100"><Td>{x.label}</Td><Td>{x.from}</Td><Td>{x.to}</Td><Td right>{x.total}</Td></tr>)}</tbody></Table> : <Empty>None.</Empty>}
        <p className="text-xs text-stone-500 mt-2">Cancelled retail invoices are not counted. Credit/debit notes and exports are not handled by this module yet — add them on the portal if you have any.</p>
      </Sec>
      {filing && <FilingModal init={filing} filings={filings} settings={settings} onClose={() => setFiling(null)} onSaved={() => { setFiling(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- GSTR-3B
function Gstr3b({ settings, win, pkey: key, computed, filings, reload }) {
  const { row, led } = computed;
  const [filing, setFiling] = useState(null);
  const f = filings.find((x) => x.return_type === "GSTR-3B" && x.period === key);
  const exp = async () => { const { exportGstr3b } = await import("../lib/gstExport"); await exportGstr3b({ row, period: win.label, gstin: settings.gstin, ledgerRows: led }); };
  const R = ({ a, v, b }) => <tr className={`border-t border-stone-100 ${b ? "font-semibold bg-stone-50" : ""}`}><Td>{a}</Td>{v.map((x, i) => <Td key={i} right>{typeof x === "number" ? m2(x) : x}</Td>)}</tr>;
  return (
    <div>
      <NoPortalNote />
      <div className="flex flex-wrap gap-2 mb-3">
        <Btn onClick={exp}><FileSpreadsheet size={14} /> Download GSTR-3B workbook</Btn>
        <Btn variant="ghost" onClick={() => setFiling({ return_type: "GSTR-3B", period: key, tax_paid: row.payable })}>{f?.status === "Filed" ? `Filed ${fmtDMY(f.filed_on)} · edit` : "Record filing (ARN)"}</Btn>
      </div>
      <Sec title="3.1 — Outward supplies">
        <Table><thead><tr className="bg-stone-50"><Th>Nature</Th><Th right>Taxable value</Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th></tr></thead><tbody>
          <R a="(a) Taxable supplies (other than zero-rated, nil-rated, exempt)" v={[row.out.taxable, row.out.igst, row.out.cgst, row.out.sgst]} />
          <R a="(c) Other outward supplies (nil-rated, exempt)" v={[row.out.nil, 0, 0, 0]} /></tbody></Table>
      </Sec>
      <Sec title="3.2 — Inter-state supplies to unregistered persons">
        {row.out.interB2C.length ? <Table><thead><tr className="bg-stone-50"><Th>Place of supply</Th><Th right>Taxable value</Th><Th right>IGST</Th></tr></thead><tbody>{row.out.interB2C.map((e) => <tr key={e.pos} className="border-t border-stone-100"><Td>{e.pos ? stName(e.pos) : "state missing"}</Td><Td right>{m2(e.taxable)}</Td><Td right>{m2(e.igst)}</Td></tr>)}</tbody></Table> : <Empty>None.</Empty>}
      </Sec>
      <Sec title="4 — Eligible ITC and 6.1 — Payment" note="IGST credit is used first, then CGST and SGST; CGST and SGST credit cannot pay each other (standard set-off order).">
        <Table><thead><tr className="bg-stone-50"><Th></Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th></tr></thead><tbody>
          <R a="Tax payable (from 3.1)" v={[row.out.igst, row.out.cgst, row.out.sgst]} />
          <R a={`ITC from purchase bills in ${win.label}`} v={[row.itc.igst, row.itc.cgst, row.itc.sgst]} />
          <R a="ITC brought forward" v={[row.creditIn.i, row.creditIn.c, row.creditIn.s]} />
          <R a="To pay in cash" v={[row.cash.i, row.cash.c, row.cash.s]} b />
          <R a="ITC carried forward" v={[row.creditOut.i, row.creditOut.c, row.creditOut.s]} /></tbody></Table>
        <p className="text-sm mt-2">Total cash to pay: <b className="font-mono">{m2(row.payable)}</b></p>
        {!settings.ledger_from && <p className="text-xs text-amber-700 mt-2">Tip: set “ITC ledger starts from” and any opening credit in Settings so carry-forward credit is counted from the right period.</p>}
      </Sec>
      {led.length > 1 && <Sec title="ITC ledger (period by period)"><Table><thead><tr className="bg-stone-50"><Th>Period</Th><Th right>Output tax</Th><Th right>ITC used/added</Th><Th right>Cash paid</Th><Th right>Credit c/f</Th></tr></thead><tbody>{led.map((r) => <tr key={r.key} className="border-t border-stone-100"><Td>{r.label}</Td><Td right>{m2(r.out.igst + r.out.cgst + r.out.sgst)}</Td><Td right>{m2(r.itc.igst + r.itc.cgst + r.itc.sgst)}</Td><Td right>{m2(r.payable)}</Td><Td right>{m2(r.creditOut.i + r.creditOut.c + r.creditOut.s)}</Td></tr>)}</tbody></Table></Sec>}
      {filing && <FilingModal init={filing} filings={filings} settings={settings} onClose={() => setFiling(null)} onSaved={() => { setFiling(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- CMP-08 (composition)
function Cmp({ settings, win, pkey: key, computed, filings, reload, freq }) {
  const c = cmp08(computed.periodRows, Number(settings.composition_rate) || 1);
  const [filing, setFiling] = useState(null);
  const pk = keyOfDate("quarterly", win.to);
  return (
    <div>
      <NoPortalNote />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><StatCard label="Turnover" value={m2(c.turnover)} /><StatCard label={`Tax @ ${c.rate}%`} value={m2(c.total)} tone="warn" /><StatCard label="CGST" value={m2(c.cgst)} /><StatCard label="SGST" value={m2(c.sgst)} /></div>
      <p className="text-xs text-stone-500 mb-3">CMP-08 is filed every quarter for the quarter’s turnover. Composition dealers cannot claim input tax credit, cannot sell inter-state and do not charge GST on invoices — use the quarter picker for the quarter you are paying. Turnover here = all invoice and retail sales taxable values in the period.</p>
      <Btn onClick={() => setFiling({ return_type: "CMP-08", period: pk, tax_paid: c.total })}>Record CMP-08 filing (ARN)</Btn>
      {filing && <FilingModal init={filing} filings={filings} settings={settings} onClose={() => setFiling(null)} onSaved={() => { setFiling(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- Purchases & ITC
function Purchases({ settings, win, computed, ownState, reload }) {
  const { periodBills } = computed;
  const [edit, setEdit] = useState(null);
  const [cands, setCands] = useState(null);
  const [msg, setMsg] = useState("");
  const itc = itcOf(periodBills);
  const loadCands = async () => { const { data, error } = await supabase.rpc("gst_purchase_candidates", { p_from: win.from, p_to: win.to }); if (error) return setMsg(error.message); setCands(data || []); };
  const importOne = async (c) => {
    const g = cleanGstin(c.vendor_gstin); const inter = g && g.slice(0, 2) !== String(ownState);
    const gst = Number(c.gst_amount) || 0; const half = r2(gst / 2);
    const { error } = await supabase.from("gst_purchase_bills").insert({ bill_date: c.date, supplier_name: c.vendor, supplier_gstin: g || null, invoice_no: null, taxable: r2((Number(c.amount) || 0) - gst), igst: inter ? gst : 0, cgst: inter ? 0 : half, sgst: inter ? 0 : r2(gst - half), purchase_request_id: c.id, notes: c.item, created_by: (await supabase.auth.getUser()).data.user?.id });
    if (error) return setMsg(error.message);
    await loadCands(); reload();
  };
  const del = async (b) => { if (!window.confirm(`Delete this bill (${b.invoice_no || "no number"})?`)) return; const { error } = await supabase.from("gst_purchase_bills").delete().eq("id", b.id); if (error) setMsg(error.message); reload(); };
  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><StatCard label="Bills" value={periodBills.length} /><StatCard label="Eligible ITC" value={m2(itc.eligible.igst + itc.eligible.cgst + itc.eligible.sgst)} tone="good" /><StatCard label="Not eligible" value={m2(itc.blocked.igst + itc.blocked.cgst + itc.blocked.sgst)} sub={`${itc.blocked.n} bills`} /><StatCard label="Taxable purchases" value={m2(itc.eligible.taxable + itc.blocked.taxable)} /></div>
      <div className="flex flex-wrap gap-2 mb-3"><Btn onClick={() => setEdit({})}><Plus size={14} /> Add purchase bill</Btn><Btn variant="ghost" onClick={loadCands}>Bring in approved purchase requests with GST</Btn></div>
      {msg && <p className="text-sm text-rose-700 mb-2">{msg}</p>}
      {cands && (
        <Sec title="Approved purchase requests not yet in the ITC list" note="Adds the bill with GST split by the supplier’s state. Fill the supplier’s invoice number afterwards.">
          {cands.length ? <Table><thead><tr className="bg-stone-50"><Th>Date</Th><Th>Supplier</Th><Th>Item</Th><Th right>Total</Th><Th right>GST</Th><Th></Th></tr></thead><tbody>{cands.map((c) => <tr key={c.id} className="border-t border-stone-100"><Td>{fmtDMY(c.date)}</Td><Td>{c.vendor}</Td><Td>{c.item}</Td><Td right>{m2(c.amount)}</Td><Td right>{m2(c.gst_amount)}</Td><Td><Btn variant="ghost" onClick={() => importOne(c)}>Add to ITC</Btn></Td></tr>)}</tbody></Table> : <Empty>Nothing waiting for this period.</Empty>}
        </Sec>
      )}
      <Sec title={`Purchase bills — ${win.label}`}>
        {periodBills.length ? <Table><thead><tr className="bg-stone-50"><Th>Date</Th><Th>Supplier</Th><Th>GSTIN</Th><Th>Invoice no</Th><Th right>Taxable</Th><Th right>IGST</Th><Th right>CGST</Th><Th right>SGST</Th><Th>ITC</Th><Th></Th></tr></thead>
          <tbody>{periodBills.map((b) => <tr key={b.id} className="border-t border-stone-100"><Td>{fmtDMY(b.bill_date)}</Td><Td>{b.supplier_name}</Td><Td className="font-mono text-xs">{b.supplier_gstin}</Td><Td>{b.invoice_no || <span className="text-rose-700">missing</span>}</Td><Td right>{m2(b.taxable)}</Td><Td right>{m2(b.igst)}</Td><Td right>{m2(b.cgst)}</Td><Td right>{m2(b.sgst)}</Td><Td>{b.itc_eligible ? <Chip tone="good">Eligible</Chip> : <Chip tone="warn">Blocked</Chip>}</Td><Td><div className="flex gap-1"><button className="p-1 text-stone-500 hover:text-stone-900" aria-label="Edit bill" onClick={() => setEdit(b)}><Pencil size={14} /></button><button className="p-1 text-rose-600" aria-label="Delete bill" onClick={() => del(b)}><Trash2 size={14} /></button></div></Td></tr>)}</tbody></Table> : <Empty>No purchase bills in this period. Add the supplier tax invoices you received.</Empty>}
      </Sec>
      {edit && <BillModal init={edit} ownState={ownState} defaultDate={win.to < todayStr() ? win.to : todayStr()} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
function BillModal({ init, ownState, defaultDate, onClose, onSaved }) {
  const [f, setF] = useState({ bill_date: init.bill_date || defaultDate, supplier_name: init.supplier_name || "", supplier_gstin: init.supplier_gstin || "", invoice_no: init.invoice_no || "", taxable: init.taxable ?? "", igst: init.igst ?? 0, cgst: init.cgst ?? 0, sgst: init.sgst ?? 0, itc_eligible: init.itc_eligible !== false, notes: init.notes || "" });
  const [rate, setRate] = useState("");
  const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);
  const g = cleanGstin(f.supplier_gstin); const inter = g.length >= 2 && g.slice(0, 2) !== String(ownState);
  const autoTax = (t, r) => { const tax = r2((Number(t) || 0) * (Number(r) || 0) / 100); const h = r2(tax / 2); setF((x) => ({ ...x, taxable: t, igst: inter ? tax : 0, cgst: inter ? 0 : h, sgst: inter ? 0 : r2(tax - h) })); };
  const save = async () => {
    setErr("");
    if (!f.bill_date || !f.supplier_name.trim()) return setErr("Enter the date and supplier name.");
    if (g && !gstinValid(g)) return setErr("Supplier GSTIN is not a valid 15-character GSTIN.");
    setSaving(true);
    const row = { bill_date: f.bill_date, supplier_name: f.supplier_name.trim(), supplier_gstin: g || null, invoice_no: f.invoice_no.trim() || null, taxable: Number(f.taxable) || 0, igst: Number(f.igst) || 0, cgst: Number(f.cgst) || 0, sgst: Number(f.sgst) || 0, itc_eligible: f.itc_eligible, notes: f.notes || null };
    const q = init.id ? supabase.from("gst_purchase_bills").update(row).eq("id", init.id) : supabase.from("gst_purchase_bills").insert({ ...row, created_by: (await supabase.auth.getUser()).data.user?.id });
    const { error } = await q; setSaving(false);
    if (error) return setErr(error.message);
    onSaved();
  };
  return (
    <Modal title={init.id ? "Edit purchase bill" : "Add purchase bill"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Bill date"><input type="date" className={inputCls} value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Field>
        <Field label="Supplier invoice no"><input className={inputCls} value={f.invoice_no} onChange={(e) => setF({ ...f, invoice_no: e.target.value })} /></Field>
      </div>
      <Field label="Supplier name"><input className={inputCls} value={f.supplier_name} onChange={(e) => setF({ ...f, supplier_name: e.target.value })} /></Field>
      <Field label="Supplier GSTIN"><input className={`${inputCls} font-mono`} value={f.supplier_gstin} onChange={(e) => setF({ ...f, supplier_gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Taxable value (before GST)"><input type="number" min="0" step="0.01" className={inputCls} value={f.taxable} onChange={(e) => autoTax(e.target.value, rate)} /></Field>
        <Field label="GST rate % (fills the split)"><input type="number" min="0" className={inputCls} value={rate} onChange={(e) => { setRate(e.target.value); autoTax(f.taxable, e.target.value); }} placeholder={g ? (inter ? "IGST (other state)" : "CGST+SGST (same state)") : "enter GSTIN first"} /></Field>
        <Field label="IGST"><input type="number" min="0" step="0.01" className={inputCls} value={f.igst} onChange={(e) => setF({ ...f, igst: e.target.value })} /></Field>
        <Field label="CGST"><input type="number" min="0" step="0.01" className={inputCls} value={f.cgst} onChange={(e) => setF({ ...f, cgst: e.target.value })} /></Field>
        <Field label="SGST"><input type="number" min="0" step="0.01" className={inputCls} value={f.sgst} onChange={(e) => setF({ ...f, sgst: e.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm mb-3"><input type="checkbox" checked={f.itc_eligible} onChange={(e) => setF({ ...f, itc_eligible: e.target.checked })} /> ITC can be claimed on this bill <span className="text-xs text-stone-500">(untick for blocked credits, e.g. personal-use items)</span></label>
      {err && <p className="text-sm text-rose-700 mb-2">{err}</p>}
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Save bill"}</Btn></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- 2B & IMS
function Recon({ settings, pkey: key, win, computed }) {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState("");
  const [ld, setLd] = useState(false);
  const [allBills, setAllBills] = useState([]);
  const load = useCallback(async () => {
    setLd(true);
    const { data, error } = await supabase.from("gst_2b_entries").select("*").eq("period", key).order("supplier_gstin");
    if (error) setMsg(error.message);
    setRows((data || []).map((e) => ({ ...e, taxable: Number(e.taxable), igst: Number(e.igst), cgst: Number(e.cgst), sgst: Number(e.sgst), cess: Number(e.cess) })));
    // bills from the whole window (a 2B may list bills dated in earlier months)
    const b = await fetchAll(() => supabase.from("gst_purchase_bills").select("*").order("id"));
    setAllBills(b.map((x) => ({ ...x, taxable: Number(x.taxable), igst: Number(x.igst), cgst: Number(x.cgst), sgst: Number(x.sgst), cess: Number(x.cess) })));
    setLd(false);
  }, [key]);
  useEffect(() => { load(); }, [load]);
  const rec = useMemo(() => reconcile(allBills, rows, { from: win.from, to: win.to }), [allBills, rows, win.from, win.to]);
  const upload = async (file) => {
    setMsg("");
    const text = await file.text();
    const p = /\.json$/i.test(file.name) || text.trim().startsWith("{") ? parse2BJson(text) : parse2BCsv(text);
    if (!p.ok) return setMsg(p.error);
    if (!p.rows.length) return setMsg("No invoices were found in that file.");
    if (rows.length && !window.confirm(`This period already has ${rows.length} rows from an earlier upload. Replace them with ${p.rows.length} new rows? (IMS choices on the old rows will be lost.)`)) return;
    const del = await supabase.from("gst_2b_entries").delete().eq("period", key);
    if (del.error) return setMsg(del.error.message);
    for (let i = 0; i < p.rows.length; i += 200) {
      const { error } = await supabase.from("gst_2b_entries").insert(p.rows.slice(i, i + 200).map((r) => ({ ...r, period: key })));
      if (error) return setMsg(error.message);
    }
    setMsg(`Loaded ${p.rows.length} invoices from GSTR-2B.${p.skipped ? ` ${p.skipped} row(s) skipped (no invoice number/date).` : ""}${p.creditNotes ? ` ${p.creditNotes} credit/debit note(s) in the file were not loaded — check them on the portal.` : ""}`);
    load();
  };
  const ims = async (e, v) => { const { error } = await supabase.from("gst_2b_entries").update({ ims_action: v }).eq("id", e.id); if (error) setMsg(error.message); load(); };
  const exp = async () => { const { exportRecon } = await import("../lib/gstExport"); await exportRecon({ rows: rec.rows, period: win.label }); };
  const S = rec.summary;
  const tone = { Matched: "good", Mismatch: "bad", "Possible match": "warn", "Not in books": "warn", "Not in 2B": "bad" };
  return (
    <div>
      <p className="text-xs text-stone-500 mb-3">Download your GSTR-2B for {win.label} from the GST portal (Returns → GSTR-2B → Download JSON, or the Excel converted to CSV with columns Supplier GSTIN, Invoice no, Invoice date, Taxable value, IGST, CGST, SGST) and upload it here. It is matched against your purchase bills by supplier GSTIN + invoice number. The IMS choice is only your own note — Accept/Reject must still be done on the portal.</p>
      <div className="flex flex-wrap gap-2 mb-3">
        <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-indigo-900 text-white hover:bg-indigo-800 cursor-pointer"><Upload size={14} /> Upload GSTR-2B (JSON / CSV)<input type="file" accept=".json,.csv,application/json,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} /></label>
        {rec.rows.length > 0 && <Btn variant="ghost" onClick={exp}><Download size={14} /> Download reconciliation</Btn>}
      </div>
      {msg && <p className="text-sm text-stone-700 mb-3">{msg}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
        <StatCard label="Matched" value={S.matched} tone="good" /><StatCard label="Mismatch" value={S.mismatch} tone={S.mismatch ? "bad" : "slate"} /><StatCard label="Possible match" value={S.possible} tone={S.possible ? "warn" : "slate"} sub="invoice no differs" /><StatCard label="Not in books" value={S.notInBooks} sub={m2(S.itcUnclaimed)} tone={S.notInBooks ? "warn" : "slate"} /><StatCard label="Not in 2B" value={S.notIn2b} sub={`ITC at risk ${m2(S.itcAtRisk)}`} tone={S.notIn2b ? "bad" : "slate"} />
      </div>
      {ld ? <div className="text-stone-500 text-sm">Loading…</div> : rec.rows.length ? (
        <Card className="p-3"><Table><thead><tr className="bg-stone-50"><Th>Status</Th><Th>Supplier</Th><Th>Invoice (2B)</Th><Th>Invoice (books)</Th><Th right>Tax (2B)</Th><Th right>Tax (books)</Th><Th right>Difference</Th><Th>IMS note</Th></tr></thead>
          <tbody>{rec.rows.map((x, i) => { const e = x.e, b = x.b; return <tr key={i} className="border-t border-stone-100"><Td><Chip tone={tone[x.status]}>{x.status}</Chip></Td><Td>{e?.supplier_name || b?.supplier_name}<div className="font-mono text-[11px] text-stone-500">{e?.supplier_gstin || b?.supplier_gstin}</div></Td><Td>{e?.invoice_no}</Td><Td>{b?.invoice_no}</Td><Td right>{e ? m2(e.igst + e.cgst + e.sgst) : "—"}</Td><Td right>{b ? m2(b.igst + b.cgst + b.sgst) : "—"}</Td><Td right>{m2(x.diff)}</Td><Td>{e ? <select className="border border-stone-300 rounded px-1 py-1 text-xs" value={e.ims_action} onChange={(ev) => ims(e, ev.target.value)}><option>Pending</option><option>Accept</option><option>Reject</option></select> : "—"}</Td></tr>; })}</tbody></Table></Card>
      ) : <Empty>Upload the GSTR-2B to see the matching. Bills in this period with no 2B will show as “Not in 2B”.</Empty>}
    </div>
  );
}

// ---------------------------------------------------------------- Filing tracker
function Filings({ settings, freq, scheme, filings, reload }) {
  const [edit, setEdit] = useState(null);
  const thisKey = keyOfDate(scheme === "composition" ? "quarterly" : freq, todayStr());
  const f2 = scheme === "composition" ? "quarterly" : freq;
  const keys = keysBetween(f2, prevKey(f2, prevKey(f2, prevKey(f2, prevKey(f2, thisKey)))), thisKey);
  const items = keys.flatMap((k) => dueDates({ scheme, freq: f2, key: k, stateCode: settings.state_code }));
  const fyNow = Number(fyKeyOfDate(todayStr()));
  [fyNow - 1, fyNow - 2].forEach((y) => items.push(...annualDue({ scheme, fy: String(y) })));
  const byId = new Map(filings.map((f) => [f.return_type + "|" + f.period, f]));
  const list = items.map((it) => ({ ...it, rec: byId.get(it.type + "|" + it.period) })).sort((a, b) => (b.rec?.due_date || b.due).localeCompare(a.rec?.due_date || a.due));
  const extra = filings.filter((f) => !items.some((it) => it.type === f.return_type && it.period === f.period));
  const statusChip = (it) => { const due = it.rec?.due_date || it.due; if (it.rec?.status === "Filed") return <Chip tone="good">Filed {fmtDMY(it.rec.filed_on)}</Chip>; const d = daysTo(due); return d < 0 ? <Chip tone="bad">Overdue {-d}d</Chip> : <Chip tone={d <= 5 ? "warn" : "slate"}>{d}d left</Chip>; };
  return (
    <div>
      <p className="text-xs text-stone-500 mb-3">Standard due dates are shown. If the Government extends a date, open the row and change the due date. Returns are filed on the GST portal — record the ARN here once done.</p>
      <Card className="p-3 mb-3"><Table><thead><tr className="bg-stone-50"><Th>Return</Th><Th>Period</Th><Th>Due</Th><Th>Status</Th><Th>ARN</Th><Th right>Tax paid</Th><Th right>Late fee + interest</Th><Th></Th></tr></thead>
        <tbody>{list.map((it) => <tr key={it.type + it.period} className="border-t border-stone-100"><Td><b>{it.type}</b></Td><Td>{it.period.startsWith("FY") ? `FY ${it.period.slice(2)}-${String(Number(it.period.slice(2)) + 1).slice(2)}` : windowOf(it.period.includes("Q") ? "quarterly" : "monthly", it.period).label}</Td><Td>{fmtDMY(it.rec?.due_date || it.due)}</Td><Td>{statusChip(it)}</Td><Td className="font-mono text-xs">{it.rec?.arn || ""}</Td><Td right>{it.rec ? m2(it.rec.tax_paid) : ""}</Td><Td right>{it.rec ? m2(Number(it.rec.late_fee) + Number(it.rec.interest)) : ""}</Td><Td><Btn variant="ghost" onClick={() => setEdit({ return_type: it.type, period: it.period, due_date: it.due, ...(it.rec || {}) })}>{it.rec?.status === "Filed" ? "Edit" : "Record filing"}</Btn></Td></tr>)}</tbody></Table></Card>
      {extra.length > 0 && <Sec title="Other recorded returns"><Table><thead><tr className="bg-stone-50"><Th>Return</Th><Th>Period</Th><Th>Filed</Th><Th>ARN</Th></tr></thead><tbody>{extra.map((f) => <tr key={f.id} className="border-t border-stone-100"><Td>{f.return_type}</Td><Td>{f.period}</Td><Td>{fmtDMY(f.filed_on)}</Td><Td>{f.arn}</Td></tr>)}</tbody></Table></Sec>}
      <Btn variant="ghost" onClick={() => setEdit({ return_type: "GSTR-1A", period: "", custom: true })}><Plus size={14} /> Record another return (IFF, GSTR-1A, reply…)</Btn>
      {edit && <FilingModal init={edit} filings={filings} settings={settings} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
function FilingModal({ init, onClose, onSaved }) {
  const [f, setF] = useState({ return_type: init.return_type, period: init.period || "", due_date: init.due_date || "", status: init.status || "Filed", filed_on: init.filed_on || todayStr(), arn: init.arn || "", tax_paid: init.tax_paid ?? 0, late_fee: init.late_fee ?? 0, interest: init.interest ?? 0, notes: init.notes || "" });
  const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!f.return_type.trim() || !f.period.trim()) return setErr("Enter the return and period.");
    if (f.status === "Filed" && !f.filed_on) return setErr("Enter the date filed.");
    setSaving(true);
    const row = { return_type: f.return_type.trim(), period: f.period.trim(), due_date: f.due_date || null, status: f.status, filed_on: f.status === "Filed" ? f.filed_on : null, arn: f.arn.trim() || null, tax_paid: Number(f.tax_paid) || 0, late_fee: Number(f.late_fee) || 0, interest: Number(f.interest) || 0, notes: f.notes || null, updated_by: (await supabase.auth.getUser()).data.user?.id, updated_at: new Date().toISOString() };
    const { error } = await supabase.from("gst_filings").upsert(row, { onConflict: "return_type,period" });
    setSaving(false);
    if (error) return setErr(error.message);
    onSaved();
  };
  return (
    <Modal title={`${f.return_type} — ${f.period}`} onClose={onClose}>
      {init.custom && <div className="grid grid-cols-2 gap-3"><Field label="Return"><input className={inputCls} value={f.return_type} onChange={(e) => setF({ ...f, return_type: e.target.value })} /></Field><Field label="Period (e.g. 2026-12)"><input className={inputCls} value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field></div>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Status"><select className={inputCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option>Filed</option><option>Pending</option></select></Field>
        <Field label="Due date"><input type="date" className={inputCls} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        {f.status === "Filed" && <Field label="Filed on"><input type="date" className={inputCls} value={f.filed_on} onChange={(e) => setF({ ...f, filed_on: e.target.value })} /></Field>}
        <Field label="ARN (acknowledgement number)"><input className={`${inputCls} font-mono`} value={f.arn} onChange={(e) => setF({ ...f, arn: e.target.value })} /></Field>
        <Field label="Tax paid (cash)"><input type="number" min="0" step="0.01" className={inputCls} value={f.tax_paid} onChange={(e) => setF({ ...f, tax_paid: e.target.value })} /></Field>
        <Field label="Late fee"><input type="number" min="0" step="0.01" className={inputCls} value={f.late_fee} onChange={(e) => setF({ ...f, late_fee: e.target.value })} /></Field>
        <Field label="Interest"><input type="number" min="0" step="0.01" className={inputCls} value={f.interest} onChange={(e) => setF({ ...f, interest: e.target.value })} /></Field>
      </div>
      <Field label="Notes"><input className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {err && <p className="text-sm text-rose-700 mb-2">{err}</p>}
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Notices
function Notices({ notices, reload }) {
  const [edit, setEdit] = useState(null);
  const del = async (n) => { if (!window.confirm("Delete this notice record?")) return; await supabase.from("gst_notices").delete().eq("id", n.id); reload(); };
  return (
    <div>
      <p className="text-xs text-stone-500 mb-3">Keep every GST notice here (scrutiny, demand, show-cause, registration) with its reply deadline. Replies are filed on the GST portal — note the date and what you replied.</p>
      <div className="mb-3"><Btn onClick={() => setEdit({})}><Plus size={14} /> Add notice</Btn></div>
      <Card className="p-3">{notices.length ? <Table><thead><tr className="bg-stone-50"><Th>Notice</Th><Th>Type</Th><Th>Issued</Th><Th>Reply due</Th><Th right>Amount</Th><Th>Status</Th><Th></Th></tr></thead>
        <tbody>{notices.map((n) => { const d = n.reply_due ? daysTo(n.reply_due) : null; return <tr key={n.id} className="border-t border-stone-100"><Td>{n.notice_no}<div className="text-[11px] text-stone-500">{n.din ? `DIN ${n.din}` : ""} {n.period || ""}</div></Td><Td>{n.notice_type}</Td><Td>{fmtDMY(n.issue_date)}</Td><Td>{fmtDMY(n.reply_due)} {n.status === "Open" && d !== null && <Chip tone={d < 0 ? "bad" : d <= 7 ? "warn" : "slate"}>{d < 0 ? `${-d}d late` : `${d}d left`}</Chip>}</Td><Td right>{n.amount_demanded ? m2(n.amount_demanded) : ""}</Td><Td><Chip tone={n.status === "Open" ? "bad" : n.status === "Replied" ? "warn" : "good"}>{n.status}</Chip></Td><Td><div className="flex gap-1"><button className="p-1 text-stone-500 hover:text-stone-900" aria-label="Edit notice" onClick={() => setEdit(n)}><Pencil size={14} /></button><button className="p-1 text-rose-600" aria-label="Delete notice" onClick={() => del(n)}><Trash2 size={14} /></button></div></Td></tr>; })}</tbody></Table> : <Empty>No notices recorded.</Empty>}</Card>
      {edit && <NoticeModal init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
const NOTICE_TYPES = ["ASMT-10 (scrutiny)", "DRC-01 (show cause)", "DRC-01A (pre-show cause)", "GSTR-3A (return default)", "REG-03 (registration)", "REG-17 (cancellation)", "Other"];
function NoticeModal({ init, onClose, onSaved }) {
  const [f, setF] = useState({ notice_no: init.notice_no || "", notice_type: init.notice_type || NOTICE_TYPES[0], din: init.din || "", issue_date: init.issue_date || todayStr(), reply_due: init.reply_due || "", period: init.period || "", amount_demanded: init.amount_demanded ?? 0, status: init.status || "Open", replied_on: init.replied_on || "", reply_notes: init.reply_notes || "", notes: init.notes || "" });
  const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!f.notice_no.trim()) return setErr("Enter the notice / reference number.");
    setSaving(true);
    const row = { notice_no: f.notice_no.trim(), notice_type: f.notice_type, din: f.din.trim() || null, issue_date: f.issue_date || null, reply_due: f.reply_due || null, period: f.period.trim() || null, amount_demanded: Number(f.amount_demanded) || 0, status: f.status, replied_on: f.replied_on || null, reply_notes: f.reply_notes || null, notes: f.notes || null };
    const q = init.id ? supabase.from("gst_notices").update(row).eq("id", init.id) : supabase.from("gst_notices").insert({ ...row, created_by: (await supabase.auth.getUser()).data.user?.id });
    const { error } = await q; setSaving(false);
    if (error) return setErr(error.message);
    onSaved();
  };
  return (
    <Modal title={init.id ? "Edit notice" : "Add GST notice"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Notice / reference no"><input className={inputCls} value={f.notice_no} onChange={(e) => setF({ ...f, notice_no: e.target.value })} /></Field>
        <Field label="Type"><select className={inputCls} value={f.notice_type} onChange={(e) => setF({ ...f, notice_type: e.target.value })}>{NOTICE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Issued on"><input type="date" className={inputCls} value={f.issue_date} onChange={(e) => setF({ ...f, issue_date: e.target.value })} /></Field>
        <Field label="Reply due"><input type="date" className={inputCls} value={f.reply_due} onChange={(e) => setF({ ...f, reply_due: e.target.value })} /></Field>
        <Field label="DIN"><input className={`${inputCls} font-mono`} value={f.din} onChange={(e) => setF({ ...f, din: e.target.value })} /></Field>
        <Field label="Period concerned"><input className={inputCls} value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} placeholder="e.g. FY 2025-26" /></Field>
        <Field label="Amount demanded"><input type="number" min="0" className={inputCls} value={f.amount_demanded} onChange={(e) => setF({ ...f, amount_demanded: e.target.value })} /></Field>
        <Field label="Status"><select className={inputCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option>Open</option><option>Replied</option><option>Closed</option></select></Field>
        {f.status !== "Open" && <Field label="Replied on"><input type="date" className={inputCls} value={f.replied_on} onChange={(e) => setF({ ...f, replied_on: e.target.value })} /></Field>}
      </div>
      <Field label="What the notice asks"><textarea rows={2} className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      {f.status !== "Open" && <Field label="Reply summary"><textarea rows={2} className={inputCls} value={f.reply_notes} onChange={(e) => setF({ ...f, reply_notes: e.target.value })} /></Field>}
      {err && <p className="text-sm text-rose-700 mb-2">{err}</p>}
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Save notice"}</Btn></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Annual
function Annual({ settings, scheme, ownState }) {
  const [fy, setFy] = useState(() => fyKeyOfDate(todayStr()));
  const [res, setRes] = useState(null); const [err, setErr] = useState("");
  const w = fyWindow(fy);
  useEffect(() => {
    let dead = false; setRes(null); setErr("");
    (async () => {
      try {
        const d = await loadRange(w.from, w.to, ownState);
        const led = ledger({ freq: "monthly", fromKey: w.from.slice(0, 7), toKey: w.to.slice(0, 7), sales: d.rows, bills: d.bills, opening: { i: 0, c: 0, s: 0 } });
        const g = gstr1(d.rows);
        const filed = (await supabase.from("gst_filings").select("*").like("period", `${fy}-%`)).data || [];
        if (!dead) setRes({ d, led, g, filed });
      } catch (e) { if (!dead) setErr(e.message || String(e)); }
    })();
    return () => { dead = true; };
    // eslint-disable-next-line
  }, [fy]);
  const thisFy = Number(fyKeyOfDate(todayStr()));
  const tot = res ? res.led.reduce((a, r) => ({ out: a.out + r.out.igst + r.out.cgst + r.out.sgst, itc: a.itc + r.itc.igst + r.itc.cgst + r.itc.sgst, taxable: a.taxable + r.out.taxable + r.out.nil }), { out: 0, itc: 0, taxable: 0 }) : null;
  const due = annualDue({ scheme, fy })[0];
  const c = res ? cmp08(res.d.rows, Number(settings.composition_rate) || 1) : null;
  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-3"><label className="text-xs text-stone-500">Financial year<select className={`${inputCls} block`} value={fy} onChange={(e) => setFy(e.target.value)}>{[thisFy, thisFy - 1, thisFy - 2].map((y) => <option key={y} value={y}>{y}-{String(y + 1).slice(2)}</option>)}</select></label><span className="text-sm text-stone-600">{due.type} due {fmtDMY(due.due)}</span></div>
      <p className="text-xs text-stone-500 mb-3">A year-end summary built from the same data as the monthly returns — use it to prepare {due.type} and to compare with what you filed. The annual return itself is filed on the portal.</p>
      {err && <p className="text-sm text-rose-700">{err}</p>}
      {!res && !err && <div className="text-stone-500 text-sm flex items-center gap-2"><Loader2 className="animate-spin" size={14} /> Calculating the year…</div>}
      {res && (<>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><StatCard label="Turnover (taxable)" value={m2(tot.taxable)} /><StatCard label="Output tax" value={m2(tot.out)} /><StatCard label="ITC" value={m2(tot.itc)} tone="good" /><StatCard label={scheme === "composition" ? `Composition tax @ ${c.rate}%` : "Net tax"} value={m2(scheme === "composition" ? c.total : tot.out - tot.itc)} tone="warn" /></div>
        <Sec title="Month by month"><Table><thead><tr className="bg-stone-50"><Th>Month</Th><Th right>Taxable sales</Th><Th right>Output tax</Th><Th right>ITC</Th><Th right>Cash paid (calc.)</Th></tr></thead><tbody>{res.led.map((r) => <tr key={r.key} className="border-t border-stone-100"><Td>{r.label}</Td><Td right>{m2(r.out.taxable + r.out.nil)}</Td><Td right>{m2(r.out.igst + r.out.cgst + r.out.sgst)}</Td><Td right>{m2(r.itc.igst + r.itc.cgst + r.itc.sgst)}</Td><Td right>{m2(r.payable)}</Td></tr>)}</tbody></Table></Sec>
        {scheme !== "composition" && <Sec title="HSN-wise outward supplies (year)"><Table><thead><tr className="bg-stone-50"><Th>HSN</Th><Th right>Rate</Th><Th right>Quantity</Th><Th right>Taxable</Th><Th right>Total tax</Th></tr></thead><tbody>{res.g.hsn.map((x) => <tr key={x.hsn + x.rate} className="border-t border-stone-100"><Td>{x.hsn || "missing"}</Td><Td right>{x.rate}%</Td><Td right>{x.qty}</Td><Td right>{m2(x.taxable)}</Td><Td right>{m2(x.igst + x.cgst + x.sgst)}</Td></tr>)}</tbody></Table></Sec>}
        <p className="text-xs text-stone-500">The monthly “cash paid” here ignores credit brought forward from before this year; use the GSTR-3B tab for the exact figure of each filing.</p>
      </>)}
    </div>
  );
}

// ---------------------------------------------------------------- Settings
function Settings({ settings, onSaved }) {
  const [f, setF] = useState({ gstin: settings.gstin || "", legal_name: settings.legal_name || "", state_code: settings.state_code || "37", scheme: settings.scheme, filing_freq: settings.filing_freq, composition_rate: settings.composition_rate, ledger_from: settings.ledger_from || "", opening_igst: settings.opening_igst, opening_cgst: settings.opening_cgst, opening_sgst: settings.opening_sgst });
  const [err, setErr] = useState(""); const [ok, setOk] = useState(false);
  const g = cleanGstin(f.gstin);
  useEffect(() => { if (g.length === 15 && gstinValid(g) && GST_STATES[g.slice(0, 2)]) setF((x) => ({ ...x, state_code: g.slice(0, 2) })); }, [g]);
  const save = async () => {
    setErr(""); setOk(false);
    if (g && !gstinValid(g)) return setErr("That is not a valid 15-character GSTIN.");
    const { error } = await supabase.from("gst_settings").update({ gstin: g || null, legal_name: f.legal_name || null, state_code: f.state_code, scheme: f.scheme, filing_freq: f.scheme === "composition" ? "quarterly" : f.filing_freq, composition_rate: Number(f.composition_rate) || 1, ledger_from: f.ledger_from || null, opening_igst: Number(f.opening_igst) || 0, opening_cgst: Number(f.opening_cgst) || 0, opening_sgst: Number(f.opening_sgst) || 0, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) return setErr(error.message);
    setOk(true); onSaved();
  };
  return (
    <Card className="p-5 max-w-2xl">
      <div className="grid sm:grid-cols-2 gap-x-3">
        <Field label="Business GSTIN"><input className={`${inputCls} font-mono`} value={f.gstin} maxLength={15} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} />{g.length === 15 && <span className={`text-xs ${gstinValid(g) ? "text-emerald-700" : "text-amber-700"}`}>{gstinValid(g) ? "Valid GSTIN" : "Check the 15 characters"}</span>}</Field>
        <Field label="Legal name"><input className={inputCls} value={f.legal_name} onChange={(e) => setF({ ...f, legal_name: e.target.value })} /></Field>
        <Field label="State (place of supply for local sales)"><select className={inputCls} value={f.state_code} onChange={(e) => setF({ ...f, state_code: e.target.value })}>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{c} — {n}</option>)}</select></Field>
        <Field label="Registration type"><select className={inputCls} value={f.scheme} onChange={(e) => setF({ ...f, scheme: e.target.value })}><option value="regular">Regular taxpayer (GSTR-1, GSTR-3B)</option><option value="composition">Composition scheme (CMP-08, GSTR-4)</option></select></Field>
        {f.scheme === "regular" && <Field label="Return filing"><select className={inputCls} value={f.filing_freq} onChange={(e) => setF({ ...f, filing_freq: e.target.value })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly (QRMP, turnover up to ₹5 crore)</option></select></Field>}
        {f.scheme === "composition" && <Field label="Composition tax rate % of turnover"><input type="number" min="0" step="0.5" className={inputCls} value={f.composition_rate} onChange={(e) => setF({ ...f, composition_rate: e.target.value })} /></Field>}
      </div>
      {f.scheme === "regular" && (<>
        <h4 className="font-semibold text-sm mt-2 mb-1">Input tax credit ledger</h4>
        <p className="text-xs text-stone-500 mb-2">Tells the module where to start counting credit. Enter the ITC balance on your GST portal credit ledger at the start of the first period you will file from this app (leave 0 if none).</p>
        <div className="grid sm:grid-cols-4 gap-x-3">
          <Field label="Ledger starts from (month)"><input type="month" className={inputCls} value={(f.ledger_from || "").slice(0, 7)} onChange={(e) => setF({ ...f, ledger_from: e.target.value })} /></Field>
          <Field label="Opening IGST credit"><input type="number" min="0" className={inputCls} value={f.opening_igst} onChange={(e) => setF({ ...f, opening_igst: e.target.value })} /></Field>
          <Field label="Opening CGST credit"><input type="number" min="0" className={inputCls} value={f.opening_cgst} onChange={(e) => setF({ ...f, opening_cgst: e.target.value })} /></Field>
          <Field label="Opening SGST credit"><input type="number" min="0" className={inputCls} value={f.opening_sgst} onChange={(e) => setF({ ...f, opening_sgst: e.target.value })} /></Field>
        </div>
      </>)}
      {err && <p className="text-sm text-rose-700 mb-2">{err}</p>}{ok && <p className="text-sm text-emerald-700 mb-2">Saved.</p>}
      <Btn onClick={save}>Save settings</Btn>
    </Card>
  );
}
