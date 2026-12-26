import { fetchAll } from "../lib/fetchAll";
import SubIcon from "./SubIcon";
import { notifyReceived } from "../lib/push";
import { useEffect, useState } from "react";
import { AlertTriangle, ShieldCheck, Plus, Trash2, Pencil, Landmark, Wallet, TrendingUp, LayoutDashboard, Banknote, CreditCard, Receipt, ShoppingCart, Check, X, Truck, FileText, PackageCheck, ChevronRight, Loader2, FileSpreadsheet, Presentation } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, inputCls, Btn, StatCard, SearchBox, matchQ } from "./ui";
import Invoices from "./Invoices";
import DateFilterBar, { useDateFilter } from "./DateFilter";
import { exportPurchaseOrders, prStatusText } from "../lib/purchaseExport";
import { GST_CHOICES, calcGst, gstLabel } from "../lib/purchaseGst";
import GstInput from "./GstInput";
import ActualCostModal from "./ActualCost";
import { fmtMoney, todayStr, monthKey, daysInMonth, EXPENDITURE_CATEGORIES, PAYMENT_MODES, computeLaborCost, findDuplicateExpenditures } from "../lib/helpers";

const SUB_TABS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "investors", label: "Investors", icon: Landmark },
  { id: "expenditures", label: "Expenditures", icon: Wallet },
  { id: "invoices", label: "Invoices", icon: Receipt },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "profitability", label: "Order Profitability", icon: TrendingUp },
  { id: "loans", label: "Loans", icon: Banknote },
];

