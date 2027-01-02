// Excel workbooks laid out like the GST portal tables, so figures can be checked or keyed in.
import { GST_STATES } from "./gst";
const num = '#,##0.00';
const stateLabel = (c) => (c ? `${c}-${GST_STATES[c] || ""}` : "");
async function book() {
  const mod = await import("exceljs/dist/exceljs.min.js");
  const ExcelJS = mod.default || mod;
  const wb = new ExcelJS.Workbook(); wb.creator = "T&P Textiles ERP";
  return wb;
}
function sheet(wb, name, title, head, rows) {
  const ws = wb.addWorksheet(name);
  ws.columns = head.map((_, i) => ({ width: i === 0 ? 22 : 16 }));
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const h = ws.addRow(head); h.font = { bold: true, color: { argb: "FFFFFFFF" } };
  h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F3F87" } }; c.alignment = { wrapText: true, vertical: "middle" }; });
  rows.forEach((r) => ws.addRow(r));
  ws.eachRow((row, n) => { if (n > 3) row.eachCell((c) => { if (typeof c.value === "number") c.numFmt = num; }); });
  ws.views = [{ state: "frozen", ySplit: 3 }];
  return ws;
}
async function save(wb, name) {
  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const dmy = (d) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : "");

export async function exportGstr1({ g1, period, gstin }) {
  const wb = await book();
  const t = `GSTR-1 preparation — ${period} — GSTIN ${gstin || "(not set)"}`;
  const S = wb.addWorksheet("Summary");
  S.addRow([t]).font = { bold: true, size: 14 }; S.addRow([]);
  [["Invoices", g1.totals.docs], ["Taxable value", g1.totals.taxable], ["IGST", g1.totals.igst], ["CGST", g1.totals.cgst], ["SGST", g1.totals.sgst], ["Invoice value", g1.totals.value]].forEach((r) => S.addRow(r));
  S.columns = [{ width: 24 }, { width: 18 }];
  const docRows = (list) => list.flatMap((d) => d.rates.map((x) => [d.gstin, d.party, d.number, dmy(d.date), d.value, stateLabel(d.pos), "N", "Regular", x.rate, x.taxable, x.igst, x.cgst, x.sgst, 0]));
  const head = ["GSTIN/UIN of recipient", "Receiver name", "Invoice number", "Invoice date", "Invoice value", "Place of supply", "Reverse charge", "Invoice type", "Rate %", "Taxable value", "IGST", "CGST", "SGST", "Cess"];
  sheet(wb, "B2B (4A)", "B2B invoices — registered customers", head, docRows(g1.b2b));
  sheet(wb, "B2CL (5)", "B2C large — inter-state, unregistered, invoice value above ₹1 lakh", head.slice(1), g1.b2cl.flatMap((d) => d.rates.map((x) => [d.party, d.number, dmy(d.date), d.value, stateLabel(d.pos), "N", "Regular", x.rate, x.taxable, x.igst, x.cgst, x.sgst, 0])));
  sheet(wb, "B2CS (7)", "B2C small — state-wise, rate-wise", ["Supply", "Place of supply", "Rate %", "Taxable value", "IGST", "CGST", "SGST", "Invoices"], g1.b2cs.map((x) => [x.supply === "INTER" ? "Inter-State" : "Intra-State", stateLabel(x.pos), x.rate, x.taxable, x.igst, x.cgst, x.sgst, x.docs]));
  sheet(wb, "HSN (12)", "HSN-wise summary of outward supplies", ["HSN", "UQC", "Total quantity", "Rate %", "Taxable value", "IGST", "CGST", "SGST", "Total value"], g1.hsn.map((x) => [x.hsn || "(missing)", x.uqc, x.qty, x.rate, x.taxable, x.igst, x.cgst, x.sgst, x.total]));
  sheet(wb, "Docs issued (13)", "Documents issued", ["Nature of document", "From", "To", "Total number", "Cancelled"], g1.docsIssued.map((x) => [x.label, x.from, x.to, x.total, 0]));
  await save(wb, `GSTR-1-${period}.xlsx`);
}

