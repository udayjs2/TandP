// GST return calculations (pure functions, no database access) — used by the GST module.
// Everything here PREPARES figures; filing itself is done on the GST portal by the owner.
import { cleanGstin, gstinValid } from "./gst";

export const r2 = (n) => Math.round((Number(n) || 0) * 100 + (Number(n) >= 0 ? 1e-9 : -1e-9)) / 100;
const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const B2CL_LIMIT = 100000; // inter-state B2C invoice value above this is reported invoice-wise (from 1 Aug 2024)

// ---------- periods ----------
// month key "2026-12"; quarter key "2026-Q3" = Q3 of the financial year starting April 2026 (Oct–Dec 2026); FY key "2026" = 2026-27.
export function monthWindow(key) {
  const [y, m] = key.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { key, label: `${MONTHS[m - 1]} ${y}`, from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, endY: y, endM: m };
}
export function quarterWindow(key) {
  const [ys, qs] = key.split("-Q");
  const y = Number(ys), q = Number(qs);
  const startM = [4, 7, 10, 1][q - 1];
  const sy = q === 4 ? y + 1 : y;
  const endM = startM + 2;
  const last = new Date(Date.UTC(sy, endM, 0)).getUTCDate();
  return { key, label: `Q${q} FY ${y}-${String(y + 1).slice(2)} (${MONTHS[startM - 1]}–${MONTHS[endM - 1]} ${sy})`, from: `${sy}-${pad(startM)}-01`, to: `${sy}-${pad(endM)}-${pad(last)}`, endY: sy, endM };
}
export const fyWindow = (key) => ({ key, label: `FY ${key}-${String(Number(key) + 1).slice(2)}`, from: `${key}-04-01`, to: `${Number(key) + 1}-03-31` });
export const windowOf = (freq, key) => (freq === "quarterly" ? quarterWindow(key) : monthWindow(key));
export function keyOfDate(freq, d) {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  if (freq !== "quarterly") return `${y}-${pad(m)}`;
  const fy = m >= 4 ? y : y - 1;
  const q = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4;
  return `${fy}-Q${q}`;
}
export function fyKeyOfDate(d) { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return String(m >= 4 ? y : y - 1); }
export function nextKey(freq, key) {
  if (freq === "quarterly") { const [y, q] = key.split("-Q").map(Number); return q === 4 ? `${y + 1}-Q1` : `${y}-Q${q + 1}`; }
  const [y, m] = key.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
}
export function prevKey(freq, key) {
  if (freq === "quarterly") { const [y, q] = key.split("-Q").map(Number); return q === 1 ? `${y - 1}-Q4` : `${y}-Q${q - 1}`; }
  const [y, m] = key.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}
export function keysBetween(freq, fromKey, toKey) {
  const out = []; let k = fromKey;
  for (let i = 0; i < 400 && k <= toKey; i++) { out.push(k); k = nextKey(freq, k); }
  return out;
}
const addDays = (ymd, day, monthsAfter) => { // day `day` of the month that is `monthsAfter` months after ymd's month
  let y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7)) + monthsAfter;
  while (m > 12) { m -= 12; y++; }
  return `${y}-${pad(m)}-${pad(day)}`;
};
// States whose QRMP GSTR-3B is due on the 22nd (others: the 24th)
const DUE22 = new Set(["22", "23", "24", "26", "27", "29", "30", "31", "32", "33", "34", "35", "36", "37"]);

