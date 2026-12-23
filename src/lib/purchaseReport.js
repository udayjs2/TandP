// Purchases report: what was bought, which order it was used for, and the revenue that order earned,
// shared across that order's purchased items in proportion to what each item cost.
//
//   purchases: approved purchase_requests rows        invoices: non-proforma invoices (linked_order_id, amount)
//   orders:    { id, order_number, customer_name }    range:    { from, to } as YYYY-MM-DD (IST dates)
const istDay = (ts) => (ts ? new Date(new Date(ts).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : "");
export const purchaseDate = (p) => istDay(p.admin_approved_at || p.created_at); // the day the purchase was approved
const n = (x) => Number(x) || 0;
export const NO_ORDER = "Not tied to an order";

export function buildPurchaseReport({ purchases, invoices, orders, range }) {
  const ordById = Object.fromEntries((orders || []).map((o) => [o.id, o]));
  const revByOrder = {};
  (invoices || []).forEach((i) => { if (i.linked_order_id) revByOrder[i.linked_order_id] = (revByOrder[i.linked_order_id] || 0) + n(i.amount); });
  const spendByOrder = {}; // every approved purchase of an order (any date), so the shares add up to 100%
  (purchases || []).forEach((p) => { if (p.order_id) spendByOrder[p.order_id] = (spendByOrder[p.order_id] || 0) + n(p.amount); });

  const items = (purchases || []).filter((p) => { const d = purchaseDate(p); return d >= range.from && d <= range.to; }).map((p) => {
    const o = ordById[p.order_id];
    const total = spendByOrder[p.order_id] || 0;
    const share = p.order_id && total ? n(p.amount) / total : 0;
    const orderRevenue = p.order_id ? revByOrder[p.order_id] || 0 : 0;
    return { id: p.id, date: purchaseDate(p), item: p.item, size: p.size || "", category: p.category, qty: n(p.quantity), unit: p.unit || "", amount: n(p.amount), vendor: p.vendor || "",
      orderId: p.order_id || null, order: o ? `${o.order_number} - ${o.customer_name}` : NO_ORDER, share, revenue: orderRevenue * share, orderRevenue };
  }).sort((a, b) => (a.date < b.date ? 1 : -1));

  const total = items.reduce((s, i) => s + i.amount, 0);
  const revenue = items.reduce((s, i) => s + i.revenue, 0);
  const orderIds = [...new Set(items.map((i) => i.orderId).filter(Boolean))];

  const monthKeys = [];
  for (let y = +range.from.slice(0, 4), m = +range.from.slice(5, 7); `${y}-${String(m).padStart(2, "0")}` <= range.to.slice(0, 7); m++) { if (m > 12) { m = 1; y++; } monthKeys.push(`${y}-${String(m).padStart(2, "0")}`); if (monthKeys.length > 60) break; }
  const months = monthKeys.map((mk) => { const r = items.filter((i) => i.date.startsWith(mk)); return { month: mk, count: r.length, spent: r.reduce((s, i) => s + i.amount, 0), revenue: r.reduce((s, i) => s + i.revenue, 0) }; });

  const byCat = {};
  items.forEach((i) => { byCat[i.category] = (byCat[i.category] || 0) + i.amount; });
  const categories = Object.entries(byCat).map(([category, spent]) => ({ category, spent })).sort((a, b) => b.spent - a.spent);

  const ord = {};
  items.forEach((i) => { if (!i.orderId) return; const o = (ord[i.orderId] = ord[i.orderId] || { order: i.order, spent: 0, revenue: 0, items: 0, orderRevenue: i.orderRevenue }); o.spent += i.amount; o.revenue += i.revenue; o.items += 1; });
  const orderRows = Object.values(ord).map((o) => ({ ...o, perRupee: o.spent ? o.revenue / o.spent : 0 })).sort((a, b) => b.spent - a.spent);
  const noOrderSpent = items.filter((i) => !i.orderId).reduce((s, i) => s + i.amount, 0);

  return { items, total, revenue, perRupee: total ? revenue / total : 0, orderCount: orderIds.length, months, categories, orderRows, noOrderSpent };
}
