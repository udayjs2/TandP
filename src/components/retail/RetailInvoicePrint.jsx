import { X, Printer } from "lucide-react";
import PrintSheet, { PrintFrame, PrintHeader } from "../PrintSheet";
import { Btn } from "../ui";
import { UpiQr, rs, dmy } from "./common";

// A4 retail invoice with the UPI QR — the customer scans it and pays the invoice amount.
export default function RetailInvoicePrint({ invoice, lines, settings, onClose }) {
  const hasGst = lines.some((l) => Number(l.gst_rate) > 0);
  const paid = invoice.status === "Paid";
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 flex justify-end gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <Btn variant="ghost" onClick={onClose}><X size={14} /> Close preview</Btn>
        <Btn onClick={() => window.print()}><Printer size={14} /> Print</Btn>
      </div>
      <div id="print-retail-invoice" className="print-page max-w-2xl mx-auto">
        <PrintFrame header={<PrintHeader name={settings.shop_name} address={settings.address} phone={settings.phone} gstin={settings.gst_number} />}>
          <h2 className="text-center text-lg font-bold uppercase tracking-wide mb-3">{hasGst ? "Tax Invoice" : "Invoice"} — Retail</h2>
          <table className="w-full text-sm border border-stone-800 border-collapse mb-3"><tbody>
            <tr><td className="border border-stone-800 px-2 py-1 w-1/2"><b>Invoice No:</b> {invoice.number}</td><td className="border border-stone-800 px-2 py-1"><b>Date:</b> {dmy(invoice.invoice_date)}</td></tr>
            <tr><td className="border border-stone-800 px-2 py-1"><b>Customer:</b> {invoice.customer_name || "Walk-in customer"}</td><td className="border border-stone-800 px-2 py-1"><b>Mobile:</b> {invoice.customer_phone || "—"}</td></tr>
          </tbody></table>
          <table className="w-full text-sm border border-stone-800 border-collapse mb-3">
            <thead><tr className="bg-stone-100"><th className="border border-stone-800 px-2 py-1 text-left w-8">#</th><th className="border border-stone-800 px-2 py-1 text-left">Item</th><th className="border border-stone-800 px-2 py-1 text-right w-14">Qty</th><th className="border border-stone-800 px-2 py-1 text-right w-24">Rate</th>{hasGst && <th className="border border-stone-800 px-2 py-1 text-right w-14">GST %</th>}<th className="border border-stone-800 px-2 py-1 text-right w-28">Amount</th></tr></thead>
            <tbody>{lines.map((l, i) => (
              <tr key={l.id || i}><td className="border border-stone-800 px-2 py-1">{i + 1}</td><td className="border border-stone-800 px-2 py-1">{l.description}</td><td className="border border-stone-800 px-2 py-1 text-right">{Number(l.qty)}</td><td className="border border-stone-800 px-2 py-1 text-right">{rs(l.unit_price)}</td>{hasGst && <td className="border border-stone-800 px-2 py-1 text-right">{Number(l.gst_rate) || 0}</td>}<td className="border border-stone-800 px-2 py-1 text-right">{rs(l.line_total)}</td></tr>))}</tbody>
            <tfoot>
              <tr><td colSpan={hasGst ? 5 : 4} className="border border-stone-800 px-2 py-1 text-right">Sub-total</td><td className="border border-stone-800 px-2 py-1 text-right">{rs(invoice.subtotal)}</td></tr>
              {Number(invoice.discount_amount) > 0 && <tr><td colSpan={hasGst ? 5 : 4} className="border border-stone-800 px-2 py-1 text-right">Discount @ {Number(invoice.discount_percent)}%</td><td className="border border-stone-800 px-2 py-1 text-right">−{rs(invoice.discount_amount)}</td></tr>}
              {hasGst && <tr><td colSpan={5} className="border border-stone-800 px-2 py-1 text-right">GST</td><td className="border border-stone-800 px-2 py-1 text-right">{rs(invoice.gst_amount)}</td></tr>}
              <tr className="font-bold bg-stone-100"><td colSpan={hasGst ? 5 : 4} className="border border-stone-800 px-2 py-1.5 text-right">TOTAL</td><td className="border border-stone-800 px-2 py-1.5 text-right">{rs(invoice.total)}</td></tr>
            </tfoot>
          </table>
          <div className="avoid-break flex items-center gap-5 border border-stone-800 rounded p-3">
            {paid ? (
              <div className="flex-1 text-center"><div className="inline-block border-4 border-emerald-700 text-emerald-700 font-extrabold text-2xl px-6 py-2 rotate-[-6deg] rounded">PAID</div>
                <div className="text-sm mt-3">Received {rs(invoice.paid_amount ?? invoice.total)} by {invoice.payment_mode || "UPI"} on {dmy(invoice.paid_at)}{invoice.payment_ref ? ` · Ref ${invoice.payment_ref}` : ""}</div></div>
            ) : (<>
              <UpiQr settings={settings} inv={invoice} size={150} />
              <div className="text-sm"><div className="font-bold text-base">Scan &amp; pay {rs(invoice.total)}</div>
                <div className="mt-1">Open any UPI app (Paytm, PhonePe, Google Pay…) and scan this QR. The amount is filled in.</div>
                <div className="mt-2 text-xs text-stone-600">Pay to: <b>{settings.payee_name}</b><br />UPI ID: <b className="font-mono">{settings.upi_id}</b></div></div>
            </>)}
          </div>
          {settings.footer_note && <p className="text-center text-xs text-stone-600 mt-3">{settings.footer_note}</p>}
          <div className="text-[10px] text-stone-400 text-center mt-1">Computer-generated invoice · {invoice.number}</div>
        </PrintFrame>
      </div>
    </PrintSheet>
  );
}
