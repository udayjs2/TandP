// "Smart desk": plain-language insights worked out from the factory's own numbers (no outside AI service, nothing leaves T&P).
// buildInsights() is pure so it can be tested with plain data.
export const PRODUCTION_STAGES = ["Cutting", "Stitching", "Finishing", "Ironing"];
const num = (v) => Number(v) || 0;
const dayNum = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
export const addDays = (s, n) => new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10);
const isSunday = (s) => new Date(dayNum(s) * 86400000).getUTCDay() === 0;
export const orderQty = (o) => (o.items || []).reduce((t, i) => t + num(i.quantity), 0);
// working days from tomorrow up to and including the due date, Sundays excluded (at least 1)
const workingDaysLeft = (today, due) => { let n = 0; for (let d = addDays(today, 1); dayNum(d) <= dayNum(due); d = addDays(d, 1)) if (!isSunday(d)) n++; return Math.max(1, n); };

export function buildInsights({ orders = [], progress = [], today, compass = null }) {
  const out = [];
  const doneBy = {}, byDate = {};
  progress.forEach((p) => { doneBy[p.order_id] = (doneBy[p.order_id] || 0) + num(p.quantity); const d = String(p.date).slice(0, 10); byDate[d] = byDate[d] || {}; byDate[d][p.order_id] = (byDate[d][p.order_id] || 0) + num(p.quantity); });
  const since = addDays(today, -6);
  const paceOf = (id) => { let sum = 0, days = 0; for (const [d, m] of Object.entries(byDate)) if (d >= since && d <= today && m[id]) { sum += m[id]; days++; } return days ? sum / days : 0; };

  orders.filter((o) => PRODUCTION_STAGES.includes(o.status) && o.due_date).forEach((o) => {
    const required = orderQty(o); if (!required) return;
    const left = Math.max(0, required - (doneBy[o.id] || 0)); if (!left) return;
    const label = `${o.order_number} (${o.customer_name})`;
    if (dayNum(o.due_date) < dayNum(today)) {
      const late = dayNum(today) - dayNum(o.due_date);
      out.push({ level: "late", rank: 100 + late, text: `${label} is ${late} day${late > 1 ? "s" : ""} past its due date with ${left} pieces still to finish.`, go: ["production", "orders"], cta: "View order" });
      return;
    }
    const need = left / workingDaysLeft(today, o.due_date), pace = paceOf(o.id);
    if (need > pace * 1.1 && (pace > 0 || need >= 20)) out.push({ level: "late", rank: 50 + Math.min(40, Math.round(need - pace)), text: `${label} needs ${Math.ceil(need)} pieces a day to finish by ${o.due_date.slice(8)}/${o.due_date.slice(5, 7)} but is making ${Math.round(pace)}.`, go: ["production", "orders"], cta: "View order" });
  });

  // yesterday against the same weekday last week
  const tot = (d) => Object.values(byDate[d] || {}).reduce((a, b) => a + b, 0);
  let y = addDays(today, -1); if (isSunday(y)) y = addDays(y, -1);
  const prev = addDays(y, -7), ty = tot(y), tp = tot(prev);
  if (tp > 0 && ty > 0) { const pct = Math.round(((ty - tp) / tp) * 100); out.push({ level: pct >= 0 ? "good" : "watch", rank: pct >= 0 ? 5 : 30, text: `Output on ${y.slice(8)}/${y.slice(5, 7)} was ${Math.abs(pct)}% ${pct >= 0 ? "above" : "below"} the same day last week (${ty} against ${tp} pieces).` }); }

  if (compass && compass.deviating > 0) out.push({ level: "watch", rank: 40, text: `${compass.deviating} plan${compass.deviating > 1 ? "s are" : " is"} off course in T&P Compass${compass.rcaDue ? `; ${compass.rcaDue} need${compass.rcaDue > 1 ? "" : "s"} an RCA` : ""}.`, go: ["compass"], cta: "Open Compass" });
  return out.sort((a, b) => b.rank - a.rank).slice(0, 5);
}
