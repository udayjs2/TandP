import { qrSvg } from "../../lib/qr";

export const NAVY = "#2e3f8a";
export const rs = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dmy = (d) => (d ? new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString("en-GB") : "");

// UPI payment link with the invoice amount filled in — scanning it in any UPI app opens the pay screen with this amount.
export const upiLink = (settings, inv) =>
  `upi://pay?pa=${settings.upi_id}&pn=${encodeURIComponent(settings.payee_name || "")}&am=${(Number(inv.total) || 0).toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.number || "")}`;

export function UpiQr({ settings, inv, size = 170 }) {
  return <div data-upi-qr dangerouslySetInnerHTML={{ __html: qrSvg(upiLink(settings, inv), { size, margin: 2 }) }} />;
}

export const STATUS_LABEL = { Unpaid: "Waiting for payment", Paid: "Paid", Cancelled: "Cancelled" };
export const STATUS_CLS = { Unpaid: "bg-amber-100 text-amber-800", Paid: "bg-emerald-100 text-emerald-800", Cancelled: "bg-stone-200 text-stone-600" };
