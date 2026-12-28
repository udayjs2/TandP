import { useState } from "react";
import ReportView from "../ReportView";
import { Card } from "../ui";
import { fmtMoney, todayStr, EXPENDITURE_CATEGORIES, HOUR_SLOTS } from "../../lib/helpers";
import { publicHolidayOn } from "../../lib/holidays";
import { computeBusinessNumbers, FIXED_DEFAULT, SALES_DEFAULT, monthLbl } from "../../lib/businessNumbers";
import { supabase, fetchAll, useRange, useData, ReportShell, safeAll } from "./common";

const KEY = "tp.businessNumbers.v1";
const loadSettings = () => {
  try { const s = JSON.parse(localStorage.getItem(KEY) || "{}"); return { hoursPerDay: 9, targetMonthly: "", fixedCats: FIXED_DEFAULT, salesCats: SALES_DEFAULT, ...s }; } catch { return { hoursPerDay: 9, targetMonthly: "", fixedCats: FIXED_DEFAULT, salesCats: SALES_DEFAULT }; }
};
const r1 = (n) => Math.round(n * 10) / 10;
const pc = (n) => (n === null || n === undefined ? "—" : `${r1(n)}%`);
const rs = (n) => (n === null || n === undefined ? "—" : fmtMoney(Math.round(n)));
const slotLbl = (k) => HOUR_SLOTS.find((h) => h.key === k)?.label || k;

