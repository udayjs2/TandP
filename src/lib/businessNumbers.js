// "Business numbers": the six basic formulas (profit margin, break-even, cash flow, customer cost vs value,
// return on spend, hourly worth) plus the hourly output value of the stitching line against what is spent on wages.
// Pure functions - the report screen feeds them rows from Supabase.

const num = (v) => Number(v) || 0;
const sum = (rows, f) => rows.reduce((s, r) => s + num(f(r)), 0);
const lc = (s) => String(s || "").trim().toLowerCase();
const inR = (d, r) => !!d && d >= r.from && d <= r.to;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLbl = (mk) => `${MON[Number(mk.slice(5, 7)) - 1]} ${mk.slice(2, 4)}`;

export const FIXED_DEFAULT = ["Salary", "Rent", "Utilities", "Machinery", "Maintenance"];
export const SALES_DEFAULT = ["Commission"];

const addD = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const monthsIn = (from, to) => {
  const out = []; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7));
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
};
const lastOf = (mk) => { const t = new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0)); return t.toISOString().slice(0, 10); };

// Mon-Sat (the factory does not work on Sundays) minus holidays
export function workingDays(from, to, isHoliday = () => false) {
  let c = 0;
  for (let d = from; d <= to; d = addD(d, 1)) {
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) continue;
    if (isHoliday(d)) continue;
    c++;
  }
  return c;
}

// selling price of one piece, as best as we can tell: the agreed rate for that item, else the order's average, else the invoiced average
function pieceValueFn({ agreements, invoices, fallback }) {
  const latest = {};
  (agreements || []).forEach((a) => { if (!latest[a.order_id] || String(a.created_at || "") > String(latest[a.order_id].created_at || "")) latest[a.order_id] = a; });
  const byOrder = {};
  Object.values(latest).forEach((a) => {
    const rates = {};
    (Array.isArray(a.item_rates) ? a.item_rates : []).forEach((r) => { if (num(r.rate) > 0) rates[lc(r.description)] = num(r.rate); });
    const lines = Array.isArray(a.rate_lines) ? a.rate_lines : [];
    const q = sum(lines, (l) => l.qty), v = sum(lines, (l) => num(l.qty) * num(l.rate));
    byOrder[a.order_id] = { rates, avg: q > 0 ? v / q : null };
  });
  const inv = {};
  (invoices || []).forEach((i) => {
    if (!i.linked_order_id) return;
    const q = sum(Array.isArray(i.items) ? i.items : [], (x) => x.quantity), v = sum(Array.isArray(i.items) ? i.items : [], (x) => num(x.quantity) * num(x.price));
    const o = (inv[i.linked_order_id] = inv[i.linked_order_id] || { q: 0, v: 0 }); o.q += q; o.v += v;
  });
  return (orderId, desc) => {
    const a = byOrder[orderId];
    if (a && a.rates[lc(desc)]) return { v: a.rates[lc(desc)], priced: true };
    if (a && a.avg) return { v: a.avg, priced: true };
    const i = inv[orderId];
    if (i && i.q > 0 && i.v > 0) return { v: i.v / i.q, priced: true };
    return { v: fallback || 0, priced: false };
  };
}

