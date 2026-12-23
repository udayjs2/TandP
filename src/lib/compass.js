// T&P Compass — plan status and deviation maths. One place, used by every Compass screen.
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const LINE_COLORS = {
  purple: { bg: "#EEEDFE", fg: "#3C3489" }, teal: { bg: "#E1F5EE", fg: "#085041" }, green: { bg: "#EAF3DE", fg: "#27500A" },
  blue: { bg: "#E6F1FB", fg: "#0C447C" }, coral: { bg: "#FAECE7", fg: "#712B13" }, amber: { bg: "#FAEEDA", fg: "#633806" },
  pink: { bg: "#FBEAF0", fg: "#72243E" }, gray: { bg: "#EFEFEF", fg: "#444444" },
};
export const STATUS_META = {
  done: { label: "Done", dot: "#639922", cls: "bg-emerald-50 text-emerald-800" },
  ontrack: { label: "On track", dot: "#639922", cls: "bg-emerald-50 text-emerald-800" },
  risk: { label: "At risk", dot: "#EF9F27", cls: "bg-amber-50 text-amber-800" },
  deviating: { label: "Deviating", dot: "#D85A30", cls: "bg-rose-50 text-rose-800" },
  notstarted: { label: "Not started", dot: "#878787", cls: "bg-stone-100 text-stone-600" },
  cancelled: { label: "Cancelled", dot: "#b5b5b5", cls: "bg-stone-100 text-stone-500" },
};

const dayNum = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
export const monthOf = (s) => Number(String(s).slice(5, 7));
export const dmy = (s) => (s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}/${String(s).slice(0, 4)}` : "");
export const monthRange = (year, m) => {
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const p = (n) => String(n).padStart(2, "0");
  return { start: `${year}-${p(m)}-01`, end: `${year}-${p(m)}-${p(last)}` };
};

// the plan's end date, moved later when an RCA gave a revised target
export const effectiveEnd = (plan, rcas = []) => {
  let end = String(plan.end_date).slice(0, 10);
  for (const r of rcas) if (r.plan_id === plan.id && r.new_target && String(r.new_target) > end) end = String(r.new_target).slice(0, 10);
  return end;
};

// how far along the plan should be today (0–100): straight line from start date to end date
export const expectedPct = (start, end, today) => {
  const s = dayNum(start), e = dayNum(end), t = dayNum(today);
  if (t < s) return 0;
  if (t >= e) return 100;
  return Math.round(((t - s + 1) / (e - s + 1)) * 100);
};

// status of one plan today. gap = points behind the straight-line expectation.
export function planStatus(plan, today, settings = {}, rcas = []) {
  const risk = Number(settings.risk_gap ?? 10), dev = Number(settings.deviate_gap ?? 25);
  const end = effectiveEnd(plan, rcas);
  const progress = plan.status === "Done" ? 100 : Number(plan.progress) || 0;
  const expected = expectedPct(plan.start_date, end, today);
  const gap = Math.max(0, expected - progress);
  let key;
  if (plan.status === "Cancelled") key = "cancelled";
  else if (plan.status === "Done") key = "done";
  else if (dayNum(today) < dayNum(plan.start_date)) key = "notstarted";
  else if (dayNum(today) > dayNum(end) && progress < 100) key = "deviating";
  else if (gap >= dev) key = "deviating";
  else if (gap >= risk) key = "risk";
  else key = "ontrack";
  const hasRca = rcas.some((r) => r.plan_id === plan.id);
  return { key, ...STATUS_META[key], progress, expected, gap, end, hasRca, rcaDue: key === "deviating" && !hasRca };
}

// overall numbers for the dashboard
export function summarize(plans, today, settings, rcas) {
  const live = plans.filter((p) => p.status !== "Cancelled");
  const rows = live.map((p) => ({ p, s: planStatus(p, today, settings, rcas) }));
  const count = (k) => rows.filter((r) => r.s.key === k).length;
  const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const started = rows.filter((r) => r.s.key !== "notstarted");
  return {
    rows, total: live.length, done: count("done"), ontrack: count("ontrack"), risk: count("risk"), deviating: count("deviating"),
    notstarted: count("notstarted"), rcaDue: rows.filter((r) => r.s.rcaDue).length,
    avgActual: avg(started.map((r) => r.s.progress)), avgExpected: avg(started.map((r) => r.s.expected)),
  };
}

// greedy lanes so two plans of one line never overlap on the year board
export function assignLanes(plans) {
  const sorted = [...plans].sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  const laneEnd = [];
  return sorted.map((p) => {
    const s = monthOf(p.start_date), e = Math.max(s, String(p.end_date).slice(0, 4) === String(p.start_date).slice(0, 4) ? monthOf(p.end_date) : 12);
    let lane = laneEnd.findIndex((x) => x < s);
    if (lane < 0) { lane = laneEnd.length; laneEnd.push(e); } else laneEnd[lane] = e;
    return { p, lane, s, e };
  });
}