// Standard due dates for one return period. The Government sometimes extends them; the tracker lets you override the date.
export function dueDates({ scheme = "regular", freq = "monthly", key, stateCode = "37" }) {
  const w = windowOf(freq, key);
  if (scheme === "composition") return [{ type: "CMP-08", period: key, freq: "quarterly", due: addDays(w.to, 18, 1), note: "Quarterly payment statement (pay by the 18th after the quarter)" }];
  if (freq === "quarterly") return [
    { type: "GSTR-1", period: key, due: addDays(w.to, 13, 1), note: "Quarterly (QRMP)" },
    { type: "GSTR-3B", period: key, due: addDays(w.to, DUE22.has(String(stateCode)) ? 22 : 24, 1), note: "Quarterly (QRMP)" },
  ];
  return [
    { type: "GSTR-1", period: key, due: addDays(w.to, 11, 1), note: "Monthly" },
    { type: "GSTR-3B", period: key, due: addDays(w.to, 20, 1), note: "Monthly" },
  ];
}
export function annualDue({ scheme = "regular", fy }) {
  const y = Number(fy);
  return scheme === "composition"
    ? [{ type: "GSTR-4", period: `FY${fy}`, due: `${y + 1}-04-30`, note: "Annual return for composition dealers" }]
    : [{ type: "GSTR-9", period: `FY${fy}`, due: `${y + 1}-12-31`, note: "Annual return (optional if turnover is up to ₹2 crore)" }];
}

// ---------- helpers ----------
export const stateCodeOf = (gstin) => cleanGstin(gstin).slice(0, 2);
// "INV/0012", "inv-12" and "INV12" all become the same key (zeros after a letter or symbol are dropped)
export const normInv = (s) => String(s || "").toUpperCase().replace(/(^|[^0-9])0+(?=[0-9])/g, "$1").replace(/[^A-Z0-9]/g, "");
const taxOf = (taxable, rate, supply) => {
  const t = r2((taxable * rate) / 100);
  if (supply === "INTER") return { igst: t, cgst: 0, sgst: 0 };
  const h = r2((taxable * rate) / 200);
  return { igst: 0, cgst: h, sgst: h };
};
const isCancelled = (s) => /cancel/i.test(String(s || ""));

// ---------- sales rows ----------
// One row per invoice line. invoices: order invoices (items[] with price before GST); retail: RPC rows from gst_retail_sales.
export function salesRows({ invoices = [], retail = [], ownState = "37", from, to }) {
  const rows = []; const warnings = []; const skipped = { noGst: [], cancelled: 0 };
  const inRange = (d) => d && (!from || d >= from) && (!to || d <= to);
  for (const inv of invoices) {
    const date = String(inv.issue_date || "").slice(0, 10);
    if (!inRange(date)) continue;
    if (isCancelled(inv.status)) { skipped.cancelled++; continue; }
    const type = inv.gst_type;
    if (type !== "intra" && type !== "inter") { skipped.noGst.push(inv); continue; }
    const g = cleanGstin(inv.customer_gstin);
    const registered = g && gstinValid(g);
    if (g && !registered) warnings.push(`Invoice ${inv.invoice_number || ""}: customer GSTIN “${g}” is not valid, treated as an unregistered customer.`);
    const supply = type === "inter" ? "INTER" : "INTRA";
    const pos = registered ? g.slice(0, 2) : supply === "INTRA" ? String(ownState) : "";
    if (registered && ((g.slice(0, 2) === String(ownState)) !== (supply === "INTRA"))) warnings.push(`Invoice ${inv.invoice_number || ""}: GST type (${supply === "INTER" ? "IGST" : "CGST+SGST"}) does not match the customer's state (GSTIN starts ${g.slice(0, 2)}).`);
    if (!registered && supply === "INTER") warnings.push(`Invoice ${inv.invoice_number || ""}: inter-state sale to an unregistered customer — the customer's state is not recorded (needed for GSTR-1).`);
    const items = Array.isArray(inv.items) ? inv.items : [];
    const docRows = [];
    for (const it of items) {
      const taxable = r2((Number(it.quantity) || 0) * (Number(it.price) || 0));
      if (!taxable) continue;
      docRows.push({ src: "invoice", docKey: "i:" + inv.id, number: inv.invoice_number || String(inv.id).slice(0, 8), date, party: inv.customer_name, gstin: registered ? g : "", pos, supply, rate: Number(it.gst_rate) || 0, taxable, hsn: String(it.hsn_code || "").trim(), qty: Number(it.quantity) || 0, desc: it.description || "" });
    }
    if (!docRows.length) continue;
    const value = docRows.reduce((s, r) => s + r.taxable, 0) + docRows.reduce((s, r) => s + r2(r.taxable * r.rate / 100), 0);
    docRows.forEach((r) => (r.docValue = r2(value)));
    rows.push(...docRows);
  }
  for (const inv of retail) {
    const date = String(inv.date || "").slice(0, 10);
    if (!inRange(date)) continue;
    if (isCancelled(inv.status)) { skipped.cancelled++; continue; }
    const lines = inv.lines || [];
    const sum = lines.reduce((s, l) => s + (Number(l.line_total) || 0), 0);
    const target = (Number(inv.total) || 0) - (Number(inv.gst) || 0);
    const k = sum > 0 && target > 0 ? target / sum : 1; // handles a discount on the bill
    const docRows = lines.map((l) => ({ src: "retail", docKey: "r:" + inv.id, number: inv.number, date, party: inv.customer_name || "Walk-in customer", gstin: "", pos: String(ownState), supply: "INTRA", rate: Number(l.gst_rate) || 0, taxable: r2((Number(l.line_total) || 0) * k), hsn: String(l.hsn || "").trim(), qty: Number(l.qty) || 0, desc: l.description || "" })).filter((r) => r.taxable);
    docRows.forEach((r) => (r.docValue = r2(inv.total)));
    rows.push(...docRows);
  }
  return { rows, warnings, skipped };
}

