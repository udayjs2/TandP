import { useState } from "react";
import { Sunrise, Printer, X, Loader2, RefreshCw } from "lucide-react";
import { supabase } from "../supabaseClient";
import { fetchAll } from "../lib/fetchAll";
import { Card, Btn } from "./ui";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { todayStr } from "../lib/helpers";
import { buildMorningReport, OPEN_STAGES, addDays } from "../lib/morningReport";

const dmy = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("-") : "—");
const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const td = "border border-stone-700 px-1.5 py-1 align-top";
const th = "border border-stone-700 px-1.5 py-1 bg-stone-100 text-left font-semibold";

function Sec({ n, title, count, children }) {
  return (
    <section className="mb-4 avoid-break" data-testid={`mr-sec-${n}`}>
      <h3 className="text-[13px] font-bold uppercase tracking-wide border-b-2 border-stone-800 mb-1.5 pb-0.5 flex justify-between"><span>{n}. {title}</span>{count != null && <span className="font-normal normal-case text-stone-600">{count}</span>}</h3>
      {children}
    </section>
  );
}
const Empty = ({ children }) => <p className="text-[11px] text-stone-500 italic">{children}</p>;
function Tbl({ head, rows, right = [] }) {
  return (
    <table className="w-full text-[11px] border border-stone-700 border-collapse mb-1.5">
      <thead><tr>{head.map((h, i) => <th key={h} className={th + (right.includes(i) ? " text-right" : "")}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={td + (right.includes(j) ? " text-right" : "")}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
const delta = (c) => (c.diff === 0 ? "same" : `${c.diff > 0 ? "▲ +" : "▼ "}${c.diff}${c.pct != null ? ` (${c.pct > 0 ? "+" : ""}${c.pct}%)` : ""}`);

export function MorningReportSheet({ r, biz, generatedAt, notes, onClose }) {
  const stageRows = (list) => list.map((o) => [o.label, o.qty || "—", o.cut || "—", o.done || "—", dmy(o.due), o.daysLeft == null ? "—" : o.late ? <b className="text-rose-700">{-o.daysLeft} d late</b> : `${o.daysLeft} d`, o.quality || "—"]);
  const y = r.yesterday;
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 left-0 z-20 flex justify-between items-center gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <span className="text-xs text-stone-500 px-2 hidden sm:inline">Generated {generatedAt}</span>
        <span className="flex gap-2 ml-auto"><Btn variant="ghost" onClick={onClose}><X size={14} /> Close</Btn><Btn onClick={() => window.print()} data-testid="mr-print"><Printer size={14} /> Print</Btn></span>
      </div>
      <div className="print-page max-w-4xl mx-auto"><div data-testid="morning-report">
        <PrintFrame header={<PrintHeader name={biz.business_name || "T&P Textiles"} address={biz.address} phone={biz.phone} gstin={biz.gstin} />}>
          <h2 className="text-center text-lg font-bold uppercase tracking-wide">Morning meeting report</h2>
          <p className="text-center text-xs text-stone-600 mb-3">{dmy(r.today)} · generated {generatedAt}</p>
          {notes.length > 0 && <p className="text-[11px] text-rose-700 mb-2">Some data could not be loaded: {notes.join(", ")}.</p>}

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 mb-4 text-center text-[11px]" data-testid="mr-summary">
            {[["Open orders", r.open.length], ["Escalated / late", r.escalatedAlerts.length + r.overdueOrders.length], ["Mismatches", r.mismatches.length], ["Approvals waiting", r.approvals.length], ["Yesterday pieces", y.yest.pieces], ["Overdue actions", r.actions.overdue.length]].map(([l, v]) => <div key={l} className="border border-stone-700 rounded px-1 py-1.5"><div className="text-base font-bold">{v}</div><div className="text-stone-600">{l}</div></div>)}
          </div>

          <Sec n={1} title="Open orders by stage" count={`${r.open.length} orders`}>
            {OPEN_STAGES.map((s) => (
              <div key={s} className="mb-2"><div className="text-[11px] font-semibold mb-0.5">{s} <span className="font-normal text-stone-500">({r.byStage[s].length})</span></div>
                {r.byStage[s].length ? <Tbl head={["Order", "Ordered", "Cut", "Done", "Due", "Days", "QC"]} right={[1, 2, 3]} rows={stageRows(r.byStage[s])} /> : <Empty>None.</Empty>}</div>
            ))}
          </Sec>
          <Sec n={2} title="Escalated and late orders" count={`${r.escalatedAlerts.length} escalated alerts · ${r.overdueOrders.length} past delivery date`}>
            {r.escalatedAlerts.length ? <Tbl head={["Type", "Order", "Alert", "Open for"]} rows={r.escalatedAlerts.map((a) => [a.kind, a.order || "—", a.message, a.hours >= 48 ? `${Math.round(a.hours / 24)} days` : `${Math.round(a.hours)} h`])} /> : <Empty>No escalated alerts.</Empty>}
            {r.overdueOrders.length > 0 && <Tbl head={["Order past delivery date", "Stage", "Due", "Days late", "Ordered", "Done"]} right={[3, 4, 5]} rows={r.overdueOrders.map((o) => [o.label, o.status, dmy(o.due), -o.daysLeft, o.qty || "—", o.done || "—"])} />}
          </Sec>
          <Sec n={3} title="Cutting and stitching mismatches" count={`${r.mismatches.length} found`}>
            {r.mismatches.length ? <Tbl head={["Order", "Item", "Problem", "Detail", "Ordered", "Cut", "Done"]} right={[4, 5, 6]} rows={r.mismatches.map((m) => [m.order, m.item, <b key="i">{m.issue}</b>, m.detail, m.ordered || "—", m.cut, m.done])} /> : <Empty>Cut and stitched counts agree on every open order.</Empty>}
          </Sec>
          <Sec n={4} title="Approvals pending" count={`${r.approvals.length} waiting${r.approvals.length ? " — " + Object.entries(r.approvalCounts).map(([k, v]) => `${k} ${v}`).join(", ") : ""}`}>
            {r.approvals.length ? <Tbl head={["Type", "What", "Detail", "Since"]} rows={r.approvals.map((a) => [a.type, a.title, a.detail, dmy(a.since)])} /> : <Empty>Nothing is waiting for approval.</Empty>}
          </Sec>
          <Sec n={5} title="Quality — pending approval" count={`${r.quality.pending.length} to inspect · ${r.quality.rejected.length} rejected · ${r.quality.awaitingDispatch.length} awaiting dispatch approval`}>
            {r.quality.pending.length ? <Tbl head={["Order", "Stage", "Ordered", "Done", "Due"]} right={[2, 3]} rows={r.quality.pending.map((o) => [o.label, o.status, o.qty || "—", o.done || "—", dmy(o.due)])} /> : <Empty>No order is waiting for quality inspection.</Empty>}
            {r.quality.rejected.length > 0 && <Tbl head={["Quality rejected — needs rework", "Stage"]} rows={r.quality.rejected.map((o) => [o.label, o.status])} />}
            {r.quality.awaitingDispatch.length > 0 && <Tbl head={["QC approved — waiting for dispatch approval", "Waiting for"]} rows={r.quality.awaitingDispatch.map((o) => [o.label, o.step])} />}
          </Sec>
          <Sec n={6} title={`Yesterday's progress (${dmy(y.yest.date)}) and comparison`}>
            <Tbl head={["", `Yesterday ${dmy(y.yest.date)}`, `Day before ${dmy(y.prevDay.date)}`, "Change", `Same day last week ${dmy(y.lastWeek.date)}`, "Change"]} right={[1, 2, 4]}
              rows={[["Pieces done", <b key="a">{y.yest.pieces}</b>, y.prevDay.pieces, delta(y.vsDay), y.lastWeek.pieces, delta(y.vsWeek)], ["Orders worked on", <b key="b">{y.yest.orders}</b>, y.prevDay.orders, y.vsDay.ordersDiff === 0 ? "same" : `${y.vsDay.ordersDiff > 0 ? "+" : ""}${y.vsDay.ordersDiff}`, y.lastWeek.orders, y.vsWeek.ordersDiff === 0 ? "same" : `${y.vsWeek.ordersDiff > 0 ? "+" : ""}${y.vsWeek.ordersDiff}`]]} />
            {y.yest.per.length ? <Tbl head={["Order worked on yesterday", "Pieces"]} right={[1]} rows={y.yest.per.map((p) => [p.label, p.pieces])} /> : <Empty>No production was logged yesterday.</Empty>}
          </Sec>
          <Sec n={7} title="Purchase requests" count={Object.entries(r.purchase.counts).map(([k, v]) => `${k} ${v}`).join(" · ")}>
            {r.purchase.pending.length > 0 && <Tbl head={["No.", "Pending approval", "Amount", "Vendor", "Waiting for"]} right={[2]} rows={r.purchase.pending.map((p) => [p.no, p.item, money(p.amount), p.vendor || "—", p.step])} />}
            {r.purchase.awaiting.length > 0 && <Tbl head={["No.", "Awaiting delivery", "Amount", "Vendor", "Expected", "Paid"]} right={[2]} rows={r.purchase.awaiting.map((p) => [p.no, p.item, money(p.amount), p.vendor || "—", dmy(p.eta), p.paid ? "Yes" : "No"])} />}
            {r.purchase.received.length > 0 && <Tbl head={["No.", "Received (last 3 days)", "Quantity", "Date"]} rows={r.purchase.received.map((p) => [p.no, p.item, p.qty, dmy(p.date)])} />}
            {!r.purchase.pending.length && !r.purchase.awaiting.length && !r.purchase.received.length && <Empty>No purchase requests need attention.</Empty>}
          </Sec>
          <Sec n={8} title="CRM & Sales — action tracker" count={`${r.actions.open} open · ${r.actions.overdue.length} overdue · ${r.actions.today.length} due today`}>
            {r.actions.byPerson.length > 0 && <Tbl head={["Salesperson", "Open actions", "Overdue"]} right={[1, 2]} rows={r.actions.byPerson.map((p) => [p.name, p.open, p.overdue])} />}
            {r.actions.all.length ? <Tbl head={["#", "Lead no.", "Customer", "Action", "Assigned to", "Status", "Due", "Latest updates"]} rows={r.actions.all.map((a, i) => [i + 1, a.lead, a.customer, a.action, a.who, a.status, a.due ? <span key="d">{dmy(a.due)}{a.late ? <b className="text-rose-700"> ({a.late} d late)</b> : null}</span> : "—", (a.ups || []).length ? <div key="u">{a.ups.map((x, k) => <div key={k}><b>{dmy(String(x.created_at || "").slice(0, 10))}</b> · {x.progress != null ? `${x.progress}% · ` : ""}{x.note}{x.created_by_name ? ` — ${x.created_by_name}` : ""}</div>)}</div> : "—"])} /> : <Empty>No open actions.</Empty>}
          </Sec>
          <Sec n={9} title="Decisions and notes from the meeting">
            {[0, 1, 2, 3, 4].map((i) => <div key={i} className="border-b border-stone-400 h-6" />)}
          </Sec>
        </PrintFrame>
      </div></div>
    </PrintSheet>
  );
}

// Dashboard card: one click gathers the data and opens the printable report
export default function MorningReport({ profile }) {
  const [busy, setBusy] = useState(false);
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState("");
  if (!["admin", "hr", "gm", "pm"].includes(profile?.role)) return null;

  const run = async () => {
    setBusy(true); setErr("");
    const notes = [];
    const safe = async (name, fn, fallback = []) => { try { const r = await fn(); if (r?.error) throw r.error; return r?.data ?? r ?? fallback; } catch (e) { notes.push(name); return fallback; } };
    const today = todayStr();
    const [orders, cutting, progress, alerts, leave, purchase, lots, assignments, extra, actions, actionUpdates, leads, emps, biz] = await Promise.all([
      safe("orders", () => supabase.from("orders").select("id, order_number, customer_name, status, items, due_date, quality_status, dispatch_status")),
      safe("cutting", () => fetchAll(() => supabase.from("cutting_entries").select("id, order_id, item_description, sizes, completed_sizes, status, cut_date, created_at").order("id"))),
      safe("production progress", () => fetchAll(() => supabase.from("order_progress").select("order_id, item_description, date, quantity").order("id"))),
      safe("alerts", () => supabase.rpc("factory_alerts")),
      safe("leave requests", () => supabase.from("leave_requests").select("*").eq("status", "Pending")),
      safe("purchase requests", () => supabase.from("purchase_requests").select("*").order("created_at", { ascending: false }).limit(600)),
      safe("dispatch lots", () => supabase.from("dispatch_lots").select("*").in("status", ["Pending PM", "Pending GM"])),
      safe("work assignments", () => supabase.from("order_assignments").select("*").eq("pm_status", "Pending PM")),
      safe("extra requests", () => supabase.from("order_extra_requests").select("*").eq("status", "Pending")),
      safe("CRM actions", () => supabase.from("lead_actions").select("*").in("status", ["Open", "In Progress"])),
      safe("action updates", () => supabase.from("lead_action_updates").select("action_id, note, progress, created_by_name, created_at").order("created_at", { ascending: false }).limit(4000)),
      safe("leads", () => supabase.from("sales_leads").select("id, lead_number, company_name")),
      safe("employees", () => supabase.from("employees").select("id, name")),
      safe("company details", () => supabase.from("settings").select("*").eq("id", 1).maybeSingle(), {}),
    ]);
    const list = (x) => (Array.isArray(x) ? x : []);
    const raw = { orders: list(orders), cutting: list(cutting).filter((c) => c.status !== "Rejected"), submittedCutting: list(cutting).filter((c) => c.status === "Submitted"), progress: list(progress), alerts: list(alerts), leave: list(leave), purchase: list(purchase), lots: list(lots), assignments: list(assignments), extra: list(extra), actions: list(actions), actionUpdates: list(actionUpdates), leads: list(leads), emps: list(emps) };
    const stamp = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    setRep({ r: buildMorningReport({ ...raw, cutting: list(cutting) }, today), biz: biz || {}, at: `${dmy(today)} ${stamp}`, notes });
    setBusy(false);
  };

  return (
    <>
      <Card className="p-3 flex items-center justify-between gap-3 flex-wrap" data-testid="morning-card">
        <div className="flex items-center gap-2 min-w-0"><span className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0" style={{ background: "#2f3f87" }}><Sunrise size={18} /></span>
          <div><div className="font-semibold text-sm">Morning meeting report</div><div className="text-[11px] text-stone-500">Orders by stage, escalations, mismatches, approvals, quality, yesterday's progress, purchases and CRM actions — ready to print.</div></div></div>
        <Btn onClick={run} disabled={busy} data-testid="mr-generate">{busy ? <><Loader2 size={14} className="animate-spin" /> Generating…</> : <><RefreshCw size={14} /> Generate report</>}</Btn>
      </Card>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      {rep && <MorningReportSheet r={rep.r} biz={rep.biz} generatedAt={rep.at} notes={rep.notes} onClose={() => setRep(null)} />}
    </>
  );
}
