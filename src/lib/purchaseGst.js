// GST on a purchase request. Different goods carry different rates, so the rate is chosen per request.
// "amount" in the database is always the TOTAL payable (GST included); base_amount / gst_percent / gst_amount explain it.
export const GST_CHOICES = [["", "No GST"], ["0", "0% (nil rated)"], ["5", "5%"], ["12", "12%"], ["18", "18%"], ["28", "28%"], ["other", "Other rate…"]];
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// pct: number or null (no GST). mode: "add" = the amount typed is before GST, "incl" = the amount typed already includes GST.
export function calcGst(entered, pct, mode = "add") {
  const a = Number(entered) || 0;
  if (pct === null || pct === undefined || pct === "" || Number.isNaN(Number(pct))) return { base: r2(a), gst: 0, total: r2(a), pct: null };
  const p = Number(pct);
  if (mode === "incl") { const base = a / (1 + p / 100); return { base: r2(base), gst: r2(a - base), total: r2(a), pct: p }; }
  const gst = (a * p) / 100;
  return { base: r2(a), gst: r2(gst), total: r2(a + gst), pct: p };
}
export const gstLabel = (r) => (r?.gst_percent === null || r?.gst_percent === undefined ? "" : `${Number(r.gst_percent)}%`);
