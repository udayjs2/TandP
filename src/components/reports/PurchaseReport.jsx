import ReportView from "../ReportView";
import { fmtMoney } from "../../lib/helpers";
import { buildPurchaseReport, NO_ORDER } from "../../lib/purchaseReport";
import { supabase, fetchAll, useRange, useData, ReportShell, monthLabel, round1 } from "./common";

const dmy = (d) => { const [y, m, dd] = d.split("-"); return `${dd} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]} ${y}`; };

// Purchases: what was bought, which order it was used for, and the revenue it helped earn.
export default function PurchaseReport() {
  const { range, controls } = useRange("this_month");
  const state = useData(async () => {
    const [purchases, invoices, orders] = await Promise.all([
      fetchAll(() => supabase.from("purchase_requests").select("id, item, size, category, quantity, unit, amount, vendor, order_id, created_at, admin_approved_at").eq("status", "Approved").order("created_at")),
      fetchAll(() => supabase.from("invoices").select("linked_order_id, amount").neq("invoice_type", "proforma").not("linked_order_id", "is", null).order("id")),
      fetchAll(() => supabase.from("orders").select("id, order_number, customer_name").order("order_date")),
    ]);
    return { purchases, invoices, orders };
  }, JSON.stringify(range));
  return (
    <ReportShell state={state} controls={controls}>
      {(d) => {
        const r = buildPurchaseReport({ ...d, range });
        const noRev = r.items.filter((i) => i.orderId && !i.orderRevenue).length;
        return (
          <ReportView
            title="Purchases report"
            subtitle={`${dmy(range.from)} to ${dmy(range.to)} - T&P Textiles`}
            filename="purchases-report"
            controls={controls}
            kpis={[
              { label: "Purchased", value: fmtMoney(r.total), sub: `${r.items.length} approved item${r.items.length === 1 ? "" : "s"}` },
              { label: "Orders served", value: String(r.orderCount), sub: r.noOrderSpent ? `${fmtMoney(r.noOrderSpent)} not tied to an order` : undefined },
              { label: "Revenue from these items", value: fmtMoney(r.revenue), tone: "good", sub: "shared from each order's invoices" },
              { label: "Revenue per ₹1 spent", value: r.total ? `₹${round1(r.perRupee)}` : "—", tone: r.perRupee >= 1 ? "good" : r.total ? "bad" : undefined },
            ]}
            bullets={[
              "Only approved purchases are counted. The day of purchase is the day the last approval was given.",
              "Revenue from an item = the invoiced revenue of its order (proforma excluded) × the item's share of all approved purchases for that order.",
              ...(noRev ? [`${noRev} item${noRev === 1 ? " is" : "s are"} for orders with no invoice yet, so no revenue is counted for ${noRev === 1 ? "it" : "them"} so far.`] : []),
            ]}
            charts={[
              { type: "bar", title: "Purchased vs revenue from those items, by month (₹)", labels: r.months.map((m) => monthLabel(m.month)), series: [{ name: "Purchased", values: r.months.map((m) => Math.round(m.spent)), color: "#2f3f87" }, { name: "Revenue from items", values: r.months.map((m) => Math.round(m.revenue)), color: "#059669" }] },
              { type: "hbar", title: "Revenue earned per ₹1 spent, by order (top 8)", labels: r.orderRows.filter((o) => o.revenue).sort((a, b) => b.perRupee - a.perRupee).slice(0, 8).map((o) => o.order), series: [{ name: "₹ per ₹1", values: r.orderRows.filter((o) => o.revenue).sort((a, b) => b.perRupee - a.perRupee).slice(0, 8).map((o) => round1(o.perRupee)) }], format: (v) => `₹${v}` },
              { type: "pie", title: "Spend by category", labels: r.categories.map((c) => c.category), series: [{ name: "Spent", values: r.categories.map((c) => Math.round(c.spent)) }] },
            ]}
            tables={[
              { heading: "Items purchased and the order they were used for", columns: [{ label: "Date" }, { label: "Item" }, { label: "Category" }, { label: "Qty" }, { label: "Bought for", type: "money" }, { label: "Order" }, { label: "Share of order", type: "pct" }, { label: "Revenue from item", type: "money" }],
                rows: r.items.map((i) => [dmy(i.date), `${i.item}${i.size ? ` (${i.size})` : ""}`, i.category, i.qty ? `${i.qty}${i.unit ? ` ${i.unit}` : ""}` : "", i.amount, i.order, i.orderId ? i.share * 100 : "", i.orderId ? i.revenue : ""]) },
              { heading: "By order", columns: [{ label: "Order" }, { label: "Items", type: "int" }, { label: "Purchased", type: "money" }, { label: "Revenue from items", type: "money" }, { label: "₹ per ₹1 spent", type: "num" }],
                rows: r.orderRows.map((o) => [o.order, o.items, o.spent, o.revenue, o.perRupee]) },
              { heading: "Month by month", columns: [{ label: "Month" }, { label: "Items", type: "int" }, { label: "Purchased", type: "money" }, { label: "Revenue from items", type: "money" }, { label: "₹ per ₹1 spent", type: "num" }],
                rows: r.months.map((m) => [monthLabel(m.month), m.count, m.spent, m.revenue, m.spent ? m.revenue / m.spent : 0]) },
            ]}
            footnote={`Purchases with no order appear as "${NO_ORDER}" and carry no revenue. Revenue is an allocation, not a measured sale of the item.`}
          />
        );
      }}
    </ReportShell>
  );
}
