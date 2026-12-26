import { exportPDF, exportPPTX, exportXLSX } from "./exporters";

// Every purchase request with all its details, as PDF / PowerPoint / Excel.
// PDF and PowerPoint get a compact set of columns that fits a page; Excel gets everything.
const dmy = (v) => { if (!v) return ""; const d = String(v).length > 10 ? new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : String(v); const [y, m, dd] = d.split("-"); return `${dd} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]} ${y}`; };
export const prStatusText = (r) => (r.status === "Approved" ? (r.received_at ? "Received" : "Awaiting delivery") : r.status);
const n = (x) => Number(x) || 0;

export function buildPurchaseOrdersReport(rows, ctx, full) {
  const { prNo, orderLabel, investorLabel } = ctx;
  const sorted = [...rows].sort((a, b) => (a.request_no || 0) - (b.request_no || 0));
  const total = sorted.reduce((s, r) => s + n(r.amount), 0);
  const by = (st) => sorted.filter((r) => prStatusText(r) === st);
  const compact = {
    columns: [{ label: "No." }, { label: "Date" }, { label: "Item" }, { label: "Category" }, { label: "Qty" }, { label: "GST" }, { label: "Amount", type: "money" }, { label: "Vendor" }, { label: "Order" }, { label: "Status" }],
    rows: sorted.map((r) => [prNo(r), dmy(r.created_at), `${r.item}${r.size ? ` (${r.size})` : ""}`, r.category, r.quantity ? `${r.quantity}${r.unit ? ` ${r.unit}` : ""}` : "", r.gst_percent == null ? "" : `${Number(r.gst_percent)}%`, n(r.amount), r.vendor || "", r.order_id ? orderLabel(r.order_id) : "", prStatusText(r)]),
  };
  const fullT = {
    columns: [{ label: "No." }, { label: "Requested on" }, { label: "Item" }, { label: "Size" }, { label: "Category" }, { label: "Quantity", type: "num" }, { label: "Unit" }, { label: "Amount before GST", type: "money" }, { label: "GST %", type: "num" }, { label: "GST amount", type: "money" }, { label: "Total amount", type: "money" }, { label: "Vendor" }, { label: "Vendor GSTIN" }, { label: "Order" }, { label: "Funded by" }, { label: "Requested by" }, { label: "Status" },
      { label: "GM approved by" }, { label: "Finance approved by" }, { label: "Admin approved by" }, { label: "Paid amount", type: "money" }, { label: "Payment mode" }, { label: "Paid on" }, { label: "Vendor invoice no." }, { label: "Invoice amount", type: "money" }, { label: "Transporter" }, { label: "Tracking no." }, { label: "Dispatched" }, { label: "Received on" }, { label: "Received by" }, { label: "Notes" }, { label: "Rejected by" }, { label: "Reject reason" }],
    rows: sorted.map((r) => [prNo(r), dmy(r.created_at), r.item, r.size || "", r.category, r.quantity ?? "", r.unit || "", r.gst_percent == null ? n(r.amount) : n(r.base_amount ?? n(r.amount) - n(r.gst_amount)), r.gst_percent == null ? "" : Number(r.gst_percent), r.gst_percent == null ? "" : n(r.gst_amount), n(r.amount), r.vendor || "", r.vendor_gstin || "", r.order_id ? orderLabel(r.order_id) : "", r.investor_id ? investorLabel(r.investor_id) : "", r.requested_by_name || "", prStatusText(r),
      r.gm_approved_by || "", r.finance_approved_by || "", r.admin_approved_by || "", r.paid_at ? n(r.paid_amount) : "", r.payment_mode || "", dmy(r.paid_at), r.invoice_number || "", r.invoice_amount != null ? n(r.invoice_amount) : "", r.transporter || "", r.tracking_number || "", dmy(r.dispatch_date), dmy(r.received_at), r.received_by || "", r.notes || "", r.rejected_by || "", r.reject_reason || ""]),
  };
  return {
    title: "Purchase orders",
    subtitle: `All purchase requests - ${sorted.length} in total - T&P Textiles`,
    filename: "purchase-orders",
    sections: [
      { heading: "Summary", kpis: [{ label: "Requests", value: String(sorted.length) }, { label: "Total value", value: `₹${total.toLocaleString("en-IN")}` }, { label: "GST included", value: `₹${sorted.reduce((s, r) => s + n(r.gst_amount), 0).toLocaleString("en-IN")}` }, { label: "Pending", value: String(by("Pending").length) }, { label: "Awaiting delivery", value: String(by("Awaiting delivery").length) }, { label: "Received", value: String(by("Received").length) }, { label: "Rejected", value: String(by("Rejected").length) }] },
      { heading: "Purchase orders", table: full ? fullT : compact },
    ],
  };
}

export const exportPurchaseOrders = async (kind, rows, ctx) => {
  const rep = buildPurchaseOrdersReport(rows, ctx, kind === "xlsx");
  if (kind === "pdf") return exportPDF(rep);
  if (kind === "pptx") return exportPPTX(rep);
  return exportXLSX(rep);
};
