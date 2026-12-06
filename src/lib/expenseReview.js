// Month-on-month expense review: category comparison, reasons for the change, overspend flags and cost-cutting ideas.
const MIN_RISE = 2000;   // ignore rises smaller than this many rupees
export const prevMonth = (mk, n = 1) => { let y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - n; while (m < 1) { m += 12; y -= 1; } return `${y}-${String(m).padStart(2, "0")}`; };
const num = (v) => Number(v) || 0;
const rs = (n) => "₹" + Math.round(Math.abs(n)).toLocaleString("en-IN");
const lineKey = (e) => (e.item || e.vendor || e.notes || "(no item)").trim();

const TIPS = [
  [/salar|wage|payroll|overtime|commission/i, "Check overtime and extra shifts; plan production so the same output needs fewer paid extra hours."],
  [/electric|power|current|energy/i, "Check the power load: switch off idle machines and lights, avoid peak-hour running, review the connected load against the bill."],
  [/transport|freight|courier|travel|fuel|diesel|petrol|vehicle/i, "Combine dispatches and pickups into fewer trips; compare transporter rates for regular routes."],
  [/rent|lease/i, "Review the agreement for a lower rent or unused space that can be released."],
  [/repair|maintenance|service|spare/i, "Check repeat repairs on the same machine: a service contract or replacing the part may cost less than repeated fixes."],
  [/pack|poly|carton|box|tag|label/i, "Order packing in bulk once a month and compare 2–3 suppliers."],
  [/food|tea|snack|canteen|refresh/i, "Review headcount-based quantities and weekly rather than daily purchase."],
  [/fabric|cloth|yarn|raw|trim|thread|button|zip|elastic|material/i, "Get 2–3 quotes before large purchases, order against confirmed orders only, and check cutting wastage so less fabric is bought."],
];

export function buildExpenseReview(rows, month) {
  const m0 = month, m1 = prevMonth(month), back = [prevMonth(month, 1), prevMonth(month, 2), prevMonth(month, 3)];
  const inM = (e, mk) => (e.expense_date || "").startsWith(mk);
  const cats = [...new Set(rows.map((e) => e.category || "Other"))];
  const out = cats.map((c) => {
    const all = rows.filter((e) => (e.category || "Other") === c);
    const cur = all.filter((e) => inM(e, m0)), prv = all.filter((e) => inM(e, m1));
    const curT = cur.reduce((s, e) => s + num(e.amount), 0), prvT = prv.reduce((s, e) => s + num(e.amount), 0);
    const hist = back.map((mk) => all.filter((e) => inM(e, mk)).reduce((t, e) => t + num(e.amount), 0)).filter((v) => v > 0);
    const avg3 = hist.length >= 2 ? hist.reduce((a, b) => a + b, 0) / hist.length : 0; // only when there is enough history
    const chg = curT - prvT, chgPct = prvT ? (chg / prvT) * 100 : null;
    // what moved: by item
    const agg = (list) => { const o = {}; list.forEach((e) => { const k = lineKey(e); o[k] = (o[k] || 0) + num(e.amount); }); return o; };
    const a = agg(cur), b = agg(prv);
    const movers = [...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => ({ k, d: (a[k] || 0) - (b[k] || 0), isNew: !(k in b), gone: !(k in a) })).filter((x) => x.d !== 0);
    const up = movers.filter((x) => x.d > 0).sort((x, y) => y.d - x.d), down = movers.filter((x) => x.d < 0).sort((x, y) => x.d - y.d);
    const over = (chg >= MIN_RISE && prvT > 0 && curT > prvT * 1.15) || (prvT === 0 && curT >= MIN_RISE * 2) || (avg3 > 0 && curT > avg3 * 1.25 && curT - avg3 >= MIN_RISE);
    let reason = "";
    if (chg > 0) {
      const parts = up.slice(0, 3).map((x) => `${x.k} (${x.isNew ? "new, " : "+"}${rs(x.d)})`);
      reason = `Up ${rs(chg)}${chgPct !== null ? ` (${Math.round(chgPct)}%)` : ""}: ${parts.join(", ")}.`;
      if (cur.length > prv.length && prv.length) reason += ` ${cur.length - prv.length} more entries than last month.`;
      else if (cur.length <= prv.length && prv.length) reason += " Fewer entries but a larger spend, so the rates or sizes of purchases are higher.";
    } else if (chg < 0) {
      const parts = down.slice(0, 3).map((x) => `${x.k} (${x.gone ? "none this month, " : "-"}${rs(x.d)})`);
      reason = `Down ${rs(chg)}${chgPct !== null ? ` (${Math.abs(Math.round(chgPct))}%)` : ""}: ${parts.join(", ")}.`;
    } else if (curT > 0) reason = "Same as last month.";
    // ideas
    const ideas = [];
    if (over && avg3 > 0 && curT > avg3) ideas.push(`Bringing ${c} back to its 3-month average would save about ${rs(curT - avg3)} a month.`);
    if (over) up.slice(0, 2).forEach((x) => ideas.push(`Review "${x.k}" under ${c}: it rose by ${rs(x.d)}. Ask for 2–3 quotes or negotiate the rate.`));
    const byV = {}; cur.forEach((e) => { const v = (e.vendor || "").trim(); if (v) byV[v] = (byV[v] || 0) + num(e.amount); });
    const topV = Object.entries(byV).sort((x, y) => y[1] - x[1])[0];
    if (over && topV && curT > 0 && topV[1] / curT > 0.5 && Object.keys(byV).length >= 2) ideas.push(`${Math.round((topV[1] / curT) * 100)}% of ${c} went to ${topV[0]}. Compare with another supplier or ask for a volume discount.`);
    const cnt = {}; cur.forEach((e) => { const k = lineKey(e); cnt[k] = (cnt[k] || 0) + 1; });
    Object.entries(cnt).filter(([, n]) => n >= 4).slice(0, 2).forEach(([k, n]) => ideas.push(`"${k}" was bought ${n} times this month. Buy once a week or month in bulk to save on rates and transport.`));
    const seen = {}; cur.forEach((e) => { const k = [lineKey(e), e.vendor || "", num(e.amount), e.expense_date].join("|"); seen[k] = (seen[k] || 0) + 1; });
    Object.entries(seen).filter(([, n]) => n > 1).slice(0, 2).forEach(([k]) => ideas.push(`Possible duplicate entry: "${k.split("|")[0]}" ${rs(Number(k.split("|")[2]))} on ${k.split("|")[3]} is recorded more than once. Check and remove if it is a duplicate.`));
    if (over) { const t = TIPS.find(([re]) => re.test(c)); if (t) ideas.push(t[1]); }
    return { category: c, cur: curT, prev: prvT, avg3, chg, chgPct, over, reason, ideas, entries: cur.length };
  }).filter((r) => r.cur || r.prev).sort((x, y) => y.cur - x.cur);
  const tot = { cur: out.reduce((s, r) => s + r.cur, 0), prev: out.reduce((s, r) => s + r.prev, 0), avg3: out.reduce((s, r) => s + r.avg3, 0) };
  return { rows: out, total: tot, overspent: out.filter((r) => r.over) };
}