export default function Finance({ profile, initial }) {
  // Admin and Finance: everything. (Purchase Requests live in Inventory & Procurement, Advances in HR & Workforce.)
  const role = profile?.role;
  const fullAccess = ["admin", "finance"].includes(role);
  const allowed = fullAccess ? SUB_TABS.map((t) => t.id) : [];
  const limited = !fullAccess;
  const tabs = SUB_TABS.filter((t) => allowed.includes(t.id));
  const [sub, setSub] = useState(initial && allowed.includes(initial) ? initial : allowed[0] === "overview" ? "overview" : allowed[0]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold mb-1">Finance &amp; Accounts</h1>
        <p className="text-xs text-stone-500 mb-3">{limited ? "Business expenditures and employee advances." : "Invoices, payments, investor capital, expenditures, advances, loans and per-order profit & loss."}</p>
        <div className="mod-tabs" data-testid="mod-tabs">
          {tabs.map((t) => (
            <button key={t.id} type="button" onClick={() => setSub(t.id)} data-testid="mod-tab" aria-current={sub === t.id ? "page" : undefined} className={`mod-tab ${sub === t.id ? "mod-tab-active" : ""}`}>
              <SubIcon label={t.label} fallback={t.icon} size={46} active={sub === t.id} />
              <span className="mod-tab-label">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
      {sub === "overview" && <Overview />}
      {sub === "investors" && <Investors />}
      {sub === "expenditures" && <Expenditures />}
      {sub === "payments" && <Payments profile={profile} />}
      {sub === "profitability" && <OrderProfitability />}
      {sub === "loans" && <Loans />}
      {sub === "invoices" && fullAccess && <Invoices isAdmin={role === "admin"} />}
    </div>
  );
}

// ==================== OVERVIEW ====================
function Overview() {
  const [stats, setStats] = useState(null);

  const load = async () => {
    const [{ data: investments }, { data: expenditures }, { data: invoices }, { data: orderPayments }, { data: finance }, { data: loans }, { data: loanPayments }, { data: retailPaid }] = await Promise.all([
      supabase.from("investments").select("amount"),
      supabase.from("expenditures").select("amount, investor_id"),
      supabase.from("invoices").select("amount").neq("invoice_type", "proforma"),
      supabase.from("order_payments").select("amount"),
      supabase.from("order_finance").select("*"),
      supabase.from("loans").select("*"),
      supabase.from("loan_payments").select("loan_id, amount"),
      supabase.from("retail_invoices").select("total, paid_amount").eq("status", "Paid"), // table missing before migration_92 → null data, treated as 0
    ]);
    const totalCashInvestments = (investments || []).reduce((s, r) => s + Number(r.amount || 0), 0);
    const investorFundedExpenditure = (expenditures || []).filter((r) => r.investor_id).reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalExpenditure = (expenditures || []).reduce((s, r) => s + Number(r.amount || 0), 0);
    // Revenue = the full (gross) value of what's been invoiced. Advance
    // payments are a partial payment TOWARD that same amount, not extra
    // revenue on top of it — an invoice's amount already represents the
    // full order value, with the advance simply deducted to show what's
    // still owed (Balance Due).
    const retailReceived = (retailPaid || []).reduce((s, r) => s + Number(r.paid_amount ?? r.total ?? 0), 0);
    const totalRevenue = (invoices || []).reduce((s, r) => s + Number(r.amount || 0), 0) + retailReceived;
    const totalAdvancePending = (orderPayments || []).reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalOrderCosts = (finance || []).reduce(
      (s, r) => s + Number(r.raw_material_cost || 0) + Number(r.labor_cost || 0) + Number(r.overhead_cost || 0),
      0
    );
    const paidByLoan = {};
    (loanPayments || []).forEach((p) => (paidByLoan[p.loan_id] = (paidByLoan[p.loan_id] || 0) + Number(p.amount || 0)));
    const totalLoanOutstanding = (loans || []).reduce((s, l) => s + Math.max(0, Number(l.loan_amount || 0) - (paidByLoan[l.id] || 0)), 0);
    const monthlyLoanCommitment = (loans || []).reduce((s, l) => s + Number(l.emi_amount || 0), 0);

    setStats({
      // Total invested = cash contributions + purchases an investor funded directly.
      // Nothing here is subtracted for expenditure — investing and spending are
      // tracked separately, matching how an established, running business works.
      totalInvested: totalCashInvestments + investorFundedExpenditure,
      totalExpenditure,
      totalRevenue,
      retailReceived,
      totalAdvancePending,
      totalOrderCosts,
      totalLoanOutstanding,
      monthlyLoanCommitment,
    });
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("finance-overview")
      .on("postgres_changes", { event: "*", schema: "public" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  if (!stats) return <p className="text-sm text-stone-500">Loading…</p>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total invested" value={fmtMoney(stats.totalInvested)} icon={Landmark} sub="Includes investor-funded purchases" />
        <StatCard label="Total revenue (invoiced + retail)" value={fmtMoney(stats.totalRevenue)} icon={TrendingUp} tone="good" sub={stats.retailReceived ? `incl. ${fmtMoney(stats.retailReceived)} received from Retail` : undefined} />
        <StatCard label="Total expenditure" value={fmtMoney(stats.totalExpenditure)} icon={Wallet} />
        <StatCard label="Raw material + labor costs" value={fmtMoney(stats.totalOrderCosts)} />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <StatCard label="Loan outstanding" value={fmtMoney(stats.totalLoanOutstanding)} icon={Banknote} tone={stats.totalLoanOutstanding > 0 ? "warn" : "good"} />
        <StatCard label="Monthly EMI commitment" value={fmtMoney(stats.monthlyLoanCommitment)} icon={Banknote} />
        <StatCard label="Advance payments received" value={fmtMoney(stats.totalAdvancePending)} sub="Cash collected — see each invoice for balance due" />
      </div>
    </div>
  );
}

// ==================== INVESTORS ====================
function Investors() {
  const [investors, setInvestors] = useState([]);
  const [investmentsByInvestor, setInvestmentsByInvestor] = useState({});
  const [fundedExpByInvestor, setFundedExpByInvestor] = useState({});
  const [modal, setModal] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const [q, setQ] = useState("");
  const [biz, setBiz] = useState({ revenue: 0, expenditure: 0 });

  const load = async () => {
    const [{ data: inv }, { data: allInvestments }, { data: fundedExp }, { data: invRows }, { data: expRows }] = await Promise.all([
      supabase.from("investors").select("*").order("created_at", { ascending: true }),
      supabase.from("investments").select("*").order("invested_date", { ascending: false }),
      supabase.from("expenditures").select("*").not("investor_id", "is", null).order("expense_date", { ascending: false }),
      supabase.from("invoices").select("amount").neq("invoice_type", "proforma"),
      supabase.from("expenditures").select("amount"),
    ]);
    setBiz({
      revenue: (invRows || []).reduce((t, r) => t + Number(r.amount || 0), 0),
      expenditure: (expRows || []).reduce((t, r) => t + Number(r.amount || 0), 0),
    });
    setInvestors(inv || []);
    const byInvestor = {};
    (allInvestments || []).forEach((r) => {
      byInvestor[r.investor_id] = byInvestor[r.investor_id] || [];
      byInvestor[r.investor_id].push(r);
    });
    setInvestmentsByInvestor(byInvestor);
    const fundedBy = {};
    (fundedExp || []).forEach((r) => {
      fundedBy[r.investor_id] = fundedBy[r.investor_id] || [];
      fundedBy[r.investor_id].push(r);
    });
    setFundedExpByInvestor(fundedBy);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("investors-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "investors" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "investments" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "expenditures" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const saveInvestor = async (inv) => {
    if (inv.id) {
      const { id, ...rest } = inv;
      await supabase.from("investors").update(rest).eq("id", id);
    } else {
      const { id, ...rest } = inv;
      await supabase.from("investors").insert(rest);
    }
    setModal(null);
    load();
  };

  const removeInvestor = async (id) => {
    if (!confirm("Remove this investor? This also removes their investment history. Any expenditures funded by them will stay, just unlinked.")) return;
    await supabase.from("investors").delete().eq("id", id);
    load();
  };

  const cashTotal = Object.values(investmentsByInvestor).flat().reduce((s, r) => s + Number(r.amount || 0), 0);
  const fundedTotal = Object.values(fundedExpByInvestor).flat().reduce((s, r) => s + Number(r.amount || 0), 0);
  const totalInvested = cashTotal + fundedTotal;
  // each investor's share of the business = their money in / all money in. The business result (invoiced revenue minus
  // expenditure) is split in that same ratio; return % = their part of the result against what they put in.
  const net = biz.revenue - biz.expenditure;
  const perInvestor = investors.map((inv) => {
    const put = (investmentsByInvestor[inv.id] || []).reduce((t, r) => t + Number(r.amount || 0), 0) + (fundedExpByInvestor[inv.id] || []).reduce((t, r) => t + Number(r.amount || 0), 0);
    const sharePct = totalInvested > 0 ? (put / totalInvested) * 100 : 0;
    const part = totalInvested > 0 ? (net * put) / totalInvested : 0;
    return { inv, put, sharePct, part, retPct: put > 0 ? (part / put) * 100 : 0 };
  });
  const pct = (v) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-sm text-stone-500">
          Total invested: <span className="font-mono font-semibold text-stone-800">{fmtMoney(totalInvested)}</span>
          {fundedTotal > 0 && <span className="text-xs text-stone-400 ml-1">(incl. {fmtMoney(fundedTotal)} funded purchases)</span>}
        </span>
        <Btn onClick={() => setModal({})}>
          <Plus size={15} /> Add investor
        </Btn>
      </div>
      {investors.length > 0 && (
        <Card className="p-4" data-investor-summary>
          <div className="flex items-start justify-between flex-wrap gap-3 mb-3">
            <div>
              <h3 className="font-semibold text-sm">Investor share &amp; profit / loss</h3>
              <p className="text-xs text-stone-500">Share % = investor's money ÷ total invested. Business result = invoiced revenue (proforma excluded) − expenditure, split in the same ratio.</p>
            </div>
            <div className={`text-right rounded-lg px-3 py-1.5 ${net >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>
              <div className="text-[10px] uppercase tracking-wide">{net >= 0 ? "Business profit" : "Business loss"}</div>
              <div className="font-mono font-semibold">{fmtMoney(Math.abs(net))}{totalInvested > 0 && <span className="text-xs ml-1">({pct((net / totalInvested) * 100)} of capital)</span>}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase text-stone-500 border-b border-stone-200"><th className="py-1.5">Investor</th><th className="text-right">Invested</th><th className="text-right">Share</th><th className="text-right">Profit / loss</th><th className="text-right">Profit % / loss %</th></tr></thead>
              <tbody>
                {perInvestor.map(({ inv, put, sharePct, part, retPct }) => (
                  <tr key={inv.id} className="border-b border-stone-100">
                    <td className="py-1.5 font-medium">{inv.name}</td>
                    <td className="text-right font-mono">{fmtMoney(put)}</td>
                    <td className="text-right font-mono">
                      <span className="inline-flex items-center gap-1.5"><span className="hidden sm:inline-block w-16 h-1.5 rounded bg-stone-100 overflow-hidden"><span className="block h-full bg-indigo-500" style={{ width: `${Math.min(100, sharePct)}%` }} /></span>{sharePct.toFixed(1)}%</span>
                    </td>
                    <td className={`text-right font-mono ${part >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{part >= 0 ? "+" : "−"}{fmtMoney(Math.abs(part))}</td>
                    <td className={`text-right font-mono font-semibold ${retPct >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{retPct >= 0 ? "Profit " : "Loss "}{pct(Math.abs(retPct))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="text-xs text-stone-500"><td className="pt-1.5">Total</td><td className="text-right font-mono pt-1.5">{fmtMoney(totalInvested)}</td><td className="text-right font-mono pt-1.5">{totalInvested > 0 ? "100.0%" : "—"}</td><td className="text-right font-mono pt-1.5">{net >= 0 ? "+" : "−"}{fmtMoney(Math.abs(net))}</td><td></td></tr></tfoot>
            </table>
          </div>
          <p className="text-[11px] text-stone-400 mt-2">Revenue {fmtMoney(biz.revenue)} − expenditure {fmtMoney(biz.expenditure)}. If investors agreed a fixed profit-sharing ratio different from the money put in, tell me and I'll use that ratio instead.</p>
        </Card>
      )}
      <SearchBox value={q} onChange={setQ} placeholder="Search investor…" className="max-w-xl" />
      <div className="grid md:grid-cols-2 gap-3">
        {investors.filter((inv) => matchQ(q, inv)).map((inv) => {
          const cashEntries = investmentsByInvestor[inv.id] || [];
          const fundedEntries = fundedExpByInvestor[inv.id] || [];
          const cash = cashEntries.reduce((s, r) => s + Number(r.amount || 0), 0);
          const funded = fundedEntries.reduce((s, r) => s + Number(r.amount || 0), 0);
          const total = cash + funded;
          return (
            <Card key={inv.id} className="p-4">
              <div className="flex items-start justify-between gap-2 mb-1">
                <div>
                  <div className="font-semibold">{inv.name}</div>
                  <div className="text-xs text-stone-500">{inv.phone || "—"}{inv.email ? ` · ${inv.email}` : ""}</div>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => setModal(inv)} className="text-stone-400 hover:text-indigo-700 p-1"><Pencil size={14} /></button>
                  <button onClick={() => removeInvestor(inv.id)} className="text-stone-400 hover:text-rose-700 p-1"><Trash2 size={14} /></button>
                </div>
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <div className="text-xl font-mono font-semibold">{fmtMoney(total)}</div>
                {totalInvested > 0 && <span className="text-xs px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">{((total / totalInvested) * 100).toFixed(1)}% share</span>}
              </div>
              <div className="text-xs text-stone-400 mb-3">
                {cashEntries.length} cash investment{cashEntries.length === 1 ? "" : "s"}
                {funded > 0 && <> · {fmtMoney(funded)} funded purchases ({fundedEntries.length})</>}
              </div>
              <Btn variant="ghost" onClick={() => setHistoryFor(inv)}>View / add investments</Btn>
            </Card>
          );
        })}
        {investors.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm md:col-span-2">No investors added yet.</Card>}
      </div>
      {modal && <InvestorModal investor={modal} onClose={() => setModal(null)} onSave={saveInvestor} />}
      {historyFor && (
        <InvestmentHistoryModal
          investor={historyFor}
          entries={investmentsByInvestor[historyFor.id] || []}
          fundedEntries={fundedExpByInvestor[historyFor.id] || []}
          onClose={() => setHistoryFor(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function InvestorModal({ investor, onClose, onSave }) {
  const [f, setF] = useState({
    id: investor.id || null,
    name: investor.name || "",
    phone: investor.phone || "",
    email: investor.email || "",
    notes: investor.notes || "",
  });
  return (
    <Modal title={investor.id ? "Edit investor" : "Add investor"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!f.name) return; onSave(f); }}>
        <Field label="Investor name"><input required className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone"><input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email"><input type="email" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Notes"><textarea rows={2} className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit">Save</Btn>
        </div>
      </form>
    </Modal>
  );
}

function InvestmentHistoryModal({ investor, entries, fundedEntries, onClose, onChanged }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayStr());
  const [notes, setNotes] = useState("");

  const addEntry = async (e) => {
    e.preventDefault();
    if (!amount) return;
    await supabase.from("investments").insert({ investor_id: investor.id, amount: Number(amount), invested_date: date, notes: notes || null });
    setAmount("");
    setNotes("");
    onChanged();
  };

  const removeEntry = async (id) => {
    if (!confirm("Remove this investment entry?")) return;
    await supabase.from("investments").delete().eq("id", id);
    onChanged();
  };

  const cashTotal = entries.reduce((s, r) => s + Number(r.amount || 0), 0);
  const fundedTotal = (fundedEntries || []).reduce((s, r) => s + Number(r.amount || 0), 0);

  return (
    <Modal title={`${investor.name} — investments`} onClose={onClose}>
      <form onSubmit={addEntry} className="border border-stone-200 rounded-lg p-3 mb-4 space-y-2">
        <div className="text-xs font-semibold text-stone-600 uppercase mb-1">Add cash investment</div>
        <div className="grid grid-cols-2 gap-2">
          <input type="number" min="0" placeholder="Amount (₹)" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <input placeholder="Notes (optional)" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Btn type="submit" className="w-full justify-center">Add entry</Btn>
      </form>

      <div className="text-xs font-semibold text-stone-600 uppercase mb-1.5">Cash investments — total {fmtMoney(cashTotal)}</div>
      <div className="space-y-1.5 max-h-40 overflow-y-auto mb-4">
        {entries.map((r) => (
          <div key={r.id} className="flex items-center justify-between text-sm border-b border-stone-100 pb-1.5">
            <div>
              <span className="font-mono font-medium">{fmtMoney(r.amount)}</span>
              <div className="text-xs text-stone-400">{r.invested_date}{r.notes ? ` · ${r.notes}` : ""}</div>
            </div>
            <button onClick={() => removeEntry(r.id)} className="text-stone-400 hover:text-rose-700 p-1"><Trash2 size={13} /></button>
          </div>
        ))}
        {entries.length === 0 && <p className="text-xs text-stone-400">No cash investments logged yet.</p>}
      </div>

      <div className="text-xs font-semibold text-stone-600 uppercase mb-1.5">Purchases funded — total {fmtMoney(fundedTotal)}</div>
      <div className="space-y-1.5 max-h-40 overflow-y-auto">
        {(fundedEntries || []).map((r) => (
          <div key={r.id} className="text-sm border-b border-stone-100 pb-1.5">
            <span className="font-mono font-medium">{fmtMoney(r.amount)}</span>
            <div className="text-xs text-stone-400">{r.expense_date} · {r.category}{r.item ? ` — ${r.item}` : ""}</div>
          </div>
        ))}
        {(!fundedEntries || fundedEntries.length === 0) && (
          <p className="text-xs text-stone-400">No purchases attributed to this investor yet — link one from the Expenditures tab.</p>
        )}
      </div>

      <div className="flex justify-end mt-4">
        <Btn variant="ghost" onClick={onClose}>Close</Btn>
      </div>
    </Modal>
  );
}

// ==================== EXPENDITURES ====================
function Expenditures() {
  const [mk, setMk] = useState(monthKey());
  const [items, setItems] = useState([]);
  const [orders, setOrders] = useState([]);
  const [investors, setInvestors] = useState([]);
  const [modal, setModal] = useState(null);
  const [onlyDup, setOnlyDup] = useState(false);
  const [q, setQ] = useState("");
  const [pad, setPad] = useState([]); // entries just outside the month, used only for duplicate matching

  const load = async () => {
    const start = `${mk}-01`;
    const end = `${mk}-${String(daysInMonth(mk)).padStart(2, "0")}`;
    const shift = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const [{ data, error }, { data: ord }, { data: inv }, { data: edge }] = await Promise.all([
      supabase.from("expenditures").select("*").gte("expense_date", start).lte("expense_date", end).order("expense_date", { ascending: false }),
      supabase.from("orders").select("id, order_number, customer_name").order("order_date", { ascending: false }),
      supabase.rpc("investor_names"),
      supabase.from("expenditures").select("*").or(`and(expense_date.gte.${shift(start, -3)},expense_date.lt.${start}),and(expense_date.gt.${end},expense_date.lte.${shift(end, 3)})`),
    ]);
    if (error) console.error("Failed to load expenditures:", error.message);
    setPad(edge || []);
    setItems(data || []);
    setOrders(ord || []);
    setInvestors(inv || []);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("expenditures-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "expenditures" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mk]);

  const save = async (exp) => {
    if (exp.id) {
      const { id, ...rest } = exp;
      const { error } = await supabase.from("expenditures").update(rest).eq("id", id);
      if (error) { alert(error.message); return; }
    } else {
      const { id, ...rest } = exp;
      const { error } = await supabase.from("expenditures").insert(rest);
      if (error) { alert(error.message); return; }
    }
    setModal(null);
    load();
  };

  const remove = async (id) => {
    if (!confirm("Delete this expenditure entry?")) return;
    await supabase.from("expenditures").delete().eq("id", id);
    load();
  };

  const dups = findDuplicateExpenditures([...items, ...pad]);
  const dupItems = items.filter((r) => dups[r.id]);
  const shownItems = (onlyDup ? dupItems : items).filter((r) => matchQ(q, r, orders.find((o) => o.id === r.linked_order_id)?.order_number, orders.find((o) => o.id === r.linked_order_id)?.customer_name, investors.find((i) => i.id === r.investor_id)?.name));

  // Finance / Admin: this entry is correct, so it (and the entries it was matched with) stop being flagged.
  const markNotDuplicate = async (r) => {
    const ids = [r.id, ...(dups[r.id]?.with || [])];
    if (!window.confirm("Mark this as a genuine entry (not a duplicate)?\nThe matching entries will also stop being flagged.")) return;
    const { data: who } = await supabase.auth.getUser?.() || {};
    const { error } = await supabase
      .from("expenditures")
      .update({ dup_cleared_at: new Date().toISOString(), dup_cleared_by: who?.user?.email || null })
      .in("id", ids);
    if (error) alert(`Couldn't update:\n${error.message}`);
    load();
  };

  const orderLabel = (id) => {
    const o = orders.find((x) => x.id === id);
    return o ? `${o.order_number} — ${o.customer_name}` : "—";
  };
  const investorLabel = (id) => investors.find((x) => x.id === id)?.name || "—";

  const total = items.reduce((s, r) => s + Number(r.amount || 0), 0);
  const byCategory = {};
  items.forEach((r) => (byCategory[r.category] = (byCategory[r.category] || 0) + Number(r.amount || 0)));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <input type="month" value={mk} onChange={(e) => setMk(e.target.value)} className={inputCls + " w-auto"} />
        <Btn onClick={() => setModal({})}>
          <Plus size={15} /> Add expenditure
        </Btn>
      </div>

      {dupItems.length > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <span className="inline-flex items-center gap-2 font-medium"><AlertTriangle size={16} /> {dupItems.length} entr{dupItems.length === 1 ? "y looks" : "ies look"} like a duplicate — please review (red rows).</span>
          <button onClick={() => setOnlyDup(!onlyDup)} className="text-xs font-medium underline">{onlyDup ? "Show all entries" : "Show only these"}</button>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        <StatCard label="Total this month" value={fmtMoney(total)} />
        {EXPENDITURE_CATEGORIES.filter((c) => byCategory[c]).map((c) => (
          <StatCard key={c} label={c} value={fmtMoney(byCategory[c])} />
        ))}
      </div>

      <SearchBox value={q} onChange={setQ} placeholder="Search item, vendor, category, order, date, amount…" className="max-w-xl mb-3" />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-2.5">Date</th>
              <th className="text-left px-4 py-2.5">Category</th>
              <th className="text-left px-4 py-2.5">Item</th>
              <th className="text-left px-4 py-2.5">Vendor</th>
              <th className="text-left px-4 py-2.5">Order</th>
              <th className="text-left px-4 py-2.5">Funded by</th>
              <th className="text-right px-4 py-2.5">Amount</th>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {shownItems.map((r) => (
              <tr key={r.id} className={dups[r.id] ? "bg-rose-50 hover:bg-rose-100" : "hover:bg-stone-50"}>
                <td className="px-4 py-2.5 text-stone-500">
                  {r.expense_date}
                  {dups[r.id] && (
                    <div className="text-[10px] font-semibold text-rose-700 inline-flex items-center gap-1 mt-0.5">
                      <AlertTriangle size={10} /> {dups[r.id].level === "exact" ? "DUPLICATE" : "POSSIBLE DUPLICATE"}
                    </div>
                  )}
                  {r.dup_cleared_at && <div className="text-[10px] text-emerald-700 inline-flex items-center gap-1 mt-0.5" title={`Validated${r.dup_cleared_by ? ` by ${r.dup_cleared_by}` : ""}`}><ShieldCheck size={10} /> Verified</div>}
                </td>
                <td className="px-4 py-2.5">{r.category}</td>
                <td className="px-4 py-2.5">{r.item || "—"}</td>
                <td className="px-4 py-2.5 text-stone-500">{r.vendor || "—"}</td>
                <td className="px-4 py-2.5 text-stone-500">{r.linked_order_id ? orderLabel(r.linked_order_id) : <span className="text-stone-300">Other</span>}</td>
                <td className="px-4 py-2.5 text-stone-500">{r.investor_id ? investorLabel(r.investor_id) : <span className="text-stone-300">—</span>}</td>
                <td className="px-4 py-2.5 text-right font-mono">{fmtMoney(r.amount)}</td>
                <td className="px-4 py-2.5">
                  <div className="flex justify-end gap-1 items-center">
                    {dups[r.id] && (
                      <button onClick={() => markNotDuplicate(r)} className="text-[11px] font-medium text-emerald-700 border border-emerald-300 rounded-full px-2 py-0.5 hover:bg-emerald-50 whitespace-nowrap">
                        Not a duplicate
                      </button>
                    )}
                    {r.payroll_id ? (
                      <span className="text-[10px] text-stone-400 px-1" title="Posted from Payroll. Change it there.">from Payroll</span>
                    ) : (<>
                      <button onClick={() => setModal(r)} className="text-stone-400 hover:text-indigo-700 p-1"><Pencil size={14} /></button>
                      <button onClick={() => remove(r.id)} className="text-stone-400 hover:text-rose-700 p-1"><Trash2 size={14} /></button>
                    </>)}
                  </div>
                </td>
              </tr>
            ))}
            {shownItems.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-stone-400">{onlyDup ? "No duplicates to review." : "No expenditures logged this month."}</td></tr>}
          </tbody>
        </table>
      </Card>
      {modal && <ExpenditureModal exp={modal} orders={orders} investors={investors} onClose={() => setModal(null)} onSave={save} />}
    </div>
  );
}

function ExpenditureModal({ exp, orders, investors, onClose, onSave }) {
  const [f, setF] = useState({
    id: exp.id || null,
    category: exp.category || "Raw Material",
    item: exp.item || "",
    vendor: exp.vendor || "",
    amount: exp.amount || "",
    expense_date: exp.expense_date || todayStr(),
    notes: exp.notes || "",
    linked_order_id: exp.linked_order_id || "",
    investor_id: exp.investor_id || "",
  });
  return (
    <Modal title={exp.id ? "Edit expenditure" : "Add expenditure"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!f.amount) return; onSave({ ...f, amount: Number(f.amount) || 0, linked_order_id: f.linked_order_id || null, investor_id: f.investor_id || null }); }}>
        <Field label="Category">
          <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {EXPENDITURE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Item"><input className={inputCls} placeholder="e.g. Cotton fabric, Buttons, Sewing machine" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} /></Field>
        <Field label="Vendor / supplier"><input className={inputCls} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
        <Field label="Amount (₹)"><input type="number" min="0" required className={inputCls} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Date"><input type="date" className={inputCls} value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} /></Field>
        <Field label="Is this for a specific order?">
          <select className={inputCls} value={f.linked_order_id} onChange={(e) => setF({ ...f, linked_order_id: e.target.value })}>
            <option value="">Other (not tied to a specific order)</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>
            ))}
          </select>
        </Field>
        <Field label="Funded by an investor? (optional)">
          <select className={inputCls} value={f.investor_id} onChange={(e) => setF({ ...f, investor_id: e.target.value })}>
            <option value="">Not investor-funded</option>
            {investors.map((inv) => (
              <option key={inv.id} value={inv.id}>{inv.name}</option>
            ))}
          </select>
        </Field>
        <p className="text-xs text-stone-400 -mt-2 mb-3">If set, this amount counts toward that investor's total invested — nothing is deducted anywhere.</p>
        <Field label="Notes"><textarea rows={2} className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit">Save</Btn>
        </div>
      </form>
    </Modal>
  );
}

// ==================== ORDER PROFITABILITY ====================
function OrderProfitability() {
  const [oq, setOq] = useState("");
  const [orders, setOrders] = useState([]);
  const [financeByOrder, setFinanceByOrder] = useState({});
  const [revenueByOrder, setRevenueByOrder] = useState({});
  const [advanceByOrder, setAdvanceByOrder] = useState({});
  const [laborByOrder, setLaborByOrder] = useState({});
  const [employeesById, setEmployeesById] = useState({});
  const [materialByOrder, setMaterialByOrder] = useState({});
  const [commByOrder, setCommByOrder] = useState({}); // sales commission per order, split by where the money comes from
  const [usedByOrder, setUsedByOrder] = useState({}); // cost of what was actually used (fabric + trims at Inventory price + order expenses)
  const [costFor, setCostFor] = useState(null);

  const load = async () => {
    const [{ data: ord }, { data: finance }, { data: invoices }, { data: payments }, { data: labor }, { data: employees }, { data: linkedExpenditures }] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name, status").order("order_date", { ascending: false }),
      supabase.from("order_finance").select("*"),
      supabase.from("invoices").select("linked_order_id, amount, taxable_value").neq("invoice_type", "proforma").not("linked_order_id", "is", null),
      supabase.from("order_payments").select("order_id, amount"),
      fetchAll(() => supabase.from("order_labor").select("*").order("id")).then((d) => ({ data: d })), // more than 1000 rows would otherwise be cut off
      supabase.from("employees").select("id, base_salary"),
      supabase.from("expenditures").select("linked_order_id, amount").not("linked_order_id", "is", null).eq("category", "Raw Material"),
    ]);
    setOrders(ord || []);
    const { data: commRows } = await supabase.from("sales_commissions").select("order_id, amount, status, paid_from");
    const cb = {};
    (commRows || []).forEach((c) => {
      if (!c.order_id) return;
      const o = (cb[c.order_id] = cb[c.order_id] || { profit: 0, due: 0, company: 0, investor: 0 });
      const a = Number(c.amount || 0);
      if (c.status !== "Paid") o.due += a; // not paid yet: counted against the order's profit until it is paid
      else if (c.paid_from === "company") o.company += a;
      else if (c.paid_from === "investor") o.investor += a;
      else o.profit += a;
    });
    setCommByOrder(cb);
    const { data: used } = await supabase.rpc("orders_cost_summary"); // missing before migration_98 / not allowed → falls back to the old "as bought" figure
    const ub = {};
    (Array.isArray(used) ? used : []).forEach((u) => (ub[u.order_id] = u));
    setUsedByOrder(ub);
    const fin = {};
    (finance || []).forEach((r) => (fin[r.order_id] = r));
    setFinanceByOrder(fin);
    const rev = {};
    (invoices || []).forEach((i) => (rev[i.linked_order_id] = (rev[i.linked_order_id] || 0) + Number(i.taxable_value ?? i.amount ?? 0))); // before GST — GST collected is not income
    setRevenueByOrder(rev);
    const adv = {};
    (payments || []).forEach((p) => (adv[p.order_id] = (adv[p.order_id] || 0) + Number(p.amount || 0)));
    setAdvanceByOrder(adv);
    const laborByOrd = {};
    (labor || []).forEach((r) => {
      laborByOrd[r.order_id] = laborByOrd[r.order_id] || [];
      laborByOrd[r.order_id].push(r);
    });
    setLaborByOrder(laborByOrd);
    const empById = {};
    (employees || []).forEach((e) => (empById[e.id] = e));
    setEmployeesById(empById);
    const matByOrd = {};
    (linkedExpenditures || []).forEach((e) => (matByOrd[e.linked_order_id] = (matByOrd[e.linked_order_id] || 0) + Number(e.amount || 0)));
    setMaterialByOrder(matByOrd);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("order-finance-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "order_finance" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_payments" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_labor" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "expenditures" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "sales_commissions" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const updateFinance = async (orderId, patch) => {
    const existing = financeByOrder[orderId] || { approved_estimate: 0, raw_material_cost: 0, labor_cost: 0, overhead_cost: 0, manpower_count: 0, man_days: 0 };
    const next = { ...existing, ...patch, order_id: orderId };
    await supabase.from("order_finance").upsert(next, { onConflict: "order_id" });
    load();
  };

  const rows = orders.map((o) => {
    const fin = financeByOrder[o.id] || { raw_material_cost: 0, labor_cost: 0, overhead_cost: 0, manpower_count: 0, man_days: 0 };
    const laborRows = laborByOrder[o.id] || [];
    const u = usedByOrder[o.id];
    const rawLabor = laborRows.length > 0 ? computeLaborCost(laborRows, employeesById) : null;
    // labour = the same figure the Actual cost window shows (a person on several orders the same day is split between them)
    const rpcLabor = u && Number(u.manpower) > 0 ? Number(u.manpower) : null;
    const autoLabor = rpcLabor !== null ? { manpowerCount: rawLabor ? rawLabor.manpowerCount : new Set(laborRows.map((r) => r.employee_id)).size, manDays: rawLabor ? rawLabor.manDays : laborRows.length, laborCost: rpcLabor } : rawLabor;
    const laborCost = autoLabor ? autoLabor.laborCost : Number(fin.labor_cost || 0);
    const boughtMaterial = materialByOrder[o.id] || null; // Raw Material expenditures tagged to the order (what was bought)
    const usedMaterial = u ? Number(u.fabric) + Number(u.materials) + Number(u.other) : 0; // what was used, at Inventory prices
    const autoMaterial = usedMaterial > 0 ? usedMaterial : boughtMaterial;
    const materialBasis = usedMaterial > 0 ? "used" : boughtMaterial !== null ? "bought" : "manual";
    const unpriced = u ? Number(u.unpriced) : 0;
    const materialCost = autoMaterial !== null ? autoMaterial : Number(fin.raw_material_cost || 0);
    // Revenue is the invoice's full (gross) amount — advance payments are a
    // partial payment toward that same amount, shown as a deduction on the
    // invoice itself (Balance Due), not counted a second time here.
    const revenue = revenueByOrder[o.id] || 0;
    const advancePending = advanceByOrder[o.id] || 0;
    const comm = commByOrder[o.id] || { profit: 0, due: 0, company: 0, investor: 0 };
    const commFromProfit = comm.profit + comm.due + comm.company + comm.investor; // the whole sales commission of the order, whoever funded it, comes off the order's profit
    const totalCost = materialCost + laborCost + Number(fin.overhead_cost || 0) + commFromProfit;
    const profit = revenue - totalCost;
    const margin = revenue ? (profit / revenue) * 100 : null;
    return { order: o, fin, autoLabor, laborCost, autoMaterial, materialCost, materialBasis, boughtMaterial, unpriced, comm, commFromProfit, revenue, advancePending, totalCost, profit, margin };
  });
  const totals = rows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      cost: acc.cost + r.totalCost,
      profit: acc.profit + r.profit,
    }),
    { revenue: 0, cost: 0, profit: 0 }
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <StatCard label="Total revenue" value={fmtMoney(totals.revenue)} tone="good" />
        <StatCard label="Total cost" value={fmtMoney(totals.cost)} tone="warn" />
        <StatCard label="Total profit (after commission)" value={fmtMoney(totals.profit)} tone={totals.profit >= 0 ? "good" : "bad"} />
      </div>
      <SearchBox value={oq} onChange={setOq} placeholder="Search order no., customer, status…" className="max-w-xl" />
      <p className="text-xs text-stone-400">
        Revenue is each order's invoiced amount before GST (GST collected belongs to the government, not to the order's income;
        advance payments are part of the invoiced amount, see the Payments tab). Raw material cost is what the order actually
        <b>used</b> — fabric cut and trims issued at the Inventory price, plus expenses tagged to the order — so buying extra
        stock does not make an order look expensive; if nothing has been used yet it falls back to Raw Material expenditures
        tagged to the order. The salesperson's <b>commission</b> is always deducted, so the profit or loss shown is <b>after commission</b> (whether it is paid from order profit, company money, an investor, or is still to be paid). Labor cost, manpower and days
        auto-calculate from staff assignments logged in the Orders tab (people icon). Where nothing is logged, you can
        type the numbers in manually instead.
      </p>
      <div className="grid gap-3">
        {rows.filter(({ order }) => matchQ(oq, order.order_number, order.customer_name, order.status)).map(({ order, fin, autoLabor, laborCost, autoMaterial, materialCost, materialBasis, boughtMaterial, unpriced, comm, commFromProfit, revenue, advancePending, totalCost, profit, margin }) => (
          <Card key={order.id} className="p-4">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <div className="font-semibold text-sm flex items-center gap-2">{order.order_number} — {order.customer_name}
                <button onClick={() => setCostFor({ order, revenue, bought: { material: boughtMaterial ?? Number(fin.raw_material_cost || 0), labor: laborCost, overhead: Number(fin.overhead_cost || 0), total: (boughtMaterial ?? Number(fin.raw_material_cost || 0)) + laborCost + Number(fin.overhead_cost || 0) + commFromProfit } })} className="text-[11px] font-medium rounded-full px-2 py-0.5 bg-indigo-50 text-indigo-800 hover:bg-indigo-100">Actual cost</button>
              </div>
              <div className="text-sm">
                <span className="text-stone-500">Revenue (excl. GST) </span>
                <span className="font-mono">{fmtMoney(revenue)}</span>
                {advancePending > 0 && (
                  <span className="text-xs text-stone-400"> ({fmtMoney(advancePending)} advance received so far)</span>
                )}
                <span className="mx-2 text-stone-300">·</span>
                <span className="text-stone-500">{profit < 0 && totalCost > 0 ? "Loss" : "Profit"} after commission </span>
                {totalCost <= 0 && revenue > 0 ? (
                  <span className="text-amber-700 text-xs font-medium" data-testid="no-cost-note">not meaningful — no cost recorded yet</span>
                ) : (
                  <span className={`font-mono font-semibold ${profit >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    {fmtMoney(Math.abs(profit))}{profit < 0 ? " loss" : ""}{margin !== null && ` (${margin.toFixed(0)}%)`}
                  </span>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <Field label="Approved cost estimate (₹)">
                <input type="number" min="0" className={inputCls} defaultValue={fin.approved_estimate || ""} key={`ae-${order.id}-${fin.approved_estimate}`} placeholder="alerts if exceeded" onBlur={(e) => updateFinance(order.id, { approved_estimate: Number(e.target.value) || 0 })} />
              </Field>
              {autoMaterial !== null ? (
                <Field label={`Raw material (₹) — auto, ${materialBasis}`}>
                  <div className="text-sm font-mono py-2 text-stone-600">{fmtMoney(autoMaterial)}</div>
                  {unpriced > 0 && <div className="text-[10px] text-amber-700">{unpriced} line{unpriced === 1 ? "" : "s"} have no price — open Actual cost to fix</div>}
                </Field>
              ) : (
                <Field label="Raw material (₹)">
                  <input type="number" min="0" className={inputCls} defaultValue={fin.raw_material_cost} key={`rm-${order.id}-${fin.raw_material_cost}`} onBlur={(e) => updateFinance(order.id, { raw_material_cost: Number(e.target.value) || 0 })} />
                </Field>
              )}
              {autoLabor ? (
                <>
                  <Field label="Labor (₹) — auto">
                    <div className="text-sm font-mono py-2 text-stone-600">{fmtMoney(autoLabor.laborCost)}</div>
                  </Field>
                  <Field label="Overhead (₹)">
                    <input type="number" min="0" className={inputCls} defaultValue={fin.overhead_cost} key={`oh-${order.id}-${fin.overhead_cost}`} onBlur={(e) => updateFinance(order.id, { overhead_cost: Number(e.target.value) || 0 })} />
                  </Field>
                  <Field label="Manpower — auto">
                    <div className="text-sm font-mono py-2 text-stone-600">{autoLabor.manpowerCount}</div>
                  </Field>
                  <Field label="Man-days — auto">
                    <div className="text-sm font-mono py-2 text-stone-600">{autoLabor.manDays}</div>
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Labor (₹)">
                    <input type="number" min="0" className={inputCls} defaultValue={fin.labor_cost} key={`lc-${order.id}-${fin.labor_cost}`} onBlur={(e) => updateFinance(order.id, { labor_cost: Number(e.target.value) || 0 })} />
                  </Field>
                  <Field label="Overhead (₹)">
                    <input type="number" min="0" className={inputCls} defaultValue={fin.overhead_cost} key={`oh-${order.id}-${fin.overhead_cost}`} onBlur={(e) => updateFinance(order.id, { overhead_cost: Number(e.target.value) || 0 })} />
                  </Field>
                  <Field label="Manpower (people)">
                    <input type="number" min="0" className={inputCls} defaultValue={fin.manpower_count} key={`mp-${order.id}-${fin.manpower_count}`} onBlur={(e) => updateFinance(order.id, { manpower_count: Number(e.target.value) || 0 })} />
                  </Field>
                  <Field label="Days">
                    <input type="number" min="0" className={inputCls} defaultValue={fin.man_days} key={`md-${order.id}-${fin.man_days}`} onBlur={(e) => updateFinance(order.id, { man_days: Number(e.target.value) || 0 })} />
                  </Field>
                </>
              )}
            </div>
            <div className="text-xs text-stone-400 mt-2" data-testid="cost-breakdown">Total cost: <b className="text-stone-600">{fmtMoney(totalCost)}</b> = materials &amp; order expenses {fmtMoney(materialCost)} + labour {fmtMoney(laborCost)}{Number(fin.overhead_cost || 0) > 0 && <> + overhead {fmtMoney(Number(fin.overhead_cost))}</>}{commFromProfit > 0 && <> + sales commission {fmtMoney(commFromProfit)}</>}</div>
            {(comm.profit + comm.due + comm.company + comm.investor) > 0 && (
              <div className="text-xs mt-1 flex flex-wrap gap-x-4 gap-y-0.5" data-testid="order-commission">
                <span className="text-stone-500">Sales commission:</span>
                {comm.profit > 0 && <span>paid from order profit <b className="font-mono">{fmtMoney(comm.profit)}</b></span>}
                {comm.due > 0 && <span className="text-amber-700">to be paid (from profit) <b className="font-mono">{fmtMoney(comm.due)}</b></span>}
                {comm.company > 0 && <span className="text-indigo-700">paid from company money <b className="font-mono">{fmtMoney(comm.company)}</b></span>}
                {comm.investor > 0 && <span className="text-stone-600">paid by investor <b className="font-mono">{fmtMoney(comm.investor)}</b></span>}
              </div>
            )}
          </Card>
        ))}
        {rows.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">No orders yet.</Card>}
      </div>
      {costFor && <ActualCostModal order={costFor.order} revenue={costFor.revenue} bought={costFor.bought} onClose={() => setCostFor(null)} />}
    </div>
  );
}

// ==================== LOANS ====================
function Loans() {
  const [loans, setLoans] = useState([]);
  const [paymentsByLoan, setPaymentsByLoan] = useState({});
  const [modal, setModal] = useState(null);
  const [paymentLoan, setPaymentLoan] = useState(null);
  const [q, setQ] = useState("");

  const load = async () => {
    const [{ data: ln, error }, { data: payments }] = await Promise.all([
      supabase.from("loans").select("*").order("created_at", { ascending: true }),
      supabase.from("loan_payments").select("*").order("payment_date", { ascending: false }),
    ]);
    if (error) console.error("Failed to load loans:", error.message);
    setLoans(ln || []);
    const byLoan = {};
    (payments || []).forEach((p) => {
      byLoan[p.loan_id] = byLoan[p.loan_id] || [];
      byLoan[p.loan_id].push(p);
    });
    setPaymentsByLoan(byLoan);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("loans-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "loans" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "loan_payments" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const saveLoan = async (loan) => {
    if (loan.id) {
      const { id, ...rest } = loan;
      const { error } = await supabase.from("loans").update(rest).eq("id", id);
      if (error) { alert(`Couldn't save this loan:\n${error.message}`); return; }
    } else {
      const { id, ...rest } = loan;
      const { error } = await supabase.from("loans").insert(rest);
      if (error) { alert(`Couldn't save this loan:\n${error.message}`); return; }
    }
    setModal(null);
    load();
  };

  const removeLoan = async (id) => {
    if (!confirm("Remove this loan? This also removes its payment history.")) return;
    await supabase.from("loans").delete().eq("id", id);
    load();
  };

  const totalOutstanding = loans.reduce((s, l) => {
    const paid = (paymentsByLoan[l.id] || []).reduce((s2, p) => s2 + Number(p.amount || 0), 0);
    return s + Math.max(0, Number(l.loan_amount || 0) - paid);
  }, 0);
  const totalEmi = loans.reduce((s, l) => s + Number(l.emi_amount || 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Total outstanding" value={fmtMoney(totalOutstanding)} icon={Banknote} tone={totalOutstanding > 0 ? "warn" : "good"} />
        <StatCard label="Total monthly EMI" value={fmtMoney(totalEmi)} icon={Banknote} />
      </div>
      <div className="flex justify-end">
        <Btn onClick={() => setModal({})}>
          <Plus size={15} /> Add loan
        </Btn>
      </div>
      <SearchBox value={q} onChange={setQ} placeholder="Search loan, lender…" className="max-w-xl" />
      <div className="grid gap-3">
        {loans.filter((l) => matchQ(q, l)).map((l) => {
          const payments = paymentsByLoan[l.id] || [];
          const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
          const outstanding = Math.max(0, Number(l.loan_amount || 0) - paid);
          const pct = l.loan_amount ? Math.min(100, (paid / l.loan_amount) * 100) : 0;
          return (
            <Card key={l.id} className="p-4">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <div className="font-semibold">{l.lender}</div>
                  <div className="text-xs text-stone-500">
                    {fmtMoney(l.loan_amount)} loan
                    {l.interest_rate ? ` · ${l.interest_rate}% interest` : ""}
                    {l.emi_amount ? ` · EMI ${fmtMoney(l.emi_amount)}/mo` : ""}
                    {l.start_date ? ` · started ${l.start_date}` : ""}
                  </div>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => setModal(l)} className="text-stone-400 hover:text-indigo-700 p-1"><Pencil size={14} /></button>
                  <button onClick={() => removeLoan(l.id)} className="text-stone-400 hover:text-rose-700 p-1"><Trash2 size={14} /></button>
                </div>
              </div>
              <div className="flex justify-between text-xs text-stone-500 mb-1">
                <span>{fmtMoney(paid)} paid</span>
                <span>{fmtMoney(outstanding)} outstanding</span>
              </div>
              <div className="h-2 bg-stone-100 rounded-full overflow-hidden mb-3">
                <div className="h-full bg-indigo-700" style={{ width: `${pct}%` }} />
              </div>
              <Btn variant="ghost" onClick={() => setPaymentLoan(l)}>View / log payments</Btn>
            </Card>
          );
        })}
        {loans.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">No loans added yet.</Card>}
      </div>
      {modal && <LoanModal loan={modal} onClose={() => setModal(null)} onSave={saveLoan} />}
      {paymentLoan && (
        <LoanPaymentModal loan={paymentLoan} payments={paymentsByLoan[paymentLoan.id] || []} onClose={() => setPaymentLoan(null)} onChanged={load} />
      )}
    </div>
  );
}

function LoanModal({ loan, onClose, onSave }) {
  const [f, setF] = useState({
    id: loan.id || null,
    lender: loan.lender || "",
    loan_amount: loan.loan_amount || "",
    interest_rate: loan.interest_rate || "",
    emi_amount: loan.emi_amount || "",
    start_date: loan.start_date || todayStr(),
    tenure_months: loan.tenure_months || "",
    notes: loan.notes || "",
  });
  return (
    <Modal title={loan.id ? "Edit loan" : "Add loan"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!f.lender) return;
          onSave({
            ...f,
            loan_amount: Number(f.loan_amount) || 0,
            interest_rate: f.interest_rate === "" ? null : Number(f.interest_rate),
            emi_amount: Number(f.emi_amount) || 0,
            tenure_months: f.tenure_months === "" ? null : Number(f.tenure_months),
          });
        }}
      >
        <Field label="Lender / bank"><input required className={inputCls} value={f.lender} onChange={(e) => setF({ ...f, lender: e.target.value })} /></Field>
        <Field label="Loan amount (₹)"><input type="number" min="0" required className={inputCls} value={f.loan_amount} onChange={(e) => setF({ ...f, loan_amount: e.target.value })} /></Field>
        <Field label="Interest rate (% per year, optional)"><input type="number" min="0" step="0.01" className={inputCls} value={f.interest_rate} onChange={(e) => setF({ ...f, interest_rate: e.target.value })} /></Field>
        <Field label="Monthly EMI (₹)"><input type="number" min="0" className={inputCls} value={f.emi_amount} onChange={(e) => setF({ ...f, emi_amount: e.target.value })} /></Field>
        <Field label="Start date"><input type="date" className={inputCls} value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
        <Field label="Tenure (months, optional)"><input type="number" min="0" className={inputCls} value={f.tenure_months} onChange={(e) => setF({ ...f, tenure_months: e.target.value })} /></Field>
        <Field label="Notes"><textarea rows={2} className={inputCls} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit">Save</Btn>
        </div>
      </form>
    </Modal>
  );
}

function LoanPaymentModal({ loan, payments, onClose, onChanged }) {
  const [month, setMonth] = useState(monthKey());
  const [amount, setAmount] = useState(loan.emi_amount || "");
  const [date, setDate] = useState(todayStr());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const addPayment = async (e) => {
    e.preventDefault();
    if (!amount) return;
    setSaving(true);
    const { error } = await supabase
      .from("loan_payments")
      .upsert(
        { loan_id: loan.id, payment_month: month, amount: Number(amount), payment_date: date, notes: notes || null },
        { onConflict: "loan_id,payment_month" }
      );
    setSaving(false);
    if (error) { alert(`Couldn't save this payment:\n${error.message}`); return; }
    setNotes("");
    onChanged();
  };

  const removePayment = async (id) => {
    if (!confirm("Remove this payment entry?")) return;
    await supabase.from("loan_payments").delete().eq("id", id);
    onChanged();
  };

  return (
    <Modal title={`${loan.lender} — payments`} onClose={onClose}>
      <form onSubmit={addPayment} className="border border-stone-200 rounded-lg p-3 mb-4 space-y-2">
        <div className="text-xs font-semibold text-stone-600 uppercase mb-1">Log a monthly payment</div>
        <div className="grid grid-cols-2 gap-2">
          <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          <input type="number" min="0" placeholder="Amount (₹)" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        <input placeholder="Notes (optional)" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Btn type="submit" disabled={saving} className="w-full justify-center">{saving ? "Saving…" : "Save payment (updates if that month already has one)"}</Btn>
      </form>

      <div className="text-xs font-semibold text-stone-600 uppercase mb-1.5">History</div>
      <div className="space-y-1.5 max-h-56 overflow-y-auto">
        {payments.map((p) => (
          <div key={p.id} className="flex items-center justify-between text-sm border-b border-stone-100 pb-1.5">
            <div>
              <span className="font-mono font-medium">{fmtMoney(p.amount)}</span>
              <span className="text-xs text-stone-400"> · {p.payment_month}</span>
              <div className="text-xs text-stone-400">{p.payment_date}{p.notes ? ` · ${p.notes}` : ""}</div>
            </div>
            <button onClick={() => removePayment(p.id)} className="text-stone-400 hover:text-rose-700 p-1"><Trash2 size={13} /></button>
          </div>
        ))}
        {payments.length === 0 && <p className="text-xs text-stone-400">No payments logged yet.</p>}
      </div>

      <div className="flex justify-end mt-4">
        <Btn variant="ghost" onClick={onClose}>Close</Btn>
      </div>
    </Modal>
  );
}

// ==================== PAYMENTS ====================
function Payments({ profile }) {
  const [orders, setOrders] = useState([]);
  const [paymentsByOrder, setPaymentsByOrder] = useState({});
  const [invoicedByOrder, setInvoicedByOrder] = useState({});
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [q, setQ] = useState("");
  const [payRows, setPayRows] = useState([]);
  const df = useDateFilter("date-desc");

  const load = async () => {
    const [{ data: ord }, { data: pay }, { data: inv }] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name, status, due_date").order("order_date", { ascending: false }),
      supabase.from("order_payments").select("order_id, amount, payment_date, mode, created_at"),
      supabase.from("invoices").select("linked_order_id, amount").neq("invoice_type", "proforma").not("linked_order_id", "is", null),
    ]);
    const invd = {};
    (inv || []).forEach((i) => (invd[i.linked_order_id] = (invd[i.linked_order_id] || 0) + Number(i.amount || 0)));
    setInvoicedByOrder(invd);
    setOrders(ord || []);
    const totals = {};
    (pay || []).forEach((p) => (totals[p.order_id] = (totals[p.order_id] || 0) + Number(p.amount || 0)));
    setPaymentsByOrder(totals);
    setPayRows(pay || []);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("finance-payments-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "order_payments" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const grandTotal = Object.values(paymentsByOrder).reduce((s, v) => s + v, 0);
  // payments received inside the chosen month / range, sorted
  const orderOf = Object.fromEntries(orders.map((o) => [o.id, o]));
  const periodPays = payRows.filter((p) => df.inPeriod(p.payment_date)).sort((a, b) => {
    const [k, dir] = df.sort.split("-");
    const x = k === "amount" ? Number(a.amount || 0) - Number(b.amount || 0) : String(a.payment_date || "").localeCompare(String(b.payment_date || "")) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
    return dir === "asc" ? x : -x;
  });
  const periodTotal = periodPays.reduce((t, p) => t + Number(p.amount || 0), 0);
  const paidOrderIds = new Set(periodPays.map((p) => p.order_id));

  return (
    <div className="space-y-4">
      <StatCard label="Total advance/payments received (all orders)" value={fmtMoney(grandTotal)} icon={CreditCard} tone="good" />
      <DateFilterBar f={df} tid="pay-df" dateLabel="Payment date"
        sortOptions={[["date-desc", "Date: newest first"], ["date-asc", "Date: oldest first"], ["amount-desc", "Amount: high to low"], ["amount-asc", "Amount: low to high"]]}
        count={`${periodPays.length} payments · ${fmtMoney(periodTotal)}${df.active ? ` · ${df.label}` : ""}`} />
      {df.active && (
        <Card className="overflow-x-auto" data-testid="pay-period">
          <div className="px-4 py-2.5 border-b border-stone-100 text-sm font-semibold">Payments received — {df.label} <span className="font-mono text-emerald-700 ml-2">{fmtMoney(periodTotal)}</span></div>
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-stone-500 text-xs uppercase"><tr><th className="text-left px-4 py-2">Date</th><th className="text-left px-4 py-2">Order</th><th className="text-left px-4 py-2">Mode</th><th className="text-right px-4 py-2">Amount</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {periodPays.map((p, i) => (
                <tr key={p.id || i} data-testid="pay-period-row"><td className="px-4 py-2 text-stone-600">{p.payment_date || "—"}</td><td className="px-4 py-2">{orderOf[p.order_id] ? `${orderOf[p.order_id].order_number} — ${orderOf[p.order_id].customer_name}` : "—"}</td><td className="px-4 py-2 text-stone-500">{p.mode || "—"}</td><td className="px-4 py-2 text-right font-mono">{fmtMoney(p.amount)}</td></tr>
              ))}
              {periodPays.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-stone-400">No payments received in this period.</td></tr>}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-stone-400">
        Log advance and milestone payments received directly against an order here. This moved from the Orders tab since
        Orders is now also open to Production Manager, General Manager and Team Lead — payment amounts stay restricted to Finance.
      </p>
      <SearchBox value={q} onChange={setQ} placeholder="Search order no., customer, status…" className="max-w-xl mb-3" />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-2.5">Order</th>
              <th className="text-left px-4 py-2.5">Status</th>
              <th className="text-left px-4 py-2.5">Due date</th>
              <th className="text-right px-4 py-2.5">Invoiced</th>
              <th className="text-right px-4 py-2.5">Received so far</th>
              <th className="text-right px-4 py-2.5">Balance</th>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {orders.filter((o) => (!df.active || paidOrderIds.has(o.id)) && matchQ(q, o.order_number, o.customer_name, o.status, o.payment_status, o.payment_due_date)).map((o) => {
              const invoiced = invoicedByOrder[o.id] || 0;
              const received = paymentsByOrder[o.id] || 0;
              const balance = invoiced - received;
              return (
              <tr key={o.id} className="hover:bg-stone-50">
                <td className="px-4 py-2.5 font-medium">{o.order_number} — {o.customer_name}</td>
                <td className="px-4 py-2.5 text-stone-500">{o.status}</td>
                <td className="px-4 py-2.5 text-stone-500">{o.due_date || "—"}</td>
                <td className="px-4 py-2.5 text-right font-mono text-stone-500">{invoiced ? fmtMoney(invoiced) : "—"}</td>
                <td className="px-4 py-2.5 text-right font-mono">{fmtMoney(received)}</td>
                <td className={`px-4 py-2.5 text-right font-mono font-semibold ${!invoiced ? "text-stone-300" : balance <= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                  {!invoiced ? "—" : balance <= 0 ? "Paid in full" : fmtMoney(balance)}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Btn variant="ghost" onClick={() => setPaymentOrder({ ...o, invoiced })}>Log / view</Btn>
                </td>
              </tr>
              );
            })}
            {orders.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-stone-400">No orders yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      {paymentOrder && <PaymentModal order={paymentOrder} profile={profile} onClose={() => setPaymentOrder(null)} onChanged={load} />}
    </div>
  );
}

function PaymentModal({ order, profile, onClose, onChanged }) {
  const [payments, setPayments] = useState([]);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayStr());
  const [mode, setMode] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await supabase.from("order_payments").select("*").eq("order_id", order.id).order("payment_date", { ascending: false });
    setPayments(data || []);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  const total = payments.reduce((s, p) => s + Number(p.amount || 0), 0);

  const addPayment = async (e) => {
    e.preventDefault();
    if (!amount) return;
    setSaving(true);
    const { error } = await supabase.from("order_payments").insert({
      order_id: order.id,
      amount: Number(amount),
      payment_date: date,
      mode,
      notes: notes || null,
      updated_by: profile?.name || null,
    });
    setSaving(false);
    if (error) { alert(`Couldn't save this payment:\n${error.message}`); return; }
    setAmount("");
    setNotes("");
    load();
    onChanged();
  };

  const removePayment = async (id) => {
    if (!confirm("Remove this payment entry?")) return;
    await supabase.from("order_payments").delete().eq("id", id);
    load();
    onChanged();
  };

  return (
    <Modal title={`Advance / payments — ${order.order_number}`} onClose={onClose}>
      <div className={`grid ${order.invoiced ? "grid-cols-3" : "grid-cols-1"} gap-2 mb-4 text-center`}>
        {order.invoiced > 0 && (
          <div className="bg-stone-50 rounded-lg p-3">
            <div className="text-lg font-mono font-semibold">{fmtMoney(order.invoiced)}</div>
            <div className="text-[11px] text-stone-500">Invoice total</div>
          </div>
        )}
        <div className="bg-stone-50 rounded-lg p-3">
          <div className="text-lg font-mono font-semibold">{fmtMoney(total)}</div>
          <div className="text-[11px] text-stone-500">Received so far</div>
        </div>
        {order.invoiced > 0 && (
          <div className={`rounded-lg p-3 ${order.invoiced - total <= 0 ? "bg-emerald-50" : "bg-rose-50"}`}>
            <div className={`text-lg font-mono font-semibold ${order.invoiced - total <= 0 ? "text-emerald-700" : "text-rose-700"}`}>{order.invoiced - total <= 0 ? "Paid" : fmtMoney(order.invoiced - total)}</div>
            <div className="text-[11px] text-stone-500">{order.invoiced - total <= 0 ? "Invoice fully paid" : "Balance to receive"}</div>
          </div>
        )}
      </div>

      <form onSubmit={addPayment} className="border border-stone-200 rounded-lg p-3 mb-4 space-y-2">
        <div className="text-xs font-semibold text-stone-600 uppercase mb-1">Log a payment received</div>
        <div className="grid grid-cols-2 gap-2">
          <input type="number" min="0" placeholder="Amount (₹)" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}>
          {PAYMENT_MODES.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input placeholder="Notes (optional)" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Btn type="submit" disabled={saving} className="w-full justify-center">
          {saving ? "Saving…" : "Add payment"}
        </Btn>
      </form>

      <div className="text-xs font-semibold text-stone-600 uppercase mb-1.5">History</div>
      <div className="space-y-1.5 max-h-56 overflow-y-auto">
        {payments.map((p) => (
          <div key={p.id} className="flex items-center justify-between text-sm border-b border-stone-100 pb-1.5">
            <div>
              <span className="font-mono font-medium">{fmtMoney(p.amount)}</span>
              <span className="text-xs text-stone-400"> · {p.mode}</span>
              <div className="text-xs text-stone-400">{p.payment_date}{p.notes ? ` · ${p.notes}` : ""}</div>
            </div>
            <button onClick={() => removePayment(p.id)} className="text-stone-400 hover:text-rose-700 p-1">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        {payments.length === 0 && <p className="text-xs text-stone-400">No payments logged yet.</p>}
      </div>

      <div className="flex justify-end mt-4">
        <Btn variant="ghost" onClick={onClose}>
          Close
        </Btn>
      </div>
    </Modal>
  );
}


// ==================== PURCHASE REQUESTS ====================
const isMeterUnit = (u) => /^(m|mtr|mtrs|meter|meters|metre|metres)$/i.test(String(u || "").trim());
// the full description of what is being bought, taken from the request itself
export const specText = (r) => {
  const sp = r?.spec || {};
  if (r?.category === "Fabric") return [sp.fabric_type, sp.color, sp.weight_gsm ? `${sp.weight_gsm} GSM` : ""].filter(Boolean).join(" · ");
  if (r?.category === "Collar & Cuffs" || (r?.category === "Accessories" && sp.kind)) return [sp.kind === "both" ? "Collar + cuff sets" : sp.kind === "cuff" ? "Cuffs" : "Collars", sp.size ? `size ${sp.size}` : "", sp.color, sp.tipping_type && sp.tipping_type !== "none" ? `${sp.tipping_type} tipping ${[sp.tip1, sp.tip2].filter(Boolean).join(" / ")}` : "no tipping"].filter(Boolean).join(" · ");
  if (r?.category === "Accessories") return [sp.inv_category, r.item, r.size].filter(Boolean).join(" · ");
  if (r?.category === "Machine") return [sp.model === "OTHER" ? sp.model_other : sp.model, sp.machine_type].filter(Boolean).join(" · ");
  if (r?.category === "Spare Parts") return sp.part_name || "";
  return "";
};
const PR_CATEGORIES = ["Fabric", "Machine", "Spare Parts", "Accessories", "Collar & Cuffs", "Other"];
const isCollarCuff = (row) => row.category === "Collar & Cuffs" || (row.category === "Accessories" && /collar|cuff/i.test(row.item || "")); // goes to the Collar & Cuffs module, not Thread / Elastic / Accessories
const dmyLong = (v) => { if (!v) return "—"; if (Number.isNaN(Date.parse(v))) return String(v); const d = String(v).length > 10 ? new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : String(v); const [y, m, dd] = d.split("-"); return `${dd} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]} ${y}`; };
export const prNo = (r) => (r?.request_no ? `PR-${String(r.request_no).padStart(4, "0")}` : "PR-—");
const PR_STATUS_COLORS = {
  Pending: "bg-amber-100 text-amber-800",
  Approved: "bg-emerald-100 text-emerald-800",
  Rejected: "bg-rose-100 text-rose-800",
};

export function PurchaseRequests({ profile }) {
  const role = profile?.role;
  const isGM = role === "gm";
  const isAdminish = ["admin", "hr"].includes(role);
  const isFinanceRole = role === "finance";
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [orders, setOrders] = useState([]);
  const [investors, setInvestors] = useState([]);
  const [filter, setFilter] = useState("Pending");
  const [modal, setModal] = useState(false);
  const [stage, setStage] = useState(null); // { kind: "payment"|"invoice"|"dispatch"|"receive", row }
  const [openId, setOpenId] = useState(null); // the request shown in the View Details popup (phones / narrow screens)
  const [selId, setSelId] = useState(null); // the request shown in the side panel (wide screens)
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(min-width: 1024px)").matches);
  const [expBusy, setExpBusy] = useState("");
  const [fix, setFix] = useState(null);
  const [dMode, setDMode] = useState("all"); // all | month | range
  const [dMonth, setDMonth] = useState(new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7));
  const [dFrom, setDFrom] = useState("");
  const [dTo, setDTo] = useState("");
  const [sortBy, setSortBy] = useState("date-desc");
  const canFix = ["admin", "gm", "pm"].includes(role);
  // received fabric whose Inventory posting added nothing (the old form posted 0 kg / 0 m)
  const broken = rows.filter((r) => r.category === "Fabric" && r.received_at && (!r.inventory_posted || /\+\s*0\s*kg\s*\/\s*0\s*m/i.test(r.inventory_posted)));
  useEffect(() => {
    const mq = window.matchMedia?.("(min-width: 1024px)"); if (!mq) return;
    const f = () => setWide(mq.matches); mq.addEventListener?.("change", f); return () => mq.removeEventListener?.("change", f);
  }, []);

  const load = async () => {
    const [{ data: pr, error }, { data: ord }, { data: inv }] = await Promise.all([
      supabase.from("purchase_requests").select("*").order("created_at", { ascending: false }),
      supabase.from("orders").select("id, order_number, customer_name").order("order_date", { ascending: false }),
      supabase.rpc("investor_names"),
    ]);
    if (error) console.error("Failed to load purchase requests:", error.message);
    setRows(pr || []);
    setOrders(ord || []);
    setInvestors(inv || []);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("purchase-requests-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "purchase_requests" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  const orderLabel = (id) => {
    const o = orders.find((x) => x.id === id);
    return o ? `${o.order_number} — ${o.customer_name}` : "Not tied to an order";
  };
  const investorLabel = (id) => investors.find((x) => x.id === id)?.name || "Not investor-funded";

  const approve = async (r) => {
    const { data, error } = await supabase.rpc("approve_purchase_request", { p_id: r.id });
    if (error || data?.ok === false) alert(error?.message || data?.error);
    load();
  };
  const reject = async (r) => {
    const reason = window.prompt("Reason for rejecting (optional):");
    if (reason === null) return;
    const { data, error } = await supabase.rpc("reject_purchase_request", { p_id: r.id, p_reason: reason || null });
    if (error || data?.ok === false) alert(error?.message || data?.error);
    load();
  };
  const remove = async (r) => {
    if (!window.confirm("Delete this request?")) return;
    const { error } = await supabase.from("purchase_requests").delete().eq("id", r.id);
    if (error) alert(error.message);
    load();
  };

  const inTransit = (r) => r.status === "Approved" && !r.received_at;
  const openRow = !wide ? rows.find((r) => r.id === openId) : null;
  // date filter (by the day the request was created, India time) + sort order
  const istDay = (v) => (v ? new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : "");
  const dated = rows.filter((r) => {
    const d = istDay(r.created_at);
    if (dMode === "month") return !dMonth || d.slice(0, 7) === dMonth;
    if (dMode === "range") return (!dFrom || d >= dFrom) && (!dTo || d <= dTo);
    return true;
  }).sort((a, b) => {
    const t = (r) => new Date(r.created_at || 0).getTime();
    const [k, dir] = sortBy.split("-");
    const x = k === "amount" ? Number(a.amount || 0) - Number(b.amount || 0) : t(a) - t(b);
    return dir === "asc" ? x : -x;
  });
  const shown = dated.filter((r) =>
    (filter === "All" ? true : filter === "Awaiting delivery" ? inTransit(r) : filter === "Received" ? !!r.received_at : r.status === filter) && matchQ(q, r, orderLabel(r.order_id), prNo(r))
  );
  const selRow = shown.find((r) => r.id === selId) || shown[0] || null;
  const countFor = (f) => (f === "Awaiting delivery" ? dated.filter(inTransit).length : f === "Received" ? dated.filter((r) => r.received_at).length : dated.filter((r) => r.status === f).length);
  const openInvoice = async (r) => {
    const { data, error } = await supabase.storage.from("bills").createSignedUrl(r.invoice_path, 300);
    if (error) return alert(error.message);
    window.open(data.signedUrl, "_blank");
  };

  const renderDetail = (r) => {
      // approval chain: General Manager -> Finance -> Admin
      const canGm = isGM && !r.gm_approved_at;
      const canFin = isFinanceRole && !!r.gm_approved_at && !r.finance_approved_at;
      const canAdmin = role === "admin" ? r.status === "Pending" : isAdminish && !!r.finance_approved_at && !r.admin_approved_at; // the Admin can approve at any stage
      const canReject = (isGM || isFinanceRole || isAdminish) && r.status === "Pending";
      const canDelete = r.status === "Pending" && (role === "admin" || r.requested_by === profile?.id);
    return (
      <div data-testid="pr-detail">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-mono text-stone-500">{prNo(r)} · {r.category}{r.size ? ` · Size ${r.size}` : ""}</div>
            <div className="text-lg font-semibold leading-tight text-stone-900">{r.item}</div>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${PR_STATUS_COLORS[r.status]}`}>{prStatusText(r)}</span>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 mt-3 text-sm" data-testid="pr-facts">
          {[...(specText(r) ? [["Specification", specText(r)]] : []), ["Quantity", r.quantity ? `${r.quantity}${r.unit ? ` ${r.unit}` : ""}` : "—"], ...(r.gst_percent !== null && r.gst_percent !== undefined ? [["Amount before GST", `₹${Number(r.base_amount ?? Number(r.amount) - Number(r.gst_amount || 0)).toLocaleString("en-IN")}`], [`GST ${gstLabel(r)}`, `₹${Number(r.gst_amount || 0).toLocaleString("en-IN")}`], ["Total payable", `₹${Number(r.amount).toLocaleString("en-IN")}`]] : [["Amount", `₹${Number(r.amount).toLocaleString("en-IN")}`]]), ["Vendor", r.vendor ? `${r.vendor}${r.vendor_gstin ? ` · GSTIN ${r.vendor_gstin}` : ""}` : "—"], ["Order", r.order_id ? orderLabel(r.order_id) : "Not tied to an order"], ["Funded by", investorLabel(r.investor_id)], ["Requested by", `${r.requested_by_name || "—"} · ${dmyLong(r.created_at)}`]].map(([k, v]) => (
            <div key={k} className="py-2 border-b border-stone-100 min-w-0"><dt className="text-[11px] text-stone-500">{k}</dt><dd className="font-medium break-words">{v}</dd></div>
          ))}
        </dl>
        {r.notes && <div className="text-xs text-stone-600 mt-2 bg-stone-50 rounded-lg px-3 py-2">{r.notes}</div>}
        {r.status === "Rejected" && <div className="text-xs text-rose-700 mt-2 bg-rose-50 rounded-lg px-3 py-2">Rejected by {r.rejected_by}{r.reject_reason ? `: ${r.reject_reason}` : ""}</div>}

        <div className="text-[11px] uppercase tracking-wide text-stone-500 mt-4 mb-1.5">Approval</div>
        <div className="grid grid-cols-3 gap-2 text-xs" data-testid="pr-approval">
          {[["General Manager", r.gm_approved_at, r.gm_approved_by, "Pending"], ["Finance", r.finance_approved_at, r.finance_approved_by, r.gm_approved_at ? "Pending" : "After GM"], ["Admin", r.admin_approved_at, r.admin_approved_by, r.finance_approved_at ? "Pending" : "After Finance"]].map(([t, at, by, wait]) => (
            <div key={t} className={`rounded-lg border px-2.5 py-2 ${at ? "border-emerald-300 bg-emerald-50/60 text-emerald-800" : "border-stone-200 bg-stone-50 text-stone-500"}`}>
              <div className="font-semibold flex items-center gap-1">{at ? <Check size={12} /> : null}{t}</div>
              <div className="break-words">{at ? <>{by || "Approved"}<span className="block text-[11px] opacity-80">{dmyLong(at)}</span></> : wait}</div>
            </div>
          ))}
        </div>
        {r.status === "Approved" && <div className="text-xs text-emerald-700 mt-1.5">Added to expenditures</div>}

        {r.status === "Approved" && (
          <div className="mt-3 border-t border-stone-100 pt-3">
            <div className="text-[11px] uppercase tracking-wide text-stone-500 mb-1.5">After approval</div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 text-xs">
              <FulfilStep done={!!r.paid_at} icon={Banknote} title="Payment to vendor">
                {r.paid_at ? `₹${Number(r.paid_amount || 0).toLocaleString("en-IN")} · ${r.payment_mode} · ${dmyLong(r.paid_at)}${r.payment_ref ? ` · Ref ${r.payment_ref}` : ""}` : "Not paid yet"}
              </FulfilStep>
              <FulfilStep done={!!r.invoice_number} icon={FileText} title="Vendor invoice">
                {r.invoice_number ? (
                  <>
                    #{r.invoice_number}{r.invoice_amount != null ? ` · ₹${Number(r.invoice_amount).toLocaleString("en-IN")}` : ""}
                    {r.invoice_path && <button onClick={() => openInvoice(r)} className="block text-indigo-700 hover:underline">View file</button>}
                  </>
                ) : "Awaiting invoice"}
              </FulfilStep>
              <FulfilStep done={!!r.transporter} icon={Truck} title="Dispatch / transport">
                {r.transporter ? (
                  <>
                    {r.transporter}{r.tracking_number ? ` · ${r.tracking_number}` : ""}
                    <span className="block text-stone-400">
                      {r.dispatch_date ? `Sent ${dmyLong(r.dispatch_date)}` : ""}{r.expected_arrival ? ` · ETA ${dmyLong(r.expected_arrival)}` : ""}
                    </span>
                    {r.tracking_number && (
                      <a className="text-indigo-700 hover:underline" target="_blank" rel="noreferrer"
                        href={`https://www.google.com/search?q=${encodeURIComponent(`${r.transporter} tracking ${r.tracking_number}`)}`}>Track shipment</a>
                    )}
                  </>
                ) : "Not dispatched yet"}
              </FulfilStep>
              <FulfilStep done={!!r.received_at} icon={PackageCheck} title="Received at factory">
                {r.received_at ? `${dmyLong(r.received_at)} · by ${r.received_by}${r.received_qty != null ? ` · qty ${r.received_qty}` : ""}${r.inventory_posted ? ` · ${r.inventory_posted}` : ""}` : "Not received yet"}
              </FulfilStep>
            </div>
            {!r.received_at && !isFinanceRole && (
              <div className="flex gap-2 mt-3 flex-wrap">
                {isAdminish && <Btn variant="ghost" onClick={() => setStage({ kind: "payment", row: r })}><Banknote size={13} /> {r.paid_at ? "Edit payment" : "Record payment"}</Btn>}
                <Btn variant="ghost" onClick={() => setStage({ kind: "invoice", row: r })}><FileText size={13} /> {r.invoice_number ? "Edit invoice" : "Add vendor invoice"}</Btn>
                <Btn variant="ghost" onClick={() => setStage({ kind: "dispatch", row: r })}><Truck size={13} /> {r.transporter ? "Edit dispatch" : "Add dispatch / tracking"}</Btn>
                <Btn onClick={() => setStage({ kind: "receive", row: r })}><PackageCheck size={13} /> Goods received → Inventory</Btn>
              </div>
            )}
          </div>
        )}

        {r.status === "Pending" && (canGm || canFin || canAdmin || canReject || canDelete) && (
          <div className="flex gap-2 mt-3 flex-wrap">
            {(canGm || canFin || canAdmin) && <Btn onClick={() => approve(r)}><Check size={13} /> Approve{canGm ? " as GM" : canFin ? " as Finance" : " as Admin"}</Btn>}
            {canReject && <Btn variant="ghost" onClick={() => reject(r)}><X size={13} /> Reject</Btn>}
            {canDelete && <Btn variant="ghost" onClick={() => remove(r)}><Trash2 size={13} /> Delete</Btn>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-xs text-stone-500 max-w-xl">
          Approval goes in order: <b>General Manager</b> → <b>Finance</b> → <b>Admin</b>. Once all three approve, the amount is added to Expenditures against the selected order and investor. After that: record payment → vendor invoice → dispatch/tracking → goods received, which adds the stock to Inventory.
        </p>
        {!isFinanceRole && <Btn onClick={() => setModal(true)}><Plus size={15} /> New purchase request</Btn>}
      </div>

      <div className="flex items-end gap-3 flex-wrap rounded-xl border border-stone-200 bg-white px-3 py-2.5" data-testid="pr-datefilter">
        <label className="text-[11px] text-stone-500 flex flex-col gap-1">Created
          <select className={`${inputCls} !py-1.5 !text-sm`} value={dMode} onChange={(e) => { setDMode(e.target.value); setSelId(null); }} data-testid="pr-dmode">
            <option value="all">All dates</option><option value="month">A month</option><option value="range">Date range</option>
          </select>
        </label>
        {dMode === "month" && (
          <label className="text-[11px] text-stone-500 flex flex-col gap-1">Month
            <input type="month" className={`${inputCls} !py-1.5 !text-sm`} value={dMonth} onChange={(e) => { setDMonth(e.target.value); setSelId(null); }} data-testid="pr-dmonth" />
          </label>
        )}
        {dMode === "range" && (<>
          <label className="text-[11px] text-stone-500 flex flex-col gap-1">From
            <input type="date" className={`${inputCls} !py-1.5 !text-sm`} value={dFrom} max={dTo || undefined} onChange={(e) => { setDFrom(e.target.value); setSelId(null); }} data-testid="pr-dfrom" />
          </label>
          <label className="text-[11px] text-stone-500 flex flex-col gap-1">To
            <input type="date" className={`${inputCls} !py-1.5 !text-sm`} value={dTo} min={dFrom || undefined} onChange={(e) => { setDTo(e.target.value); setSelId(null); }} data-testid="pr-dto" />
          </label>
        </>)}
        <label className="text-[11px] text-stone-500 flex flex-col gap-1">Sort
          <select className={`${inputCls} !py-1.5 !text-sm`} value={sortBy} onChange={(e) => setSortBy(e.target.value)} data-testid="pr-sort">
            <option value="date-desc">Date: newest first</option><option value="date-asc">Date: oldest first</option>
            <option value="amount-desc">Amount: high to low</option><option value="amount-asc">Amount: low to high</option>
          </select>
        </label>
        {dMode !== "all" && <button type="button" onClick={() => { setDMode("all"); setDFrom(""); setDTo(""); }} className="text-xs text-[#2f3f87] underline pb-2" data-testid="pr-dclear">Clear dates</button>}
        <span className="text-xs text-stone-500 pb-2 ml-auto" data-testid="pr-dcount">{dated.length} of {rows.length} requests</span>
      </div>

      <div className="flex items-center gap-2 flex-wrap" aria-label="Purchase request status" data-testid="pr-nav">
        {["Pending", "Awaiting delivery", "Received", "Rejected", "All"].map((f) => (
          <button key={f} onClick={() => { setFilter(f); setSelId(null); }} data-testid={`pr-filter-${f.replace(/\s+/g, "-").toLowerCase()}`}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm border transition-colors ${filter === f ? "text-white border-transparent font-medium" : "bg-white border-stone-300 text-stone-700 hover:bg-stone-50"}`} style={filter === f ? { background: "#2f3f87" } : undefined}>
            {f}<span className={`text-[11px] px-1.5 rounded-full ${filter === f ? "bg-white/25" : "bg-stone-100 text-stone-600"}`}>{f === "All" ? dated.length : countFor(f)}</span>
          </button>
        ))}
        <span className="flex-1" />
        <div className="flex items-center gap-1.5" data-testid="pr-export">
          <span className="text-xs text-stone-500 mr-1 hidden sm:inline">Export {dMode === "all" ? "all" : "these"} {dated.length}:</span>
          {[["pdf", "PDF"], ["xlsx", "Excel"], ["pptx", "PowerPoint"]].map(([k, l]) => (
            <button key={k} type="button" disabled={!!expBusy || !dated.length} data-testid={`pr-export-${k}`}
              onClick={async () => { setExpBusy(k); try { await exportPurchaseOrders(k, dated, { prNo, orderLabel, investorLabel }); } catch (e) { alert(`Couldn't create the ${l} file: ${e?.message || e}`); } setExpBusy(""); }}
              className="inline-flex items-center gap-1 text-xs font-medium border border-stone-300 bg-white hover:bg-stone-50 rounded-lg px-2.5 py-1.5 disabled:opacity-50">
              {expBusy === k ? <Loader2 size={12} className="animate-spin" /> : k === "pdf" ? <FileText size={12} /> : k === "xlsx" ? <FileSpreadsheet size={12} /> : <Presentation size={12} />} {l}
            </button>
          ))}
        </div>
      </div>

      {canFix && broken.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm" data-testid="pr-fix-banner">
          <div className="font-semibold text-amber-900">{broken.length} received fabric purchase{broken.length > 1 ? "s" : ""} did not add stock to Inventory</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {broken.map((r) => (
              <button key={r.id} type="button" onClick={() => setFix(r)} data-testid="pr-fix-btn"
                className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100">
                {prNo(r)} · {r.item} · {r.received_qty ?? r.quantity} {r.unit || ""} — Fix
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid lg:grid-cols-[26rem_1fr] gap-4 items-start" data-testid="pr-layout">
        <div className="space-y-3 min-w-0">
          <SearchBox value={q} onChange={setQ} placeholder="Search item, vendor, order, requested by, status…" />
          <div className="space-y-2 lg:max-h-[calc(100vh-15rem)] lg:overflow-y-auto lg:pr-1" data-testid="pr-cards">
            {shown.map((r) => {
              const on = wide && (selRow?.id === r.id);
              return (
                <button key={r.id} type="button" onClick={() => (wide ? setSelId(r.id) : setOpenId(r.id))} data-testid="pr-row" aria-current={on ? "true" : undefined}
                  className={`w-full text-left rounded-xl border px-3.5 py-3 transition-colors ${on ? "border-2 border-[#2f3f87] bg-indigo-50/60" : "border-stone-200 bg-white hover:bg-stone-50"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[11px] text-stone-500 min-w-0 truncate"><span className="font-mono" data-testid="pr-no">{prNo(r)}</span> · {r.category} · {dmyLong(r.created_at)}</div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${PR_STATUS_COLORS[r.status]}`}>{prStatusText(r)}</span>
                  </div>
                  <div className="font-semibold text-[15px] leading-snug mt-0.5">{r.item}{r.size ? <span className="ml-1 text-xs font-normal text-stone-500">({r.size})</span> : null}</div>
                  <div className="flex items-center justify-between gap-2 mt-1 text-xs text-stone-600">
                    <span className="truncate">{r.order_id ? orderLabel(r.order_id) : "Not tied to an order"}</span>
                    <span className="font-mono font-semibold text-stone-900 whitespace-nowrap">₹{Number(r.amount).toLocaleString("en-IN")}{r.gst_percent !== null && r.gst_percent !== undefined && <span className="ml-1 text-[10px] font-sans font-medium text-stone-500">incl. {gstLabel(r)} GST</span>}</span>
                  </div>
                  <div className="text-[11px] text-stone-400 mt-0.5 truncate">{r.quantity ? `${r.quantity}${r.unit ? ` ${r.unit}` : ""} · ` : ""}{r.vendor || "No vendor"} · {r.requested_by_name || "—"}</div>
                </button>
              );
            })}
            {shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">No {filter === "All" ? "" : filter.toLowerCase() + " "}purchase requests.</Card>}
          </div>
        </div>
        {wide && (
          <Card className="p-5 lg:sticky lg:top-2 min-w-0" data-testid="pr-panel">
            {selRow ? renderDetail(selRow) : <p className="text-sm text-stone-400 text-center py-16">Select a purchase request to see everything about it.</p>}
          </Card>
        )}
      </div>
      {openRow && (
        <Modal wide title={`${prNo(openRow)} · ${openRow.category} — ${openRow.item}`} onClose={() => setOpenId(null)}>
          {renderDetail(openRow)}
        </Modal>
      )}

      {stage?.kind === "payment" && <PaymentStageModal row={stage.row} onClose={() => setStage(null)} onSaved={load} />}
      {stage?.kind === "invoice" && <InvoiceStageModal row={stage.row} onClose={() => setStage(null)} onSaved={load} />}
      {stage?.kind === "dispatch" && <DispatchStageModal row={stage.row} onClose={() => setStage(null)} onSaved={load} />}
      {stage?.kind === "receive" && <ReceiveStageModal row={stage.row} onClose={() => setStage(null)} onSaved={load} />}
      {fix && <FixFabricModal row={fix} onClose={() => setFix(null)} onSaved={load} />}
      {modal && <PurchaseRequestModal orders={orders} investors={investors} profile={profile} onClose={() => setModal(false)} onSaved={load} />}
    </div>
  );
}

function PurchaseRequestModal({ orders, investors, profile, onClose, onSaved }) {
  const [f, setF] = useState({ category: "Fabric", item: "", size: "", quantity: "", unit: "kg", amount: "", vendor: "", order_id: "", investor_id: "", notes: "" });
  // GST: chosen per request because different goods carry different rates
  const [gst, setGst] = useState({ sel: "", other: "", mode: "add", vendor_gstin: "" });
  const gstPct = gst.sel === "" ? null : gst.sel === "other" ? (gst.other === "" ? null : Number(gst.other)) : Number(gst.sel);
  const calc = calcGst(f.amount, gstPct, gst.mode);
  // everything Inventory will need when the goods arrive, so nothing is typed again at the factory
  const [sp, setSp] = useState({ fabric_type: "", color: "", weight_gsm: "", inv_category: "Accessory", kind: "both", cc_color: "", tipping_type: "none", tip1: "", tip2: "", model: "JUKI", model_other: "", machine_type: "", machine_id: "", part_name: "" });
  const [machines, setMachines] = useState([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => { supabase.from("inventory_machines").select("id, model, model_other, machine_type").then(({ data }) => setMachines(data || [])); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setS = (k) => (e) => setSp({ ...sp, [k]: e.target.value });
  const setCat = (e) => { const category = e.target.value; setF({ ...f, category, unit: category === "Fabric" ? "kg" : category === "Collar & Cuffs" ? "sets" : f.unit === "kg" ? "" : f.unit }); };
  // typing "collar" / "cuff" under Accessories moves the request to Collar & Cuffs so it is stocked in that module
  const setItem = (e) => { const item = e.target.value; const toCC = f.category === "Accessories" && /collar|cuff/i.test(item); setF({ ...f, item, category: toCC ? "Collar & Cuffs" : f.category, unit: toCC ? "sets" : f.unit }); };
  const cat = f.category;
  const machineLabel = (m) => `${m.model === "OTHER" ? m.model_other || "Other" : m.model} ${m.machine_type}`;

  const save = async (e) => {
    e.preventDefault();
    let item = f.item.trim(); let spec = null;
    if (cat === "Fabric") {
      if (!sp.fabric_type.trim()) return alert("Enter the fabric type.");
      if (!(Number(f.quantity) > 0)) return alert("Enter the quantity (in kg or metres).");
      item = [sp.fabric_type.trim(), sp.color.trim()].filter(Boolean).join(" ");
      spec = { fabric_type: sp.fabric_type.trim(), color: sp.color.trim(), weight_gsm: sp.weight_gsm === "" ? "" : String(Number(sp.weight_gsm)) };
    } else if (cat === "Collar & Cuffs") {
      if (!(Number(f.size) >= 12 && Number(f.size) <= 20)) return alert("Enter the collar / cuff size (12 to 20).");
      if (!sp.cc_color.trim()) return alert("Enter the colour.");
      if (sp.tipping_type !== "none" && !sp.tip1.trim()) return alert("Enter the tipping colour.");
      if (sp.tipping_type === "double" && !sp.tip2.trim()) return alert("Enter the second tipping colour.");
      if (!(Number(f.quantity) > 0)) return alert("Enter the quantity.");
      item = item || `${sp.kind === "both" ? "Collar & cuff set" : sp.kind === "cuff" ? "Cuff" : "Collar"}, ${sp.cc_color.trim()}`;
      spec = { kind: sp.kind, size: String(f.size).trim(), color: sp.cc_color.trim(), tipping_type: sp.tipping_type, tip1: sp.tip1.trim(), tip2: sp.tip2.trim() };
    } else if (cat === "Accessories") {
      spec = { inv_category: sp.inv_category };
    } else if (cat === "Machine") {
      if (!sp.machine_type.trim()) return alert("Enter the machine type.");
      if (sp.model === "OTHER" && !sp.model_other.trim()) return alert("Enter the model name.");
      item = `${sp.model === "OTHER" ? sp.model_other.trim() : sp.model} ${sp.machine_type.trim()}`;
      spec = { model: sp.model, model_other: sp.model === "OTHER" ? sp.model_other.trim() : "", machine_type: sp.machine_type.trim() };
    } else if (cat === "Spare Parts") {
      if (!sp.part_name.trim()) return alert("Enter the part name.");
      item = sp.part_name.trim();
      spec = { part_name: sp.part_name.trim(), machine_id: sp.machine_id || "" };
    }
    if (gst.sel === "other" && !(gst.other !== "" && Number(gst.other) >= 0 && Number(gst.other) <= 100)) return alert("Enter the GST rate (0 to 100).");
    if (gst.vendor_gstin && gst.vendor_gstin.length !== 15) return alert("The vendor GSTIN must be 15 characters (or leave it empty).");
    setSaving(true);
    const { error } = await supabase.from("purchase_requests").insert({
      category: cat,
      item,
      spec,
      size: (cat === "Accessories" || cat === "Collar & Cuffs") && String(f.size).trim() ? String(f.size).trim() : null,
      quantity: f.quantity === "" ? null : Number(f.quantity),
      unit: f.unit || null,
      amount: calc.total,
      base_amount: calc.base,
      gst_percent: calc.pct,
      gst_amount: calc.gst,
      vendor_gstin: gst.vendor_gstin || null,
      vendor: f.vendor || null,
      order_id: f.order_id || null,
      investor_id: f.investor_id || null,
      notes: f.notes || null,
      requested_by: profile.id,
      requested_by_name: profile.name || null,
    });
    setSaving(false);
    if (error) return alert(`Couldn't submit:\n${error.message}`);
    onSaved();
    onClose();
  };

  return (
    <Modal title="New purchase request" onClose={onClose}>
      <form onSubmit={save}>
        <Field label="What are you buying?">
          <select className={inputCls} value={cat} onChange={setCat}>
            {PR_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>

        {cat === "Fabric" && (
          <div className="grid grid-cols-3 gap-3" data-testid="pr-spec-fabric">
            <Field label="Fabric type"><input required className={inputCls} value={sp.fabric_type} onChange={setS("fabric_type")} placeholder="e.g. Dot Net" /></Field>
            <Field label="Colour"><input className={inputCls} value={sp.color} onChange={setS("color")} placeholder="e.g. White" /></Field>
            <Field label="GSM"><input type="number" min="0" className={inputCls} value={sp.weight_gsm} onChange={setS("weight_gsm")} /></Field>
          </div>
        )}
        {cat === "Collar & Cuffs" && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 mb-3 grid grid-cols-2 gap-3" data-testid="pr-spec-cc">
            <Field label="What are you buying?"><select className={inputCls} value={sp.kind} onChange={setS("kind")}><option value="both">Collar + cuff sets</option><option value="collar">Collars only</option><option value="cuff">Cuffs only</option></select></Field>
            <Field label="Size (12–20)"><input type="number" min="12" max="20" className={inputCls} value={f.size} onChange={set("size")} /></Field>
            <Field label="Colour"><input className={inputCls} value={sp.cc_color} onChange={setS("cc_color")} placeholder="e.g. White" /></Field>
            <Field label="Tipping"><select className={inputCls} value={sp.tipping_type} onChange={setS("tipping_type")}><option value="none">No tipping</option><option value="single">Single tipping</option><option value="double">Double tipping</option></select></Field>
            {sp.tipping_type !== "none" && <Field label={sp.tipping_type === "double" ? "Tipping colour 1" : "Tipping colour"}><input className={inputCls} value={sp.tip1} onChange={setS("tip1")} /></Field>}
            {sp.tipping_type === "double" && <Field label="Tipping colour 2"><input className={inputCls} value={sp.tip2} onChange={setS("tip2")} /></Field>}
          </div>
        )}
        {cat === "Machine" && (
          <div className="grid grid-cols-2 gap-3" data-testid="pr-spec-machine">
            <Field label="Model"><select className={inputCls} value={sp.model} onChange={setS("model")}>{["JUKI", "ZOJE", "JIN", "JACK", "KANSAI", "OTHER"].map((m) => <option key={m} value={m}>{m === "OTHER" ? "Other" : m}</option>)}</select></Field>
            {sp.model === "OTHER" ? <Field label="Model name"><input className={inputCls} value={sp.model_other} onChange={setS("model_other")} /></Field> : <span />}
            <Field label="Type"><input className={inputCls} value={sp.machine_type} onChange={setS("machine_type")} placeholder="e.g. Single needle lockstitch" /></Field>
          </div>
        )}
        {cat === "Spare Parts" && (
          <div className="grid grid-cols-2 gap-3" data-testid="pr-spec-spare">
            <Field label="Part name"><input className={inputCls} value={sp.part_name} onChange={setS("part_name")} /></Field>
            <Field label="For machine (optional)"><select className={inputCls} value={sp.machine_id} onChange={setS("machine_id")}><option value="">General spare stock</option>{machines.map((m) => <option key={m.id} value={m.id}>{machineLabel(m)}</option>)}</select></Field>
          </div>
        )}
        {cat === "Accessories" && (
          <div className="grid grid-cols-2 gap-3" data-testid="pr-spec-acc">
            <Field label="Stock category"><select className={inputCls} value={sp.inv_category} onChange={setS("inv_category")}>{["Thread", "Elastic", "Accessory", "Other"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Size / width (elastic: width · thread: count)"><input className={inputCls} value={f.size} onChange={set("size")} /></Field>
          </div>
        )}
        {(cat === "Accessories" || cat === "Other" || cat === "Collar & Cuffs") && (
          <Field label={cat === "Other" ? "Item" : cat === "Collar & Cuffs" ? "Description (optional)" : "Item name"}>
            <input required={cat !== "Collar & Cuffs"} className={inputCls} value={f.item} onChange={setItem}
              placeholder={cat === "Collar & Cuffs" ? "e.g. Collar & cuff set, white" : cat === "Accessories" ? "e.g. Elastic 20mm, collar cups, buttons" : "What are you buying?"} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={cat === "Fabric" ? "Quantity" : "Quantity"}><input type="number" min="0" step="any" required={cat === "Fabric" || cat === "Collar & Cuffs"} className={inputCls} value={f.quantity} onChange={set("quantity")} /></Field>
          {cat === "Fabric" ? (
            <Field label="Bought in"><select className={inputCls} value={f.unit} onChange={set("unit")}><option value="kg">Kilograms (kg)</option><option value="m">Metres (m)</option></select></Field>
          ) : (
            <Field label="Unit"><input className={inputCls} value={f.unit} onChange={set("unit")} placeholder="pcs, m, rolls, sets" /></Field>
          )}
          <Field label={gstPct === null ? "Amount (₹)" : gst.mode === "incl" ? "Amount incl. GST (₹)" : "Amount before GST (₹)"}><input type="number" min="0" step="any" required className={inputCls} value={f.amount} onChange={set("amount")} data-testid="pr-amount" /></Field>
          <Field label="Vendor / supplier"><input className={inputCls} value={f.vendor} onChange={set("vendor")} /></Field>
        </div>
        <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 mb-3" data-testid="pr-gst">
          <div className="grid grid-cols-2 gap-3">
            <Field label="GST on this purchase">
              <select className={inputCls} value={gst.sel} onChange={(e) => setGst({ ...gst, sel: e.target.value })} data-testid="pr-gst-sel">
                {GST_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            {gst.sel === "other" ? (
              <Field label="GST rate (%)"><input type="number" min="0" max="100" step="any" className={inputCls} value={gst.other} onChange={(e) => setGst({ ...gst, other: e.target.value })} data-testid="pr-gst-other" /></Field>
            ) : gst.sel !== "" ? (
              <Field label="The amount I typed is">
                <select className={inputCls} value={gst.mode} onChange={(e) => setGst({ ...gst, mode: e.target.value })} data-testid="pr-gst-mode">
                  <option value="add">Before GST (add GST on top)</option><option value="incl">Including GST</option>
                </select>
              </Field>
            ) : <span />}
            {gst.sel === "other" && (
              <Field label="The amount I typed is">
                <select className={inputCls} value={gst.mode} onChange={(e) => setGst({ ...gst, mode: e.target.value })}>
                  <option value="add">Before GST (add GST on top)</option><option value="incl">Including GST</option>
                </select>
              </Field>
            )}
            {gst.sel !== "" && <Field label="Vendor GSTIN (optional)"><GstInput value={gst.vendor_gstin} onChange={(v) => setGst({ ...gst, vendor_gstin: v })} /></Field>}
          </div>
          {gstPct !== null && Number(f.amount) > 0 && (
            <div className="grid grid-cols-3 gap-2 text-center text-xs mt-1" data-testid="pr-gst-calc">
              <div className="rounded-lg bg-white border border-stone-200 py-1.5"><div className="text-stone-500">Before GST</div><div className="font-semibold">₹{calc.base.toLocaleString("en-IN")}</div></div>
              <div className="rounded-lg bg-white border border-stone-200 py-1.5"><div className="text-stone-500">GST {gstPct}%</div><div className="font-semibold">₹{calc.gst.toLocaleString("en-IN")}</div></div>
              <div className="rounded-lg bg-indigo-50 border border-indigo-200 py-1.5"><div className="text-stone-500">Total payable</div><div className="font-bold text-[#2f3f87]">₹{calc.total.toLocaleString("en-IN")}</div></div>
            </div>
          )}
        </div>
        <Field label="For which order?">
          <select className={inputCls} value={f.order_id} onChange={set("order_id")}>
            <option value="">Not tied to a specific order</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
          </select>
        </Field>
        <Field label="Who is funding this?">
          <select className={inputCls} value={f.investor_id} onChange={set("investor_id")}>
            <option value="">Not investor-funded</option>
            {investors.map((inv) => <option key={inv.id} value={inv.id}>{inv.name}</option>)}
          </select>
        </Field>
        <Field label="Notes"><textarea rows={2} className={inputCls} value={f.notes} onChange={set("notes")} /></Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Submitting…" : "Submit for approval"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function FulfilStep({ done, icon: Icon, title, children }) {
  return (
    <div className={`rounded-lg border px-2.5 py-2 ${done ? "border-emerald-300 bg-emerald-50/60" : "border-stone-200 bg-stone-50"}`}>
      <div className={`flex items-center gap-1 font-semibold mb-0.5 ${done ? "text-emerald-800" : "text-stone-500"}`}>
        <Icon size={12} /> {title}
      </div>
      <div className="text-stone-600 break-words">{children}</div>
    </div>
  );
}

async function runStage(row, stage, data) {
  const { data: res, error } = await supabase.rpc("update_purchase_fulfilment", { p_id: row.id, p_stage: stage, p_data: data });
  if (error || res?.ok === false) {
    alert(`Couldn't save:\n${error?.message || res?.error}`);
    return false;
  }
  return true;
}

function PaymentStageModal({ row, onClose, onSaved }) {
  const [f, setF] = useState({
    paid_at: row.paid_at || todayStr(),
    paid_amount: row.paid_amount ?? row.invoice_amount ?? row.amount ?? "",
    payment_mode: row.payment_mode || "Bank Transfer",
    payment_ref: row.payment_ref || "",
  });
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const ok = await runStage(row, "payment", { ...f, paid_amount: Number(f.paid_amount) || 0 });
    setSaving(false);
    if (ok) { onSaved(); onClose(); }
  };
  return (
    <Modal title={`Payment — ${row.item}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Amount paid to vendor (₹)"><input type="number" min="0" required className={inputCls} value={f.paid_amount} onChange={(e) => setF({ ...f, paid_amount: e.target.value })} /></Field>
        <Field label="Payment date"><input type="date" required className={inputCls} value={f.paid_at} onChange={(e) => setF({ ...f, paid_at: e.target.value })} /></Field>
        <Field label="Mode">
          <select className={inputCls} value={f.payment_mode} onChange={(e) => setF({ ...f, payment_mode: e.target.value })}>
            {PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="Reference / UTR / cheque no."><input className={inputCls} value={f.payment_ref} onChange={(e) => setF({ ...f, payment_ref: e.target.value })} /></Field>
        <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save payment"}</Btn></div>
      </form>
    </Modal>
  );
}

function InvoiceStageModal({ row, onClose, onSaved }) {
  const [f, setF] = useState({
    invoice_number: row.invoice_number || "",
    invoice_date: row.invoice_date || todayStr(),
    invoice_amount: row.invoice_amount ?? row.amount ?? "",
    vendor: row.vendor || "",
  });
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    let invoice_path = "";
    if (file) {
      const path = `vendor-invoices/${row.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error } = await supabase.storage.from("bills").upload(path, file);
      if (error) {
        setSaving(false);
        return alert(`Couldn't upload the file:\n${error.message}`);
      }
      invoice_path = path;
    }
    const ok = await runStage(row, "invoice", { ...f, invoice_amount: f.invoice_amount === "" ? null : Number(f.invoice_amount), invoice_path });
    setSaving(false);
    if (ok) { onSaved(); onClose(); }
  };
  return (
    <Modal title={`Vendor invoice — ${row.item}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Vendor"><input className={inputCls} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
        <Field label="Invoice number"><input required className={inputCls} value={f.invoice_number} onChange={(e) => setF({ ...f, invoice_number: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Invoice date"><input type="date" className={inputCls} value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} /></Field>
          <Field label="Invoice amount (₹)"><input type="number" min="0" className={inputCls} value={f.invoice_amount} onChange={(e) => setF({ ...f, invoice_amount: e.target.value })} /></Field>
        </div>
        <Field label={row.invoice_path ? "Replace invoice file (optional)" : "Invoice file (photo or PDF)"}>
          <input type="file" accept="image/*,application/pdf" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </Field>
        <p className="text-xs text-stone-400 mb-2">The invoice amount replaces the estimate in this order's expenditure.</p>
        <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save invoice"}</Btn></div>
      </form>
    </Modal>
  );
}

function DispatchStageModal({ row, onClose, onSaved }) {
  const [f, setF] = useState({
    transporter: row.transporter || "",
    tracking_number: row.tracking_number || "",
    dispatch_date: row.dispatch_date || todayStr(),
    expected_arrival: row.expected_arrival || "",
  });
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const ok = await runStage(row, "dispatch", f);
    setSaving(false);
    if (ok) { onSaved(); onClose(); }
  };
  return (
    <Modal title={`Dispatch & tracking — ${row.item}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Transporter / courier"><input required className={inputCls} placeholder="e.g. VRL, DTDC, Professional Couriers" value={f.transporter} onChange={(e) => setF({ ...f, transporter: e.target.value })} /></Field>
        <Field label="LR / consignment / tracking number"><input className={inputCls} value={f.tracking_number} onChange={(e) => setF({ ...f, tracking_number: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dispatch date"><input type="date" className={inputCls} value={f.dispatch_date} onChange={(e) => setF({ ...f, dispatch_date: e.target.value })} /></Field>
          <Field label="Expected arrival"><input type="date" className={inputCls} value={f.expected_arrival} onChange={(e) => setF({ ...f, expected_arrival: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save dispatch details"}</Btn></div>
      </form>
    </Modal>
  );
}

function FixFabricModal({ row, onClose, onSaved }) {
  const sp = row.spec || {};
  const parts = String(row.item || "").trim().split(/\s+/);
  const [fabrics, setFabrics] = useState([]);
  const [unit, setUnit] = useState(isMeterUnit(row.unit) ? "m" : "kg");
  const [qty, setQty] = useState(row.received_qty ?? row.quantity ?? "");
  const [pick, setPick] = useState("");
  const [t, setT] = useState(sp.fabric_type || "");
  const [c, setC] = useState(sp.color || "");
  const [g, setG] = useState(sp.weight_gsm || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    supabase.from("inventory_fabric").select("id, fabric_type, color, weight_gsm, stock_kg, stock_meters").order("fabric_type").then(({ data }) => {
      const list = data || []; setFabrics(list);
      const item = String(row.item || "").trim().toLowerCase();
      const m = list.find((x) => `${x.fabric_type} ${x.color || ""}`.trim().toLowerCase() === item || `${x.fabric_type} / ${x.color || ""}`.trim().toLowerCase() === item);
      if (m) setPick(m.id); else if (!sp.fabric_type) { setT(parts.slice(0, -1).join(" ") || row.item || ""); setC(parts.length > 1 ? parts[parts.length - 1] : ""); }
    });
  }, []);
  const save = async (e) => {
    e.preventDefault();
    const n = Number(qty);
    if (!(n > 0)) return alert("Enter the quantity received.");
    if (!pick && !t.trim()) return alert("Choose the fabric line or enter a fabric type.");
    setSaving(true);
    const { data, error } = await supabase.rpc("repair_fabric_receipt", { p_id: row.id, p_kg: unit === "kg" ? n : 0, p_meters: unit === "m" ? n : 0, p_fabric: pick || null, p_type: t, p_color: c, p_gsm: g === "" ? null : Number(g) });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't fix:\n${error?.message || data?.error}`);
    onSaved(); onClose();
  };
  return (
    <Modal title={`Add to Inventory — ${row.item}`} onClose={onClose}>
      <form onSubmit={save} data-testid="fix-form">
        <p className="text-xs text-stone-500 mb-3">This purchase was marked received but no stock was added. Confirm the quantity to add now.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity received"><input type="number" min="0" step="any" required className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} data-testid="fix-qty" /></Field>
          <Field label="In"><select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)}><option value="kg">Kilograms (kg)</option><option value="m">Metres (m)</option></select></Field>
        </div>
        <Field label="Add to fabric line">
          <select className={inputCls} value={pick} onChange={(e) => setPick(e.target.value)} data-testid="fix-pick">
            <option value="">Create a new fabric line</option>
            {fabrics.map((f) => <option key={f.id} value={f.id}>{f.fabric_type} / {f.color || "—"}{f.weight_gsm ? ` · ${f.weight_gsm} GSM` : ""} ({Number(f.stock_kg || 0)} kg, {Number(f.stock_meters || 0)} m)</option>)}
          </select>
        </Field>
        {!pick && (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Fabric type"><input className={inputCls} value={t} onChange={(e) => setT(e.target.value)} /></Field>
            <Field label="Colour"><input className={inputCls} value={c} onChange={(e) => setC(e.target.value)} /></Field>
            <Field label="GSM"><input type="number" className={inputCls} value={g} onChange={(e) => setG(e.target.value)} /></Field>
          </div>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Add to Inventory"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function ReceiveStageModal({ row, onClose, onSaved }) {
  const [fabrics, setFabrics] = useState([]);
  const [items, setItems] = useState([]);
  const [machines, setMachines] = useState([]);
  const [recvQty, setRecvQty] = useState(row.quantity ?? "");
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState("existing");
  const [inv, setInv] = useState({
    id: "", fabric_type: "", color: "", weight_gsm: "", kg: "", meters: "",
    category: /collar|cuff/i.test(row.item || "") ? "Collar & Cuffs" : "Elastic", name: "", size: row.size || "", unit: row.unit || "", quantity: row.quantity ?? "",
    model: "JUKI", model_other: "", machine_type: row.item || "", machine_id: "", part_name: row.item || "",
    cc_kind: /cuff/i.test(row.item || "") && !/collar/i.test(row.item || "") ? "cuff" : /collar/i.test(row.item || "") && !/cuff/i.test(row.item || "") ? "collar" : "both",
    cc_size: (String(row.size || "").match(/\d+/) || [""])[0], cc_color: "", cc_tipping: "none", cc_tip1: "", cc_tip2: "",
  });
  const cc = isCollarCuff(row);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setInv({ ...inv, [k]: e.target.value });

  useEffect(() => {
    (async () => {
      const [{ data: f }, { data: i }, { data: m }] = await Promise.all([
        supabase.from("inventory_fabric").select("id, fabric_type, color, stock_kg, stock_meters").order("fabric_type"),
        supabase.from("inventory_items").select("id, name, category, size, quantity, unit").order("name"),
        supabase.from("inventory_machines").select("id, model, model_other, machine_type, working_condition"),
      ]);
      setFabrics(f || []);
      setItems(i || []);
      setMachines(m || []);
    })();
  }, []);

  const num = (v) => (v === "" || v == null ? null : Number(v));

  const submit = async (e) => {
    e.preventDefault();
    let payload = {};
    if (row.category === "Fabric") {
      if (mode === "existing" && !inv.id) return alert("Select which fabric stock to add to.");
      const blank = num(inv.kg) == null && num(inv.meters) == null; // nothing typed: use the quantity received, in the request's own unit
      payload = { mode, id: inv.id, fabric_type: inv.fabric_type, color: inv.color, weight_gsm: inv.weight_gsm, kg: blank ? (isMeterUnit(row.unit) ? 0 : num(recvQty) ?? 0) : num(inv.kg) ?? 0, meters: blank ? (isMeterUnit(row.unit) ? num(recvQty) ?? 0 : 0) : num(inv.meters) ?? 0 };
    } else if (cc) {
      if (!(Number(inv.cc_size) >= 12 && Number(inv.cc_size) <= 20)) return alert("Enter the collar / cuff size (12 to 20).");
      if (!inv.cc_color.trim()) return alert("Enter the colour.");
      if (inv.cc_tipping !== "none" && !inv.cc_tip1.trim()) return alert("Enter the tipping colour.");
      if (inv.cc_tipping === "double" && !inv.cc_tip2.trim()) return alert("Enter the second tipping colour.");
      payload = { mode: "collar_cuff", kind: inv.cc_kind, size: inv.cc_size, color: inv.cc_color, tipping_type: inv.cc_tipping, tip1: inv.cc_tip1, tip2: inv.cc_tip2, quantity: Math.floor(num(recvQty) ?? num(inv.quantity) ?? 0) };
    } else if (row.category === "Accessories") {
      if (mode === "existing" && !inv.id) return alert("Select which item to add to.");
      payload = { mode, id: inv.id, category: inv.category, name: inv.name, size: inv.size, unit: inv.unit, quantity: num(inv.quantity) ?? 0 };
    } else if (row.category === "Machine") {
      payload = { model: inv.model, model_other: inv.model_other, machine_type: inv.machine_type, quantity: num(inv.quantity) ?? 1 };
    } else if (row.category === "Spare Parts") {
      payload = { machine_id: inv.machine_id, part_name: inv.part_name, quantity: num(inv.quantity) ?? 1 };
    }
    setSaving(true);
    const { data, error } = await supabase.rpc("receive_purchase_request", { p_id: row.id, p_received_qty: num(recvQty), p_notes: notes, p_inv: payload });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't save:\n${error?.message || data?.error}`);
    notifyReceived(row.id); // push to PM / GM / Admin (fire and forget)
    onSaved();
    onClose();
  };

  const machineName = (m) => `${m.model === "OTHER" ? m.model_other || "Other" : m.model} ${m.machine_type} (${m.working_condition})`;

  // The request already carries what is being bought, so only the quantity received and any remarks are asked.
  const sp = row.spec || {};
  const auto = !!row.spec && (row.category === "Fabric" ? !!sp.fabric_type : ["Accessories", "Collar & Cuffs", "Machine", "Spare Parts"].includes(row.category));
  const submitAuto = async (e) => {
    e.preventDefault();
    const q = num(recvQty);
    if (!(q > 0)) return alert("Enter the quantity received.");
    let payload = {};
    if (row.category === "Fabric") payload = {}; // the fabric line is found (or created) from the request's own details
    else if (row.category === "Collar & Cuffs" || (row.category === "Accessories" && sp.kind)) payload = { mode: "collar_cuff", kind: sp.kind || "both", size: sp.size || row.size, color: sp.color || sp.cc_color, tipping_type: sp.tipping_type || "none", tip1: sp.tip1 || "", tip2: sp.tip2 || "", quantity: Math.floor(q) };
    else if (row.category === "Accessories") {
      const match = items.find((i) => String(i.name || "").trim().toLowerCase() === String(row.item || "").trim().toLowerCase() && String(i.size || "").trim().toLowerCase() === String(row.size || "").trim().toLowerCase());
      payload = match ? { mode: "existing", id: match.id, quantity: q } : { mode: "new", category: sp.inv_category || "Accessory", name: row.item, size: row.size || "", unit: row.unit || "pcs", quantity: q };
    } else if (row.category === "Machine") payload = { model: sp.model || "OTHER", model_other: sp.model_other || "", machine_type: sp.machine_type || row.item, quantity: Math.max(1, Math.floor(q)) };
    else if (row.category === "Spare Parts") payload = { machine_id: sp.machine_id || "", part_name: sp.part_name || row.item, quantity: q };
    setSaving(true);
    const { data, error } = await supabase.rpc("receive_purchase_request", { p_id: row.id, p_received_qty: q, p_notes: notes, p_inv: payload });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't save:\n${error?.message || data?.error}`);
    notifyReceived(row.id);
    onSaved();
    onClose();
  };
  if (auto) {
    return (
      <Modal title={`Goods received — ${row.item}`} onClose={onClose}>
        <form onSubmit={submitAuto} data-testid="recv-auto">
          <p className="text-xs text-stone-500 mb-3">Everything below comes from the purchase request. Confirm the quantity that actually reached the factory — it is added to Inventory automatically.</p>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2.5 mb-3 text-sm" data-testid="recv-summary">
            <div className="text-[11px] uppercase tracking-wide text-emerald-800 mb-0.5">Will be added to Inventory</div>
            <div className="font-semibold">{row.category} · {specText(row) || row.item}</div>
            <div className="text-xs text-stone-600 mt-0.5">Ordered {row.quantity ?? "—"}{row.unit ? ` ${row.unit}` : ""}{row.vendor ? ` · ${row.vendor}` : ""}</div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Quantity received${row.unit ? ` (${row.unit})` : ""}`}>
              <input type="number" min="0" step="any" required autoFocus className={inputCls} value={recvQty} onChange={(e) => setRecvQty(e.target.value)} data-testid="recv-qty" />
            </Field>
            <Field label="Ordered quantity"><div className="text-sm py-2">{row.quantity ?? "—"}{row.unit ? ` ${row.unit}` : ""}</div></Field>
          </div>
          <Field label="Notes (damage, shortage, remarks)"><textarea rows={3} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="flex justify-end gap-2 mt-4">
            <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
            <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Confirm receipt"}</Btn>
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title={`Goods received — ${row.item}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="text-xs text-stone-500 mb-3">
          Confirm what actually reached the factory. {row.category === "Other" ? "This category isn't stocked in Inventory, so it is only marked received." : "The quantity below is added to Inventory automatically."}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Quantity received${row.unit ? ` (${row.unit})` : ""}`}>
            <input type="number" min="0" step="any" className={inputCls} value={recvQty} onChange={(e) => setRecvQty(e.target.value)} />
          </Field>
          <Field label="Ordered quantity"><div className="text-sm py-2">{row.quantity ?? "—"}{row.unit ? ` ${row.unit}` : ""}</div></Field>
        </div>

        {(row.category === "Fabric" || (row.category === "Accessories" && !cc)) && (
          <Field label="Add to">
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="existing">Existing inventory entry</option>
              <option value="new">Create a new inventory entry</option>
            </select>
          </Field>
        )}

        {row.category === "Fabric" && (
          <>
            {mode === "existing" ? (
              <Field label="Fabric">
                <select className={inputCls} value={inv.id} onChange={set("id")}>
                  <option value="">— select —</option>
                  {fabrics.map((f) => <option key={f.id} value={f.id}>{f.fabric_type}{f.color ? ` · ${f.color}` : ""} (now {f.stock_kg ?? 0} kg / {f.stock_meters ?? 0} m)</option>)}
                </select>
              </Field>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <Field label="Fabric type"><input required className={inputCls} value={inv.fabric_type} onChange={set("fabric_type")} /></Field>
                <Field label="Color"><input className={inputCls} value={inv.color} onChange={set("color")} /></Field>
                <Field label="GSM"><input type="number" min="0" className={inputCls} value={inv.weight_gsm} onChange={set("weight_gsm")} /></Field>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Add (kg)"><input type="number" min="0" step="any" className={inputCls} value={inv.kg} onChange={set("kg")} /></Field>
              <Field label="Add (meters)"><input type="number" min="0" step="any" className={inputCls} value={inv.meters} onChange={set("meters")} /></Field>
            </div>
          </>
        )}

        {cc && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 mb-3" data-testid="recv-collar-cuffs">
            <p className="text-xs text-stone-600 mb-2">This goes into the <b>Collar &amp; Cuffs</b> module (Inventory → Collar &amp; Cuffs), not Threads / Elastic / Accessories. The quantity received above is added to that size and colour.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="What was received"><select className={inputCls} value={inv.cc_kind} onChange={set("cc_kind")}><option value="both">Collar + cuff sets (adds to both)</option><option value="collar">Collars only</option><option value="cuff">Cuffs only</option></select></Field>
              <Field label="Size (12–20)"><input required type="number" min="12" max="20" className={inputCls} value={inv.cc_size} onChange={set("cc_size")} /></Field>
              <Field label="Colour"><input required className={inputCls} value={inv.cc_color} onChange={set("cc_color")} placeholder="e.g. White" /></Field>
              <Field label="Tipping"><select className={inputCls} value={inv.cc_tipping} onChange={set("cc_tipping")}><option value="none">No tipping</option><option value="single">Single tipping</option><option value="double">Double tipping</option></select></Field>
              {inv.cc_tipping !== "none" && <Field label={inv.cc_tipping === "double" ? "Tipping colour 1" : "Tipping colour"}><input className={inputCls} value={inv.cc_tip1} onChange={set("cc_tip1")} /></Field>}
              {inv.cc_tipping === "double" && <Field label="Tipping colour 2"><input className={inputCls} value={inv.cc_tip2} onChange={set("cc_tip2")} /></Field>}
            </div>
          </div>
        )}

        {row.category === "Accessories" && !cc && (
          <>
            {mode === "existing" ? (
              <Field label="Item">
                <select className={inputCls} value={inv.id} onChange={set("id")}>
                  <option value="">— select —</option>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.category} · {i.name}{i.size ? ` · ${i.size}` : ""} (now {i.quantity} {i.unit})</option>)}
                </select>
              </Field>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Category">
                  <select className={inputCls} value={inv.category} onChange={set("category")}>
                    {["Thread", "Elastic", "Accessory", "Other"].map((c) => <option key={c}>{c}</option>)}
                  </select>
                </Field>
                <Field label="Item name"><input required className={inputCls} value={inv.name} onChange={set("name")} placeholder="e.g. Collar & cuff set, navy" /></Field>
                <Field label={inv.category === "Collar & Cuffs" ? "Collar size" : "Size / width"}><input required={inv.category === "Collar & Cuffs"} className={inputCls} value={inv.size} onChange={set("size")} placeholder={inv.category === "Collar & Cuffs" ? "e.g. 7 in or M" : "e.g. 20 mm"} /></Field>
                <Field label="Unit"><input className={inputCls} value={inv.unit} onChange={set("unit")} placeholder="pcs, m, cones" /></Field>
              </div>
            )}
            <Field label="Add quantity"><input type="number" min="0" step="any" className={inputCls} value={inv.quantity} onChange={set("quantity")} /></Field>
          </>
        )}

        {row.category === "Machine" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Model">
              <select className={inputCls} value={inv.model} onChange={set("model")}>
                {["JUKI", "ZOJE", "JIN", "JACK", "KANSAI", "OTHER"].map((m) => <option key={m} value={m}>{m === "OTHER" ? "Other" : m}</option>)}
              </select>
            </Field>
            {inv.model === "OTHER" && <Field label="Model name"><input required className={inputCls} value={inv.model_other} onChange={set("model_other")} /></Field>}
            <Field label="Type"><input required className={inputCls} value={inv.machine_type} onChange={set("machine_type")} /></Field>
            <Field label="Quantity"><input type="number" min="1" className={inputCls} value={inv.quantity} onChange={set("quantity")} /></Field>
          </div>
        )}

        {row.category === "Spare Parts" && (
          <>
            <Field label="Part name"><input required className={inputCls} value={inv.part_name} onChange={set("part_name")} /></Field>
            <Field label="For machine (optional)">
              <select className={inputCls} value={inv.machine_id} onChange={set("machine_id")}>
                <option value="">General spare stock</option>
                {machines.map((m) => <option key={m.id} value={m.id}>{machineName(m)}</option>)}
              </select>
            </Field>
            <Field label="Quantity"><input type="number" min="1" className={inputCls} value={inv.quantity} onChange={set("quantity")} /></Field>
          </>
        )}

        <Field label="Notes (damage, shortage, remarks)"><textarea rows={2} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Confirm receipt"}</Btn></div>
      </form>
    </Modal>
  );
}
