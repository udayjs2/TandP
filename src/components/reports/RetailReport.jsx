import { useEffect, useMemo, useState } from "react";
import { supabase, fetchAll, sum, groupBy } from "./common";
import { Card, StatCard, inputCls } from "../ui";
import { rs } from "../retail/common";
import { todayStr } from "../../lib/helpers";
import { Store, Wallet, Hourglass, ReceiptText } from "lucide-react";

const firstOfMonth = () => todayStr().slice(0, 8) + "01";

// Amount received from Retail — paid retail invoices by day, payment mode and item. Used in Retail → Reports and in Reports & Analytics.
export default function RetailReport() {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [inv, setInv] = useState(null);
  const [lines, setLines] = useState([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      try {
        const rows = await fetchAll(() => supabase.from("retail_invoices").select("*").gte("invoice_date", from).lte("invoice_date", to).order("id"));
        setInv(rows);
        const ids = rows.map((r) => r.id);
        const ls = [];
        for (let i = 0; i < ids.length; i += 100) { const { data } = await supabase.from("retail_invoice_lines").select("*").in("invoice_id", ids.slice(i, i + 100)); ls.push(...(data || [])); }
        setLines(ls); setErr("");
      } catch (e) { setErr(e.message + " (run migration_92.sql)"); setInv([]); }
    })();
  }, [from, to]);
  const paid = useMemo(() => (inv || []).filter((r) => r.status === "Paid"), [inv]);
  const pending = useMemo(() => (inv || []).filter((r) => r.status === "Unpaid"), [inv]);
  const received = sum(paid, (r) => r.paid_amount ?? r.total);
  const byDay = Object.entries(groupBy(paid, (r) => r.invoice_date)).sort(([a], [b]) => (a < b ? 1 : -1));
  const byMode = Object.entries(groupBy(paid, (r) => r.payment_mode || "UPI"));
  const paidIds = new Set(paid.map((r) => r.id));
  const byItem = Object.entries(groupBy(lines.filter((l) => paidIds.has(l.invoice_id)), (l) => l.description)).map(([k, v]) => [k, sum(v, (x) => x.qty), sum(v, (x) => x.line_total)]).sort((a, b) => b[2] - a[2]);
  return (
    <div className="space-y-4" data-testid="retail-report">
      <div className="flex gap-2 items-end flex-wrap">
        <label className="text-xs text-stone-500">From<input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs text-stone-500">To<input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Amount received from Retail" value={rs(received)} icon={Wallet} tone="good" />
        <StatCard label="Paid invoices" value={paid.length} icon={ReceiptText} />
        <StatCard label="Awaiting payment" value={rs(sum(pending, (r) => r.total))} sub={`${pending.length} invoice${pending.length === 1 ? "" : "s"}`} icon={Hourglass} tone={pending.length ? "warn" : "slate"} />
        <StatCard label="Average sale" value={paid.length ? rs(received / paid.length) : "—"} icon={Store} />
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-3"><h3 className="text-sm font-semibold mb-2">Received by day</h3>
          <div className="overflow-x-auto max-w-full"><table className="w-full text-sm"><tbody>{byDay.map(([d, v]) => <tr key={d} className="border-b border-stone-100"><td className="py-1">{d}</td><td className="text-right text-stone-500">{v.length} inv</td><td className="text-right font-mono">{rs(sum(v, (r) => r.paid_amount ?? r.total))}</td></tr>)}
            {!byDay.length && <tr><td className="py-4 text-center text-stone-400">No retail payments in this period.</td></tr>}</tbody></table></div></Card>
        <div className="space-y-4">
          <Card className="p-3"><h3 className="text-sm font-semibold mb-2">By payment mode</h3>
            <div className="overflow-x-auto max-w-full"><table className="w-full text-sm"><tbody>{byMode.map(([m, v]) => <tr key={m} className="border-b border-stone-100"><td className="py-1">{m}</td><td className="text-right font-mono">{rs(sum(v, (r) => r.paid_amount ?? r.total))}</td></tr>)}</tbody></table></div></Card>
          <Card className="p-3"><h3 className="text-sm font-semibold mb-2">Items sold (paid invoices)</h3>
            <div className="overflow-x-auto max-w-full"><table className="w-full text-sm"><thead><tr className="text-xs text-stone-500"><th className="text-left">Item</th><th className="text-right">Qty</th><th className="text-right">Amount</th></tr></thead>
              <tbody>{byItem.slice(0, 15).map(([k, q, a]) => <tr key={k} className="border-b border-stone-100"><td className="py-1">{k}</td><td className="text-right font-mono">{q}</td><td className="text-right font-mono">{rs(a)}</td></tr>)}</tbody></table></div></Card>
        </div>
      </div>
    </div>
  );
}