export function computeBusinessNumbers(d, p) {
  const { range, today } = d;
  const fixedCats = new Set(p.fixedCats || FIXED_DEFAULT), salesCats = new Set(p.salesCats || SALES_DEFAULT);
  const hpd = Math.max(1, num(p.hoursPerDay) || 9);
  const isHol = p.isHoliday || (() => false);
  const to = range.to > today ? today : range.to;
  const days = Math.max(1, workingDays(range.from, to < range.from ? range.from : to, isHol));
  const hoursWorked = days * hpd;

  const invR = (d.invoices || []).filter((i) => inR(i.issue_date, range));
  const expR = (d.expenditures || []).filter((e) => inR(e.expense_date, range));
  const payR = (d.payments || []).filter((x) => inR(x.payment_date, range));
  const invstR = (d.investments || []).filter((x) => inR(x.invested_date, range));
  const lpR = (d.loanPays || []).filter((x) => inR(x.payment_date, range));

  // 1. profit margin
  const sales = sum(invR, (i) => i.amount), expenses = sum(expR, (e) => e.amount), profit = sales - expenses;
  const margin = sales ? (profit / sales) * 100 : null;

  // 2. break-even
  const pieces = sum(invR, (i) => sum(Array.isArray(i.items) ? i.items : [], (x) => x.quantity));
  const fixedExp = sum(expR.filter((e) => fixedCats.has(e.category || "Other")), (e) => e.amount);
  const loanPaid = sum(lpR, (x) => x.amount);
  const fixed = fixedExp + loanPaid;
  const variable = expenses - fixedExp;
  const price = pieces ? sales / pieces : null;
  const costPer = pieces ? variable / pieces : null;
  const contribution = price !== null ? price - costPer : null;
  const bePieces = contribution && contribution > 0 ? fixed / contribution : null;
  const beSales = bePieces !== null ? bePieces * price : null;

  // 3. cash flow
  const cashIn = sum(payR, (x) => x.amount) + sum(invstR, (x) => x.amount);
  const cashOut = expenses + loanPaid;
  const months = monthsIn(range.from, range.to);
  let run = 0;
  const monthly = months.map((mk) => {
    const si = sum(invR.filter((i) => i.issue_date.startsWith(mk)), (i) => i.amount);
    const ex = sum(expR.filter((e) => e.expense_date.startsWith(mk)), (e) => e.amount);
    const ci = sum(payR.filter((x) => x.payment_date.startsWith(mk)), (x) => x.amount) + sum(invstR.filter((x) => x.invested_date.startsWith(mk)), (x) => x.amount);
    const co = ex + sum(lpR.filter((x) => x.payment_date.startsWith(mk)), (x) => x.amount);
    run += ci - co;
    return { mk, sales: si, exp: ex, profit: si - ex, margin: si ? ((si - ex) / si) * 100 : null, ci, co, net: ci - co, run, ros: ex ? ((si - ex) / ex) * 100 : null };
  });

  // 4. customer cost vs value
  const firstOrder = {};
  (d.orders || []).forEach((o) => { const k = lc(o.customer_name); if (!k || !o.order_date) return; if (!firstOrder[k] || o.order_date < firstOrder[k]) firstOrder[k] = o.order_date; });
  const newCust = Object.values(firstOrder).filter((dt) => inR(dt, range)).length;
  const claims = sum((d.claims || []).filter((c) => inR(c.expense_date, range) && ["Approved", "Reimbursed"].includes(c.status)), (c) => c.amount);
  const salesSpend = sum(expR.filter((e) => salesCats.has(e.category || "Other")), (e) => e.amount) + claims;
  const cac = newCust ? salesSpend / newCust : null;
  const revBy = {};
  (d.allInvoices || d.invoices || []).forEach((i) => { const k = lc(i.customer_name); if (k) revBy[k] = (revBy[k] || 0) + num(i.amount); });
  const custs = Object.keys(revBy).length;
  const revPerCust = custs ? sum(Object.values(revBy), (x) => x) / custs : null;
  const worth = revPerCust !== null && margin !== null && margin > 0 ? (revPerCust * margin) / 100 : null;

  // 5. return on spend
  const ros = expenses ? (profit / expenses) * 100 : null;

  // 6. hourly worth
  const monthDays = workingDays(`${range.to.slice(0, 7)}-01`, lastOf(range.to.slice(0, 7)), isHol) || 26;
  const monthHours = monthDays * hpd;
  const targetMonthly = num(p.targetMonthly);
  const needPerHour = targetMonthly ? targetMonthly / monthHours : null;
  const profitPerHour = profit / hoursWorked;

  // hourly output value vs wages
  const active = (d.emps || []).filter((e) => (e.status || "Active") === "Active");
  const payroll = sum(active, (e) => e.base_salary);
  const wagePerHour = payroll / monthHours;
  const progR = (d.progress || []).filter((x) => inR(x.date, range) && num(x.quantity) > 0);
  const valueOf = pieceValueFn({ agreements: d.agreements, invoices: d.allInvoices || d.invoices, fallback: price });
  const byDay = {}, bySlot = {};
  let unpricedPieces = 0;
  progR.forEach((x) => {
    const pv = valueOf(x.order_id, x.item_description);
    const q = num(x.quantity), val = q * pv.v;
    if (!pv.priced) unpricedPieces += q;
    const dd = (byDay[x.date] = byDay[x.date] || { date: x.date, pieces: 0, value: 0 });
    dd.pieces += q; dd.value += val;
    const ss = (bySlot[x.hour_slot] = bySlot[x.hour_slot] || { slot: x.hour_slot, value: 0, pieces: 0, days: new Set() });
    ss.value += val; ss.pieces += q; ss.days.add(x.date);
  });
  const dayRows = Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ ...r, perHour: r.value / hpd, piecesPerHour: r.pieces / hpd, wageDay: wagePerHour * hpd, ratio: wagePerHour ? r.value / (wagePerHour * hpd) : null }));
  const slotRows = Object.values(bySlot).sort((a, b) => a.slot.localeCompare(b.slot)).map((s) => ({ slot: s.slot, avgValue: s.value / s.days.size, avgPieces: s.pieces / s.days.size, days: s.days.size }));
  const outDays = dayRows.length;
  const outValue = sum(dayRows, (r) => r.value), outPieces = sum(dayRows, (r) => r.pieces);
  const outPerHour = outDays ? outValue / (outDays * hpd) : null;
  const piecesPerHour = outDays ? outPieces / (outDays * hpd) : null;
  const outRatio = outDays && wagePerHour ? outValue / (outDays * hpd * wagePerHour) : null;

  return {
    days, hoursWorked, hpd,
    margin: { sales, expenses, profit, margin },
    breakEven: { pieces, price, costPer, contribution, fixed, fixedExp, loanPaid, variable, bePieces, beSales, perDay: bePieces !== null ? bePieces / days : null, soldPerDay: pieces / days },
    cash: { cashIn, cashOut, net: cashIn - cashOut },
    customer: { newCust, salesSpend, cac, custs, revPerCust, worth },
    ros: { earned: sales, spent: expenses, ros },
    worthHr: { targetMonthly, monthHours, needPerHour, profitPerHour },
    out: { payroll, headcount: active.length, wagePerHour, dayRows, slotRows, outDays, outValue, outPieces, outPerHour, piecesPerHour, outRatio, unpricedPieces },
    monthly,
  };
}
