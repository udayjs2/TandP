import { useState } from "react";
import { Wallet, TrendingUp, TrendingDown, AlertTriangle } from "lucide-react";
import ReportView from "../ReportView";
import { fmtMoney, todayStr } from "../../lib/helpers";
import { supabase, fetchAll, useData, ReportShell, monthLabel, round1 } from "./common";
import { inputCls } from "../ui";
import { buildExpenseReview, prevMonth } from "../../lib/expenseReview";

// Month-on-month expense comparison: why each category went up or down, what is overspent, and where costs can be cut.
export default function ExpenseReview() {
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const state = useData(async () => {
    const from = `${prevMonth(month, 5)}-01`, to = `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`; // real last day of the month
    const rows = await fetchAll(() => supabase.from("expenditures").select("id, amount, category, expense_date, item, vendor, notes").gte("expense_date", from).lte("expense_date", to).order("id"));
    return { rows };
  }, month);
  const controls = <input type="month" className={inputCls + " w-auto"} value={month} max={todayStr().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month to review" />;
  return (
    <ReportShell state={state} controls={controls}>
      {(d) => {
        const r = buildExpenseReview(d.rows, month);
        const p = prevMonth(month);
        const pct = r.total.prev ? round1(((r.total.cur - r.total.prev) / r.total.prev) * 100) : null;
        const months = [5, 4, 3, 2, 1, 0].map((n) => prevMonth(month, n));
        const monthTot = months.map((mk) => d.rows.filter((e) => (e.expense_date || "").startsWith(mk)).reduce((s, e) => s + (Number(e.amount) || 0), 0));
        const saving = r.overspent.reduce((s, x) => s + (x.avg3 > 0 && x.cur > x.avg3 ? x.cur - x.avg3 : 0), 0);
        const ideas = r.rows.filter((x) => x.ideas.length);
        return (
          <ReportView
            title="Expense review"
            subtitle={`${monthLabel(month)} compared with ${monthLabel(p)} and the average of the 3 months before`}
            filename={`expense-review-${month}`}
            controls={controls}
            kpis={[
              { label: `Spent in ${monthLabel(month)}`, value: fmtMoney(r.total.cur), icon: Wallet },
              { label: `Spent in ${monthLabel(p)}`, value: fmtMoney(r.total.prev) },
              { label: "Change", value: `${r.total.cur >= r.total.prev ? "+" : "-"}${fmtMoney(Math.abs(r.total.cur - r.total.prev))}`, icon: r.total.cur >= r.total.prev ? TrendingUp : TrendingDown, tone: r.total.cur > r.total.prev ? "bad" : "good", sub: pct === null ? undefined : `${pct > 0 ? "+" : ""}${pct}% vs last month` },
              { label: "Overspending categories", value: String(r.overspent.length), icon: AlertTriangle, tone: r.overspent.length ? "bad" : "good", sub: saving ? `${fmtMoney(saving)} above their 3-month average` : undefined },
            ]}
            bullets={[
              r.overspent.length ? `Overspending on ${r.overspent.map((x) => x.category).join(", ")}.` : "No category is overspending this month.",
              ...r.rows.filter((x) => x.chg !== 0 && x.reason).slice(0, 5).map((x) => `${x.category}: ${x.reason}`),
            ]}
            charts={[{ type: "bar", title: "Total expenses, last 6 months", labels: months.map(monthLabel), series: [{ name: "Expenses", values: monthTot, color: "#be123c" }] }]}
            tables={[
              {
                heading: "Category comparison (red = overspending)",
                columns: [{ label: "Category" }, { label: monthLabel(month), type: "money" }, { label: monthLabel(p), type: "money" }, { label: "Change", type: "money" }, { label: "Change %" }, { label: "3-month avg", type: "money" }, { label: "Status" }],
                rows: r.rows.map((x) => [x.category, x.cur, x.prev, x.chg, x.chgPct === null ? (x.cur ? "new" : "—") : `${x.chgPct > 0 ? "+" : ""}${Math.round(x.chgPct)}%`, x.avg3, x.over ? "⚠ Overspending" : x.chg < 0 ? "Lower" : "OK"]),
                rowClass: (row) => (String(row[6]).includes("Overspending") ? "bg-rose-50 text-rose-900 font-medium" : ""),
              },
              {
                heading: "Why it changed",
                columns: [{ label: "Category" }, { label: "Reason" }],
                rows: r.rows.filter((x) => x.reason).map((x) => [x.category, x.reason]),
              },
              {
                heading: "Possible cost cutting",
                columns: [{ label: "Category" }, { label: "Suggestion" }],
                rows: ideas.flatMap((x) => x.ideas.map((i) => [x.category, i])),
                rowClass: (row) => (r.overspent.some((o) => o.category === row[0]) ? "bg-amber-50" : ""),
              },
            ]}
            footnote="A category is flagged as overspending when it is more than 15% above last month (and up by at least ₹2,000), or more than 25% above its 3-month average. Reasons are worked out from the items and vendors logged in Expenditures; suggestions are rule-based, so check them against the facts before acting."
          />
        );
      }}
    </ReportShell>
  );
}