export async function exportGstr3b({ row, period, gstin, ledgerRows }) {
  const wb = await book();
  const S = wb.addWorksheet("GSTR-3B");
  S.columns = [{ width: 52 }, { width: 16 }, { width: 14 }, { width: 14 }, { width: 14 }];
  S.addRow([`GSTR-3B preparation — ${period} — GSTIN ${gstin || "(not set)"}`]).font = { bold: true, size: 14 };
  S.addRow([]);
  const add = (r, bold) => { const x = S.addRow(r); if (bold) x.font = { bold: true }; x.eachCell((c) => { if (typeof c.value === "number") c.numFmt = num; }); };
  add(["3.1 Outward supplies", "Taxable value", "IGST", "CGST", "SGST"], true);
  add(["(a) Taxable supplies (other than zero-rated, nil-rated, exempt)", row.out.taxable, row.out.igst, row.out.cgst, row.out.sgst]);
  add(["(c) Other outward supplies (nil-rated, exempt)", row.out.nil, 0, 0, 0]);
  S.addRow([]);
  add(["3.2 Inter-state supplies to unregistered persons", "Place of supply", "Taxable value", "IGST"], true);
  row.out.interB2C.forEach((e) => add(["", stateLabel(e.pos), e.taxable, e.igst]));
  S.addRow([]);
  add(["4. Eligible ITC — (5) All other ITC", "", "IGST", "CGST", "SGST"], true);
  add(["ITC available from purchase bills", "", row.itc.igst, row.itc.cgst, row.itc.sgst]);
  add(["Credit brought forward from earlier periods", "", row.creditIn.i, row.creditIn.c, row.creditIn.s]);
  S.addRow([]);
  add(["6.1 Payment of tax", "", "IGST", "CGST", "SGST"], true);
  add(["Tax payable", "", row.out.igst, row.out.cgst, row.out.sgst]);
  add(["Paid through cash ledger", "", row.cash.i, row.cash.c, row.cash.s]);
  add(["ITC carried forward", "", row.creditOut.i, row.creditOut.c, row.creditOut.s]);
  add(["Total cash to pay", "", row.payable], true);
  if (ledgerRows?.length) sheet(wb, "ITC ledger", "Period-wise ITC ledger", ["Period", "Outward IGST", "Outward CGST", "Outward SGST", "ITC IGST", "ITC CGST", "ITC SGST", "Cash payable", "Credit c/f IGST", "Credit c/f CGST", "Credit c/f SGST"], ledgerRows.map((r) => [r.label, r.out.igst, r.out.cgst, r.out.sgst, r.itc.igst, r.itc.cgst, r.itc.sgst, r.payable, r.creditOut.i, r.creditOut.c, r.creditOut.s]));
  await save(wb, `GSTR-3B-${period}.xlsx`);
}

export async function exportRecon({ rows, period }) {
  const wb = await book();
  sheet(wb, "2B reconciliation", `GSTR-2B vs purchase books — ${period}`, ["Status", "Supplier GSTIN", "Supplier", "Invoice no (2B)", "Invoice no (books)", "Taxable (2B)", "Tax (2B)", "Taxable (books)", "Tax (books)", "Difference", "IMS action"],
    rows.map((x) => [x.status, x.e?.supplier_gstin || x.b?.supplier_gstin || "", x.e?.supplier_name || x.b?.supplier_name || "", x.e?.invoice_no || "", x.b?.invoice_no || "", x.e ? x.e.taxable : "", x.e ? x.e.igst + x.e.cgst + x.e.sgst : "", x.b ? x.b.taxable : "", x.b ? x.b.igst + x.b.cgst + x.b.sgst : "", x.diff, x.e?.ims_action || ""]));
  await save(wb, `GSTR-2B-reconciliation-${period}.xlsx`);
}