const sumBy = (arr, f) => r2(arr.reduce((s, x) => s + (Number(f(x)) || 0), 0));

// ---------- GSTR-1 sections ----------
export function gstr1(rows, { limit = B2CL_LIMIT } = {}) {
  const docs = new Map();
  for (const r of rows) {
    let d = docs.get(r.docKey);
    if (!d) { d = { docKey: r.docKey, src: r.src, number: r.number, date: r.date, party: r.party, gstin: r.gstin, pos: r.pos, supply: r.supply, value: r.docValue, rates: new Map() }; docs.set(r.docKey, d); }
    d.rates.set(r.rate, (d.rates.get(r.rate) || 0) + r.taxable);
  }
  const docList = [...docs.values()].map((d) => {
    const rates = [...d.rates.entries()].sort((a, b) => a[0] - b[0]).map(([rate, taxable]) => ({ rate, taxable: r2(taxable), ...taxOf(taxable, rate, d.supply) }));
    return { ...d, rates, taxable: sumBy(rates, (x) => x.taxable), igst: sumBy(rates, (x) => x.igst), cgst: sumBy(rates, (x) => x.cgst), sgst: sumBy(rates, (x) => x.sgst) };
  });
  const b2b = docList.filter((d) => d.gstin).sort((a, b) => (a.date + a.number).localeCompare(b.date + b.number));
  const b2cl = docList.filter((d) => !d.gstin && d.supply === "INTER" && d.value > limit).sort((a, b) => (a.date + a.number).localeCompare(b.date + b.number));
  const small = docList.filter((d) => !d.gstin && !(d.supply === "INTER" && d.value > limit));
  const g = new Map();
  for (const d of small) for (const x of d.rates) {
    const key = `${d.supply}|${d.pos}|${x.rate}`;
    const e = g.get(key) || { supply: d.supply, pos: d.pos, rate: x.rate, taxable: 0, igst: 0, cgst: 0, sgst: 0, docs: 0 };
    e.taxable += x.taxable; e.igst += x.igst; e.cgst += x.cgst; e.sgst += x.sgst; e.docs += 1; g.set(key, e);
  }
  const b2cs = [...g.values()].map((e) => ({ ...e, taxable: r2(e.taxable), igst: r2(e.igst), cgst: r2(e.cgst), sgst: r2(e.sgst) })).sort((a, b) => a.supply.localeCompare(b.supply) || a.rate - b.rate);
  // HSN summary (Table 12)
  const h = new Map();
  for (const r of rows) {
    const key = `${r.hsn}|${r.rate}`;
    const e = h.get(key) || { hsn: r.hsn, rate: r.rate, qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
    const t = taxOf(r.taxable, r.rate, r.supply);
    e.qty += r.qty; e.taxable += r.taxable; e.igst += t.igst; e.cgst += t.cgst; e.sgst += t.sgst; h.set(key, e);
  }
  const hsn = [...h.values()].map((e) => ({ ...e, qty: r2(e.qty), taxable: r2(e.taxable), igst: r2(e.igst), cgst: r2(e.cgst), sgst: r2(e.sgst), total: r2(e.taxable + e.igst + e.cgst + e.sgst), uqc: "PCS-PIECES" })).sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
  // documents issued (Table 13) per series
  const series = new Map();
  for (const d of docList) {
    const e = series.get(d.src) || { label: d.src === "retail" ? "Retail invoices" : "Tax invoices", nos: [], total: 0 };
    e.nos.push(d.number); e.total += 1; series.set(d.src, e);
  }
  const docsIssued = [...series.values()].map((e) => { const s = [...e.nos].sort(); return { label: e.label, from: s[0], to: s[s.length - 1], total: e.total }; });
  const nilTaxable = sumBy(rows.filter((r) => r.rate === 0), (r) => r.taxable);
  const all = docList;
  const totals = { docs: all.length, taxable: sumBy(all, (d) => d.taxable), igst: sumBy(all, (d) => d.igst), cgst: sumBy(all, (d) => d.cgst), sgst: sumBy(all, (d) => d.sgst), value: sumBy(all, (d) => d.value), nilTaxable };
  const hsnIssues = [];
  const missing = hsn.filter((x) => !x.hsn);
  if (missing.length) hsnIssues.push(`${missing.length} HSN line(s) have no HSN code — add HSN on the invoice lines / products.`);
  const short = hsn.filter((x) => x.hsn && !/^\d{4,8}$/.test(x.hsn));
  if (short.length) hsnIssues.push(`HSN code(s) ${short.map((x) => x.hsn).join(", ")} are not 4–8 digit numbers.`);
  return { b2b, b2cl, b2cs, hsn, docsIssued, totals, hsnIssues };
}

// ---------- ITC + set-off ----------
export const blankT = () => ({ i: 0, c: 0, s: 0 });
export function setOff(liab, cred) {
  const L = { ...liab }, C = { ...cred };
  const use = (from, to) => { const u = Math.min(C[from], L[to]); if (u > 0) { C[from] = r2(C[from] - u); L[to] = r2(L[to] - u); } };
  use("i", "i"); use("i", "c"); use("i", "s");
  use("c", "c"); use("c", "i");
  use("s", "s"); use("s", "i");
  return { cash: { i: r2(L.i), c: r2(L.c), s: r2(L.s) }, credit: { i: r2(C.i), c: r2(C.c), s: r2(C.s) } };
}
export function outwardTax(rows) {
  let i = 0, c = 0, s = 0, taxable = 0, nil = 0; const interB2C = new Map();
  for (const r of rows) {
    const t = taxOf(r.taxable, r.rate, r.supply);
    if (r.rate === 0) { nil += r.taxable; continue; }
    taxable += r.taxable; i += t.igst; c += t.cgst; s += t.sgst;
    if (r.supply === "INTER" && !r.gstin) { const e = interB2C.get(r.pos) || { pos: r.pos, taxable: 0, igst: 0 }; e.taxable += r.taxable; e.igst += t.igst; interB2C.set(r.pos, e); }
  }
  return { taxable: r2(taxable), nil: r2(nil), igst: r2(i), cgst: r2(c), sgst: r2(s), interB2C: [...interB2C.values()].map((e) => ({ ...e, taxable: r2(e.taxable), igst: r2(e.igst) })) };
}
export function itcOf(bills) {
  const ok = bills.filter((b) => b.itc_eligible !== false);
  const no = bills.filter((b) => b.itc_eligible === false);
  const t = (arr) => ({ taxable: sumBy(arr, (b) => b.taxable), igst: sumBy(arr, (b) => b.igst), cgst: sumBy(arr, (b) => b.cgst), sgst: sumBy(arr, (b) => b.sgst), cess: sumBy(arr, (b) => b.cess), n: arr.length });
  return { eligible: t(ok), blocked: t(no) };
}
// Month-by-month (or quarter-by-quarter) ledger: outward tax, ITC, credit carried forward, cash payable.
export function ledger({ freq, fromKey, toKey, sales, bills, opening = blankT() }) {
  let credit = { ...opening }; const out = [];
  for (const key of keysBetween(freq, fromKey, toKey)) {
    const w = windowOf(freq, key);
    const rows = sales.filter((r) => r.date >= w.from && r.date <= w.to);
    const bs = bills.filter((b) => b.bill_date >= w.from && b.bill_date <= w.to);
    const o = outwardTax(rows); const itc = itcOf(bs).eligible;
    const creditIn = { ...credit };
    const avail = { i: r2(credit.i + itc.igst), c: r2(credit.c + itc.cgst), s: r2(credit.s + itc.sgst) };
    const r = setOff({ i: o.igst, c: o.cgst, s: o.sgst }, avail);
    credit = r.credit;
    out.push({ key, label: w.label, from: w.from, to: w.to, out: o, itc, creditIn, cash: r.cash, creditOut: r.credit, payable: r2(r.cash.i + r.cash.c + r.cash.s) });
  }
  return out;
}

// ---------- composition (CMP-08) ----------
export function cmp08(rows, ratePct = 1) {
  const turnover = sumBy(rows, (r) => r.taxable);
  const half = r2((turnover * ratePct) / 200);
  return { turnover, rate: ratePct, cgst: half, sgst: half, total: r2(half * 2) };
}

// ---------- GSTR-2B import + reconciliation ----------
const isoFromDmy = (s) => { const m = String(s || "").match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : /^\d{4}-\d{2}-\d{2}/.test(String(s || "")) ? String(s).slice(0, 10) : null; };
export function parse2BJson(text) {
  let j; try { j = JSON.parse(text); } catch { return { ok: false, error: "That file is not valid JSON." }; }
  const d = j?.data || j; const dd = d?.docdata || d;
  const b2b = dd?.b2b;
  if (!Array.isArray(b2b)) return { ok: false, error: "No “b2b” section found. Download the GSTR-2B JSON from the GST portal (Returns → GSTR-2B → Download) and upload that file." };
  const rows = []; let skipped = 0;
  for (const s of b2b) for (const v of s.inv || []) {
    let t = { txval: Number(v.txval), igst: Number(v.igst), cgst: Number(v.cgst), sgst: Number(v.sgst), cess: Number(v.cess) };
    if (Number.isNaN(t.txval)) {
      t = { txval: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
      for (const it of v.itms || v.items || []) { const x = it.itm_det || it.itmdet || it; t.txval += Number(x.txval) || 0; t.igst += Number(x.iamt ?? x.igst) || 0; t.cgst += Number(x.camt ?? x.cgst) || 0; t.sgst += Number(x.samt ?? x.sgst) || 0; t.cess += Number(x.csamt ?? x.cess) || 0; }
    }
    const date = isoFromDmy(v.dt);
    if (!v.inum || !date) { skipped++; continue; }
    rows.push({ supplier_gstin: cleanGstin(s.ctin), supplier_name: s.trdnm || "", invoice_no: String(v.inum), invoice_date: date, taxable: r2(t.txval), igst: r2(t.igst || 0), cgst: r2(t.cgst || 0), sgst: r2(t.sgst || 0), cess: r2(t.cess || 0), itc_available: v.itcavl === "N" ? "No" : "Yes" });
  }
  const cdn = (dd?.cdnr || []).reduce((n, s) => n + (s.nt || []).length, 0);
  return { ok: true, rows, skipped, creditNotes: cdn };
}
const splitCsv = (line) => { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
export function parse2BCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { ok: false, error: "The file has no rows." };
  const head = splitCsv(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const idx = (...names) => head.findIndex((h) => names.some((n) => h.includes(n)));
  const c = { g: idx("gstin"), n: idx("invoiceno", "invoicenumber", "invno"), d: idx("date"), t: idx("taxable"), i: idx("igst", "integrated"), c: idx("cgst", "central"), s: idx("sgst", "state"), name: idx("tradename", "suppliername", "name") };
  if (c.g < 0 || c.n < 0 || c.d < 0 || c.t < 0) return { ok: false, error: "The first row must name the columns: Supplier GSTIN, Invoice number, Invoice date, Taxable value, IGST, CGST, SGST." };
  const num = (x) => Number(String(x || "0").replace(/[,₹\s]/g, "")) || 0;
  const rows = []; let skipped = 0;
  for (const l of lines.slice(1)) {
    const a = splitCsv(l); const date = isoFromDmy(a[c.d]);
    if (!a[c.n] || !date) { skipped++; continue; }
    rows.push({ supplier_gstin: cleanGstin(a[c.g]), supplier_name: c.name >= 0 ? a[c.name] : "", invoice_no: a[c.n], invoice_date: date, taxable: r2(num(a[c.t])), igst: r2(c.i >= 0 ? num(a[c.i]) : 0), cgst: r2(c.c >= 0 ? num(a[c.c]) : 0), sgst: r2(c.s >= 0 ? num(a[c.s]) : 0), cess: 0, itc_available: "Yes" });
  }
  return { ok: true, rows, skipped, creditNotes: 0 };
}

export function reconcile(bills, e2b, { tol = 1, from, to } = {}) {
  const taxB = (b) => r2((b.igst || 0) + (b.cgst || 0) + (b.sgst || 0));
  const tax2 = (e) => r2((e.igst || 0) + (e.cgst || 0) + (e.sgst || 0));
  const key = (g, n) => `${cleanGstin(g)}|${normInv(n)}`;
  const byKey = new Map(); bills.forEach((b) => byKey.set(key(b.supplier_gstin, b.invoice_no), b));
  const used = new Set(); const out = [];
  const unmatched2b = [];
  for (const e of e2b) {
    const b = byKey.get(key(e.supplier_gstin, e.invoice_no));
    if (b && !used.has(b.id)) {
      used.add(b.id);
      const diff = r2(tax2(e) - taxB(b));
      const tdiff = r2((e.taxable || 0) - (b.taxable || 0));
      out.push({ status: Math.abs(diff) <= tol && Math.abs(tdiff) <= tol ? "Matched" : "Mismatch", e, b, diff });
    } else unmatched2b.push(e);
  }
  const inPeriod = (b) => (!from || b.bill_date >= from) && (!to || b.bill_date <= to);
  const freeBills = bills.filter((b) => !used.has(b.id) && inPeriod(b) && b.itc_eligible !== false);
  for (const e of unmatched2b) {
    const p = freeBills.find((b) => !used.has(b.id) && cleanGstin(b.supplier_gstin) === cleanGstin(e.supplier_gstin) && Math.abs(taxB(b) - tax2(e)) <= tol && Math.abs((b.taxable || 0) - (e.taxable || 0)) <= tol);
    if (p) { used.add(p.id); out.push({ status: "Possible match", e, b: p, diff: r2(tax2(e) - taxB(p)) }); }
    else out.push({ status: "Not in books", e, b: null, diff: tax2(e) });
  }
  for (const b of freeBills) if (!used.has(b.id)) out.push({ status: "Not in 2B", e: null, b, diff: r2(-taxB(b)) });
  const sum = (st, f) => r2(out.filter((x) => x.status === st).reduce((s, x) => s + f(x), 0));
  return {
    rows: out,
    summary: {
      matched: out.filter((x) => x.status === "Matched").length,
      mismatch: out.filter((x) => x.status === "Mismatch").length,
      possible: out.filter((x) => x.status === "Possible match").length,
      notInBooks: out.filter((x) => x.status === "Not in books").length,
      notIn2b: out.filter((x) => x.status === "Not in 2B").length,
      itcAtRisk: sum("Not in 2B", (x) => taxB(x.b)),
      itcUnclaimed: sum("Not in books", (x) => tax2(x.e)),
    },
  };
}