// The six basic business numbers + hourly output value against wage cost (Reports & analytics, and the KPI dashboard)
export default function BusinessNumbers() {
  const { range, controls } = useRange("this_month");
  const [s, setS] = useState(loadSettings);
  const save = (patch) => { const n = { ...s, ...patch }; setS(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* storage may be unavailable */ } };
  const toggle = (k, c) => save({ [k]: s[k].includes(c) ? s[k].filter((x) => x !== c) : [...s[k], c] });

  const state = useData(async () => {
    const [invoices, payments, expenditures, investments, loanPays, orders, claims, emps, progress, agreements] = await Promise.all([
      fetchAll(() => supabase.from("invoices").select("id, linked_order_id, customer_name, amount, issue_date, items").neq("invoice_type", "proforma").order("id")),
      fetchAll(() => supabase.from("order_payments").select("id, amount, payment_date").gte("payment_date", range.from).lte("payment_date", range.to).order("id")),
      fetchAll(() => supabase.from("expenditures").select("id, category, amount, expense_date").gte("expense_date", range.from).lte("expense_date", range.to).order("id")),
      safeAll(() => supabase.from("investments").select("amount, invested_date").gte("invested_date", range.from).lte("invested_date", range.to).order("invested_date")),
      safeAll(() => supabase.from("loan_payments").select("loan_id, amount, payment_date").gte("payment_date", range.from).lte("payment_date", range.to).order("payment_date")),
      fetchAll(() => supabase.from("orders").select("id, customer_name, order_date").order("id")),
      safeAll(() => supabase.from("expense_claims").select("amount, expense_date, status").gte("expense_date", range.from).lte("expense_date", range.to).order("expense_date")),
      fetchAll(() => supabase.from("employees").select("id, base_salary, status").order("id")),
      fetchAll(() => supabase.from("order_progress").select("order_id, date, hour_slot, item_description, quantity").gte("date", range.from).lte("date", range.to).order("id")),
      safeAll(() => supabase.from("order_agreements").select("order_id, item_rates, rate_lines, created_at").order("created_at")),
    ]);
    return { invoices, payments, expenditures, investments, loanPays, orders, claims, emps, progress, agreements };
  }, JSON.stringify(range));

  return (
    <ReportShell state={state} controls={controls}>
      {(d) => {
        const r = computeBusinessNumbers({ ...d, range, today: todayStr(), allInvoices: d.invoices }, { ...s, isHoliday: (x) => !!publicHolidayOn(x) });
        const { margin: m, breakEven: b, cash: c, customer: cu, ros, worthHr: w, out: o } = r;
        const wageHr = o.wagePerHour;
        const bullets = [
          m.sales ? `1. Profit margin: you kept ₹${r1(m.margin)} from every ₹100 sold (${rs(m.profit)} profit on ${rs(m.sales)} sales).` : "1. Profit margin: no invoices in this period yet.",
          b.bePieces !== null ? `2. Break-even: fixed costs of ${rs(b.fixed)} need ${Math.round(b.bePieces)} pieces (about ${Math.round(b.perDay)} a working day) at ₹${r1(b.contribution)} left per piece. You sold ${b.pieces} - ${b.pieces >= b.bePieces ? `${Math.round(b.pieces - b.bePieces)} above break-even` : `${Math.round(b.bePieces - b.pieces)} short of break-even`}.` : "2. Break-even: needs invoiced pieces and a price above the per-piece cost.",
          `3. Cash flow: ${rs(c.cashIn)} in minus ${rs(c.cashOut)} out = ${rs(c.net)} ${c.net >= 0 ? "(cash positive)" : "(more cash went out than came in)"}.`,
          cu.cac !== null ? `4. Customer cost vs value: it costs about ${rs(cu.cac)} to win a customer (${rs(cu.salesSpend)} on ${cu.newCust} new). ${cu.worth === null ? "A customer's profit value can't be worked out while the margin is zero or negative." : `A customer is worth about ${rs(cu.worth)} profit - ${cu.cac < cu.worth ? "cost to win is smaller, as it should be." : "cost to win is MORE than they are worth."}`}` : `4. Customer cost vs value: no new customers in this period${cu.worth !== null ? `; an average customer is worth about ${rs(cu.worth)} profit` : ""}.`,
          ros.ros !== null ? `5. Return on spend: every ₹100 spent brought back ₹${r1(100 + ros.ros)} (${r1(ros.ros)}% return).` : "5. Return on spend: no expenses recorded in this period.",
          w.needPerHour !== null ? `6. Hourly worth: you want ${rs(w.targetMonthly)} a month = ${rs(w.needPerHour)} every working hour; you are earning ${rs(w.profitPerHour)} per hour (${w.profitPerHour >= w.needPerHour ? "on target" : "below target"}).` : `6. Hourly worth: the business earns ${rs(w.profitPerHour)} profit per working hour (${r.days} working days × ${r.hpd} h). Enter what you want to earn a month above to compare.`,
          o.outDays && !o.outValue ? `Hourly output: ${o.outPieces} pieces were stitched but no selling price was found for them (add the order agreement rates or invoice them).` : o.outDays && !wageHr ? `Hourly output: the line makes about ${r1(o.piecesPerHour)} pieces = ${rs(o.outPerHour)} of output per hour, but no base salaries are filled in on the employees, so wages per hour cannot be compared.` : o.outDays ? `Hourly output: the line makes about ${r1(o.piecesPerHour)} pieces = ${rs(o.outPerHour)} of output value per hour, while all ${o.headcount} employees cost ${rs(wageHr)} per hour in salary - ₹${r1(o.outRatio)} of output for every ₹1 of wages${o.outRatio >= 1 ? " (wages are covered)" : " (output does NOT cover wages)"}.` : "Hourly output: no hourly production entries in this period.",
        ];
        const monthLabels = r.monthly.map((x) => monthLbl(x.mk));
        const charts = [
          { type: "line", title: "1. Profit margin by month (%)", labels: monthLabels, series: [{ name: "Margin %", values: r.monthly.map((x) => (x.margin === null ? 0 : r1(x.margin))) }], format: (n) => `${r1(n)}%` },
          ...(b.bePieces !== null ? [{ type: "bar", title: "2. Break-even pieces vs pieces sold", labels: ["This period"], series: [{ name: "Break-even pieces", values: [Math.round(b.bePieces)], color: "#e11d48" }, { name: "Pieces sold", values: [b.pieces], color: "#059669" }], format: (n) => String(Math.round(n)) }] : []),
          { type: "bar", title: "3. Cash in vs cash out by month", labels: monthLabels, series: [{ name: "Cash in", values: r.monthly.map((x) => x.ci), color: "#059669" }, { name: "Cash out", values: r.monthly.map((x) => x.co), color: "#e11d48" }], format: (n) => fmtMoney(n) },
          ...(cu.cac !== null ? [{ type: "bar", title: "4. Cost to win a customer vs what they are worth (₹)", labels: ["Per customer"], series: [{ name: "Cost to win", values: [Math.round(cu.cac)], color: "#e11d48" }, { name: "Worth (profit)", values: [Math.round(cu.worth || 0)], color: "#059669" }], format: (n) => fmtMoney(n) }] : []),
          { type: "line", title: "5. Return on spend by month (%)", labels: monthLabels, series: [{ name: "Return %", values: r.monthly.map((x) => (x.ros === null ? 0 : r1(x.ros))) }], format: (n) => `${r1(n)}%` },
          { type: "bar", title: "6. Hourly worth (₹ per working hour)", labels: ["Per hour"], series: [...(w.needPerHour !== null ? [{ name: "You want", values: [Math.round(w.needPerHour)], color: "#2f3f87" }] : []), { name: "Business earns", values: [Math.round(w.profitPerHour)], color: w.profitPerHour >= 0 ? "#059669" : "#e11d48" }], format: (n) => fmtMoney(n) },
          ...(o.dayRows.length ? [
            { type: "line", title: "Hourly output value vs wage cost per hour (₹) - by day", labels: o.dayRows.map((x) => x.date.slice(8) + "/" + x.date.slice(5, 7)), series: [{ name: "Output value per hour", values: o.dayRows.map((x) => Math.round(x.perHour)), color: "#059669" }, { name: "Wage cost per hour (all employees)", values: o.dayRows.map(() => Math.round(wageHr)), color: "#e11d48" }], format: (n) => fmtMoney(n) },
            { type: "bar", title: "Average output value by hour of the day vs wage cost per hour (₹)", labels: o.slotRows.map((x) => slotLbl(x.slot)), series: [{ name: "Output value", values: o.slotRows.map((x) => Math.round(x.avgValue)), color: "#059669" }, { name: "Wage cost per hour", values: o.slotRows.map(() => Math.round(wageHr)), color: "#e11d48" }], format: (n) => fmtMoney(n) },
          ] : []),
        ];
        const tables = [
          { heading: "The six formulas", columns: [{ label: "Number" }, { label: "Formula" }, { label: "This period" }, { label: "Result" }], rows: [
            ["Profit margin", "Profit ÷ Sales × 100", `${rs(m.profit)} ÷ ${rs(m.sales)}`, pc(m.margin)],
            ["Break-even (pieces)", "Fixed costs ÷ (Price − Cost per sale)", `${rs(b.fixed)} ÷ (${rs(b.price)} − ${rs(b.costPer)})`, b.bePieces === null ? "—" : String(Math.round(b.bePieces))],
            ["Cash flow", "Money in − Money out", `${rs(c.cashIn)} − ${rs(c.cashOut)}`, rs(c.net)],
            ["Customer cost vs value", "Cost to win < What they are worth", `${rs(cu.cac)} vs ${rs(cu.worth)}`, cu.cac === null || cu.worth === null ? "—" : cu.cac < cu.worth ? "Good" : "Too costly"],
            ["Return on spend", "(Earned − Spent) ÷ Spent × 100", `(${rs(ros.earned)} − ${rs(ros.spent)}) ÷ ${rs(ros.spent)}`, pc(ros.ros)],
            ["Hourly worth", "What you want to earn ÷ Hours you work", w.needPerHour !== null ? `${rs(w.targetMonthly)} ÷ ${w.monthHours} h` : `Profit ${rs(m.profit)} ÷ ${r.hoursWorked} h`, rs(w.needPerHour !== null ? w.needPerHour : w.profitPerHour) + " / hour"],
          ] },
          ...(o.dayRows.length ? [{ heading: "Hourly output value by day (stitching line)", columns: [{ label: "Date" }, { label: "Pieces", type: "int" }, { label: "Pieces / hour", type: "num" }, { label: "Output value", type: "money" }, { label: "Output / hour", type: "money" }, { label: "Wages for the day", type: "money" }, { label: "Output ÷ wages", type: "num" }], rows: o.dayRows.map((x) => [x.date.split("-").reverse().join("-"), x.pieces, x.piecesPerHour, x.value, x.perHour, x.wageDay, x.ratio]) }] : []),
        ];
        return (
          <div className="space-y-4" data-testid="business-numbers">
            <Card className="p-4">
              <details>
                <summary className="text-sm font-semibold cursor-pointer">Settings used for these numbers</summary>
                <div className="grid sm:grid-cols-2 gap-4 mt-3 text-sm">
                  <label className="block">Paid hours per working day
                    <input type="number" min="1" max="24" className="mt-1 w-28 rounded-lg border border-stone-300 px-2 py-1.5" value={s.hoursPerDay} onChange={(e) => save({ hoursPerDay: e.target.value })} aria-label="Hours per day" />
                    <span className="block text-[11px] text-stone-500">Shift is 9 AM to 6 PM. Sundays and public holidays are not counted.</span></label>
                  <label className="block">What you want to earn per month (₹, optional)
                    <input type="number" min="0" className="mt-1 w-40 rounded-lg border border-stone-300 px-2 py-1.5" value={s.targetMonthly} onChange={(e) => save({ targetMonthly: e.target.value })} aria-label="Monthly earning wanted" />
                    <span className="block text-[11px] text-stone-500">Used for "Your hourly worth".</span></label>
                  <div><div className="font-medium mb-1">Fixed costs (do not change with pieces made)</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">{EXPENDITURE_CATEGORIES.map((x) => <label key={x} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={s.fixedCats.includes(x)} onChange={() => toggle("fixedCats", x)} /> {x}</label>)}</div>
                    <span className="block text-[11px] text-stone-500 mt-1">Loan repayments are also treated as fixed. All other expenses count as cost per sale.</span></div>
                  <div><div className="font-medium mb-1">Sales &amp; marketing cost (cost to win a customer)</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">{EXPENDITURE_CATEGORIES.map((x) => <label key={x} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={s.salesCats.includes(x)} onChange={() => toggle("salesCats", x)} /> {x}</label>)}</div>
                    <span className="block text-[11px] text-stone-500 mt-1">Approved sales-team expense claims are added. A new customer = first order placed in the period.</span></div>
                </div>
              </details>
            </Card>
            <ReportView
              title="Business numbers"
              subtitle={`${range.label} (${range.from} to ${range.to}) - ${r.days} working days × ${r.hpd} h = ${r.hoursWorked} working hours`}
              filename="business-numbers"
              controls={controls}
              kpis={[
                { label: "Profit margin", value: pc(m.margin), tone: m.margin === null ? undefined : m.margin >= 0 ? "good" : "bad", sub: `${rs(m.profit)} on ${rs(m.sales)}` },
                { label: "Break-even pieces", value: b.bePieces === null ? "—" : Math.round(b.bePieces), tone: b.bePieces === null ? undefined : b.pieces >= b.bePieces ? "good" : "warn", sub: `${b.pieces} sold` },
                { label: "Cash flow", value: rs(c.net), tone: c.net >= 0 ? "good" : "bad", sub: `in ${rs(c.cashIn)} · out ${rs(c.cashOut)}` },
                { label: "Cost to win vs worth", value: cu.cac === null ? "—" : `${rs(cu.cac)} / ${rs(cu.worth)}`, tone: cu.cac === null || cu.worth === null ? undefined : cu.cac < cu.worth ? "good" : "bad", sub: `${cu.newCust} new customer${cu.newCust === 1 ? "" : "s"}` },
                { label: "Return on spend", value: pc(ros.ros), tone: ros.ros === null ? undefined : ros.ros >= 0 ? "good" : "bad" },
                { label: "Hourly worth", value: `${rs(w.needPerHour !== null ? w.needPerHour : w.profitPerHour)}`, tone: w.needPerHour !== null ? (w.profitPerHour >= w.needPerHour ? "good" : "warn") : undefined, sub: w.needPerHour !== null ? `earning ${rs(w.profitPerHour)} / h` : "profit per working hour" },
                { label: "Output value / hour", value: o.outDays ? rs(o.outPerHour) : "—", tone: o.outDays && wageHr ? (o.outPerHour >= wageHr ? "good" : "bad") : undefined, sub: o.outDays ? `${r1(o.piecesPerHour)} pieces / hour` : undefined },
                { label: "Wages / hour (all staff)", value: rs(wageHr), sub: `${o.headcount} staff · ${rs(o.payroll)} / month`, },
              ]}
              bullets={bullets}
              charts={charts}
              tables={tables}
              footnote={`Sales = invoices in the period; expenses = recorded expenditures (salary included). Output value = pieces stitched × selling price (agreed rate, else the order's invoiced average${o.unpricedPieces ? `; ${Math.round(o.unpricedPieces)} pieces had no price and use the period's average` : ""}). Wage cost per hour = monthly base salary of all active employees ÷ (working days × paid hours). Output value is at selling price, before fabric and other material costs - so a ratio just above 1 covers wages only; the break-even number above shows what covers everything.`}
            />
          </div>
        );
      }}
    </ReportShell>
  );
}
