// Gratuity = last drawn monthly wages x 15 / 26 x counted years (service part more than 6 months counts as a full year). Cap Rs 20 lakh.
export const GRATUITY_CAP = 2000000;

export function serviceBetween(joinStr, endStr) {
  const a = new Date(joinStr + "T00:00:00"), b = new Date(endStr + "T00:00:00");
  if (isNaN(a) || isNaN(b) || b < a) return null;
  // inclusive of the last working day
  const e = new Date(b.getTime() + 86400000);
  let y = e.getFullYear() - a.getFullYear(), m = e.getMonth() - a.getMonth(), d = e.getDate() - a.getDate();
  if (d < 0) { m -= 1; d += new Date(e.getFullYear(), e.getMonth(), 0).getDate(); }
  if (m < 0) { y -= 1; m += 12; }
  return { years: y, months: m, days: d };
}

export function computeGratuity({ join, end, wages, reason = "exit" }) {
  const s = serviceBetween(join, end);
  const w = Number(wages) || 0;
  if (!s) return { error: "Enter a joining date on or before the last working day." };
  const rounded = s.years + (s.months > 6 || (s.months === 6 && s.days > 0) ? 1 : 0);
  const waived = reason === "death" || reason === "disability";
  const eligible = waived ? s.years >= 0 : s.years >= 5;
  const raw = w * 15 / 26 * rounded;
  const amount = eligible ? Math.min(raw, GRATUITY_CAP) : 0;
  return { ...s, counted: rounded, perYear: w * 15 / 26, raw, amount, capped: eligible && raw > GRATUITY_CAP, eligible, waived,
           eligibleOn: (() => { const d = new Date(join + "T00:00:00"); d.setFullYear(d.getFullYear() + 5); return d.toISOString().slice(0, 10); })() };
}
