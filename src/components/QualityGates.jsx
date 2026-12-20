import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Printer, Send, CheckCircle2, AlertTriangle, X, History, Flag, Undo2 } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn, SearchBox, matchQ, WideModal, Modal } from "./ui";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { GarmentArt, Swatch, swatchesFor, PhotoPicker, SignedImg } from "./GarmentArt";
import { toPlain, totalOf } from "./SizePlan";
import { sortSizes } from "../lib/measurements";
import { itemSizes } from "../lib/garments";
import { CHECK_TE, SECTION_TE, UI_TE } from "../lib/gateTelugu";
import { kindOf, checklistKind, hasLengthCheck, G1_TYPE_LABEL, KIND_LABEL, g1Checks, defaultChart, DEFAULT_TOL, G2_SECTIONS, G2_CHECKS, SEVERITY, aqlPlan } from "../lib/orderSpec";

const QC_ROLES = ["admin", "quality_manager", "qc", "pm"];
const TL_ROLES = ["admin", "hr", "gm", "pm", "tl"];
const PM_ROLES = ["admin", "gm", "pm"];
const inFlight = (o) => !["Completed", "Shipped", "Rejected by Customer"].includes(o.status);
const GATE_COLOR = { Approved: "bg-emerald-100 text-emerald-800", Rejected: "bg-rose-100 text-rose-800", Pending: "bg-amber-100 text-amber-800", "Not requested": "bg-stone-100 text-stone-600", "Not started": "bg-stone-100 text-stone-600", "Not submitted": "bg-stone-100 text-stone-600" };
const Pill = ({ s }) => <span className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${GATE_COLOR[s] || "bg-stone-100"}`}>{s}</span>;
const fmtT = (t) => (t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "");

function useGateData() {
  const [d, setD] = useState({ orders: [], flows: {}, checks: [], specs: {}, plans: [], progress: [] });
  const load = async () => {
    const [{ data: o }, { data: f }, { data: c }, { data: s }, { data: p }, { data: pr }] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name, status, items, quality_status").order("order_date", { ascending: false }),
      supabase.from("order_flow").select("*"),
      supabase.from("quality_gate_checks").select("*").order("created_at", { ascending: false }),
      supabase.from("order_specs").select("order_id, spec, photos"),
      supabase.from("order_cutting_plans").select("order_id, item_description, sizes"),
      supabase.from("order_progress").select("order_id, item_description, quantity"),
    ]);
    setD({ orders: (o || []).filter(inFlight), flows: Object.fromEntries((f || []).map((r) => [r.order_id, r])), checks: c || [], specs: Object.fromEntries((s || []).map((r) => [r.order_id, r])), plans: p || [], progress: pr || [] });
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("gates-changes");
    ["order_flow", "quality_gate_checks", "orders", "order_specs"].forEach((t) => ch.on("postgres_changes", { event: "*", schema: "public", table: t }, load));
    ch.subscribe();
    return () => supabase.removeChannel(ch);
  }, []);
  return { ...d, load };
}
const flowOf = (flows, id) => flows[id] || { first_piece_status: "Not requested", pm_review_status: "Not submitted", gate2_status: "Not started", tl_completed: {} };
// ---- move a quality stage back (admin / GM / PM): from the current stage down to "first-piece check not requested yet"
const MOVE_STAGES = [
  { key: "gate2", rank: 4, text: "Gate 2 — waiting for the quality team again" },
  { key: "pm_review", rank: 3, text: "Production Manager review — pending again" },
  { key: "tl_completion", rank: 2, text: "Team lead — submit the finished quantity again" },
  { key: "first_piece", rank: 1, text: "Gate 1 — first piece waiting for the quality team again" },
  { key: "request", rank: 0, text: "Start — first-piece check not requested yet" },
];
const stageRank = (f) => (f.gate2_status === "Approved" ? 5 : f.pm_review_status === "Approved" ? 4 : ["Pending", "Rejected"].includes(f.pm_review_status) ? 3 : f.first_piece_status === "Approved" ? 2 : ["Pending", "Rejected"].includes(f.first_piece_status) ? 1 : 0);
function MoveBackButton({ order, flow, profile, onDone }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!PM_ROLES.includes(profile?.role)) return null;
  const cur = stageRank(flow);
  const options = MOVE_STAGES.filter((m) => m.rank < cur);
  if (!options.length) return null;
  const go = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("quality_move_back", { p_order: order.id, p_target: target, p_reason: reason });
    setBusy(false);
    if (error || data?.ok === false) return alert(`${error?.message || data?.error}${error ? " (run migration_106.sql if the function is missing)" : ""}`);
    setOpen(false); setTarget(""); setReason(""); onDone?.();
  };
  return (
    <>
      <span data-testid={`move-back-${order.id}`}><Btn variant="ghost" onClick={() => { setTarget(options[0].key); setOpen(true); }}><Undo2 size={13} /> Move stage back</Btn></span>
      {open && (
        <Modal title={`Move back — ${label(order)}`} onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm">
            <p className="text-xs text-stone-500">Choose the stage this order should go back to. Everything after it is reset (earlier inspection reports are kept as history), and the final inspection result is cleared. Not possible once the order is Shipped.</p>
            <div className="space-y-1.5">
              {options.map((m) => (
                <label key={m.key} className={`flex items-start gap-2 border rounded-lg px-3 py-2 cursor-pointer ${target === m.key ? "border-indigo-400 bg-indigo-50" : "border-stone-200"}`}>
                  <input type="radio" name="mb" checked={target === m.key} onChange={() => setTarget(m.key)} className="mt-1" /> <span>{m.text}</span>
                </label>
              ))}
            </div>
            <Field label="Reason (required)"><textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it being moved back?" /></Field>
            <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={() => setOpen(false)}>Cancel</Btn><Btn onClick={go} disabled={busy || !target || !reason.trim()}>{busy ? "Moving…" : "Move back"}</Btn></div>
          </div>
        </Modal>
      )}
    </>
  );
}
const label = (o) => `${o.order_number} — ${o.customer_name}`;

// ---------------------------------------------------------------------------------------------------- tab: production flow (team lead / PM)
export function ProductionFlow({ profile }) {
  const { orders, flows, specs, progress, load } = useGateData();
  const [q, setQ] = useState("");
  const [tlOrder, setTlOrder] = useState(null);
  const [reviewOrder, setReviewOrder] = useState(null);
  const role = profile?.role;
  const request = async (o) => {
    const { data, error } = await supabase.rpc("request_first_piece", { p_order: o.id });
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    load();
  };
  const list = orders.filter((o) => matchQ(q, o.order_number, o.customer_name, o.status));
  const step = (done, active, text, sub) => (
    <div className={`flex-1 min-w-[7rem] rounded-lg border px-2.5 py-1.5 text-xs ${done ? "border-emerald-300 bg-emerald-50" : active ? "border-amber-300 bg-amber-50" : "border-stone-200 bg-white text-stone-400"}`}>
      <div className="font-semibold flex items-center gap-1">{done ? <CheckCircle2 size={12} className="text-emerald-600" /> : null}{text}</div>{sub && <div className="text-[11px] text-stone-500">{sub}</div>}
    </div>
  );
  return (
    <div className="space-y-3" data-production-flow>
      <p className="text-xs text-stone-500">Every order goes through: <b>Gate 1</b> first piece (Quality) → bulk production by the team lead → team lead submits the finished quantity → <b>Production Manager</b> review → <b>Gate 2</b> final checklist (Quality) → <b>Gate 3</b> final inspection &amp; dispatch approval.</p>
      <SearchBox value={q} onChange={setQ} placeholder="Search order…" className="max-w-xl" />
      {list.map((o) => {
        const f = flowOf(flows, o.id);
        const g1 = f.first_piece_status, pm = f.pm_review_status, g2 = f.gate2_status;
        const submitted = !!f.tl_submitted_at && pm !== "Not submitted";
        return (
          <Card key={o.id} className="p-4 space-y-2.5" data-flow-order={o.order_number}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div><div className="font-semibold text-sm">{label(o)}</div><div className="text-xs text-stone-500">{(o.items || []).map((i) => `${i.description} × ${i.quantity}`).join(", ")} · {o.status}</div></div>
              <div className="flex gap-2 flex-wrap">
                {TL_ROLES.includes(role) && ["Not requested", "Rejected"].includes(g1) && <Btn onClick={() => request(o)}><Flag size={13} /> {g1 === "Rejected" ? "First piece corrected — request re-check" : "Request first-piece check"}</Btn>}
                {TL_ROLES.includes(role) && g1 === "Approved" && ["Not submitted", "Rejected"].includes(pm) && <Btn onClick={() => setTlOrder(o)}><Send size={13} /> Submit completed quantity</Btn>}
                {PM_ROLES.includes(role) && pm === "Pending" && <Btn onClick={() => setReviewOrder(o)}><ClipboardCheck size={13} /> Review completed quantity</Btn>}
                <MoveBackButton order={o} flow={f} profile={profile} onDone={load} />
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              {step(g1 === "Approved", g1 === "Pending", "Gate 1 · First piece", <Pill s={g1} />)}
              {step(submitted, g1 === "Approved" && !submitted, "Team lead", submitted ? `${totalOf(f.tl_completed)} pcs submitted` : g1 === "Approved" ? "Bulk production — submit when done" : "Waiting for Gate 1")}
              {step(pm === "Approved", pm === "Pending", "Production Manager", <Pill s={pm} />)}
              {step(g2 === "Approved", g2 === "Pending", "Gate 2 · Final checklist", <Pill s={g2} />)}
              {step(o.quality_status === "Approved", g2 === "Approved" && o.quality_status !== "Approved", "Gate 3 · Final inspection", <Pill s={o.quality_status === "Approved" ? "Approved" : o.quality_status === "Rejected" ? "Rejected" : "Pending"} />)}
            </div>
            {g1 === "Approved" && <p className="text-xs text-emerald-700">First piece approved by {f.first_piece_by} — the team lead can start production of the rest of the order.</p>}
            {g1 === "Rejected" && <p className="text-xs text-rose-700">First piece rejected{f.first_piece_by ? ` by ${f.first_piece_by}` : ""}. Fix the issues in the Gate 1 comments, then request a re-check.</p>}
            {pm === "Rejected" && f.pm_review_note && <p className="text-xs text-rose-700">Production Manager rejected the submission: {f.pm_review_note}</p>}
            {g2 === "Rejected" && <p className="text-xs text-rose-700">Gate 2 rejected — correct the defects and submit the quantity again.</p>}
          </Card>
        );
      })}
      {list.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">No orders in production.</Card>}
      {tlOrder && <TlSubmitModal order={tlOrder} flow={flowOf(flows, tlOrder.id)} progress={progress.filter((p) => p.order_id === tlOrder.id)} onClose={() => setTlOrder(null)} onSaved={load} />}
      {reviewOrder && <PmReviewModal order={reviewOrder} flow={flowOf(flows, reviewOrder.id)} onClose={() => setReviewOrder(null)} onSaved={load} />}
    </div>
  );
}

function TlSubmitModal({ order, flow, progress, onClose, onSaved }) {
  const stitched = {};
  progress.forEach((p) => (stitched[p.item_description] = (stitched[p.item_description] || 0) + (Number(p.quantity) || 0)));
  const [vals, setVals] = useState(() => Object.fromEntries((order.items || []).map((i) => [i.description, flow.tl_completed?.[i.description] ?? stitched[i.description] ?? ""])));
  const [note, setNote] = useState(flow.tl_note || "");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const done = Object.fromEntries(Object.entries(vals).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)]));
    if (!Object.keys(done).length) return alert("Enter how many pieces are completed.");
    setBusy(true);
    const { data, error } = await supabase.rpc("tl_submit_completion", { p_order: order.id, p_completed: done, p_note: note });
    setBusy(false);
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    onSaved(); onClose();
  };
  return (
    <WideModal title={`Completed quantity — ${order.order_number}`} onClose={onClose} wide="max-w-lg">
      <p className="text-xs text-stone-500 mb-3">Enter the pieces finished (stitched, checked, finished and packed) for each item. The numbers start from the production progress already logged. The Production Manager reviews them next.</p>
      {(order.items || []).map((i) => (
        <Field key={i.description} label={`${i.description} — ordered ${i.quantity}${stitched[i.description] ? ` · logged in progress: ${stitched[i.description]}` : ""}`}>
          <input className={inputCls} inputMode="numeric" value={vals[i.description]} onChange={(e) => setVals({ ...vals, [i.description]: e.target.value })} aria-label={`Completed ${i.description}`} />
        </Field>
      ))}
      <Field label="Note to the Production Manager (shortages, damaged pieces, remarks)"><textarea rows={2} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={submit} disabled={busy}><Send size={13} /> {busy ? "Submitting…" : "Submit for review"}</Btn></div>
    </WideModal>
  );
}

function PmReviewModal({ order, flow, onClose, onSaved }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const decide = async (decision) => {
    if (decision === "Rejected" && !note.trim()) return alert("Write the reason so the team lead can fix it.");
    setBusy(true);
    const { data, error } = await supabase.rpc("pm_review_completion", { p_order: order.id, p_decision: decision, p_note: note });
    setBusy(false);
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    onSaved(); onClose();
  };
  return (
    <WideModal title={`Production Manager review — ${order.order_number}`} onClose={onClose} wide="max-w-lg">
      <div className="text-sm space-y-1 mb-3">
        <div className="text-xs text-stone-500">Submitted by {flow.tl_submitted_by} on {fmtT(flow.tl_submitted_at)}</div>
        {(order.items || []).map((i) => <div key={i.description} className="flex justify-between border-b border-stone-100 py-1"><span>{i.description}</span><span className="font-mono">{flow.tl_completed?.[i.description] || 0} <span className="text-stone-400">/ {i.quantity} ordered</span></span></div>)}
        {flow.tl_note && <p className="text-xs bg-stone-50 border border-stone-200 rounded p-2">{flow.tl_note}</p>}
      </div>
      <Field label="Remarks (required if rejecting)"><textarea rows={2} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <p className="text-xs text-stone-500 mb-2">Approving sends the lot to <b>Quality Gate 2</b>.</p>
      <div className="flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn variant="ghost" onClick={() => decide("Rejected")} disabled={busy}><X size={13} /> Reject</Btn><Btn onClick={() => decide("Approved")} disabled={busy}><CheckCircle2 size={13} /> Approve — send to Gate 2</Btn></div>
    </WideModal>
  );
}

// ---------------------------------------------------------------------------------------------------- gate lists (quality team)
export function GateList({ gate, profile }) {
  const { orders, flows, checks, specs, plans, load } = useGateData();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("Awaiting");
  const [form, setForm] = useState(null);
  const [report, setReport] = useState(null);
  const stat = (o) => (gate === "G1" ? flowOf(flows, o.id).first_piece_status : flowOf(flows, o.id).gate2_status);
  const FILTERS = { Awaiting: (o) => stat(o) === "Pending", Approved: (o) => stat(o) === "Approved", Rejected: (o) => stat(o) === "Rejected", All: (o) => stat(o) !== "Not requested" && stat(o) !== "Not started" };
  const shown = orders.filter(FILTERS[filter]).filter((o) => matchQ(q, o.order_number, o.customer_name));
  const canInspect = QC_ROLES.includes(profile?.role);
  const mine = (o) => checks.filter((c) => c.order_id === o.id && c.gate === gate);
  return (
    <div className="space-y-3" data-gate-list={gate}>
      <p className="text-xs text-stone-500">{gate === "G1" ? "Check the FIRST stitched T-shirt / pant / dress against the approved image and size chart: size, colour matching, stripes / tipping / piping attachment and length after attaching stripes. Approve it so the team lead can start the rest of the order, or reject it with comments." : "Full professional final checklist (fabric, construction, measurements, appearance, labels, safety, packing) with AQL sampling on the quantity the Production Manager approved."}</p>
      <div className="flex gap-1.5 flex-wrap">
        {Object.keys(FILTERS).map((f) => <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1 rounded-full text-xs font-medium border ${filter === f ? "bg-indigo-900 text-white border-indigo-900" : "bg-white text-stone-600 border-stone-200"}`}>{f} ({orders.filter(FILTERS[f]).length})</button>)}
      </div>
      <SearchBox value={q} onChange={setQ} placeholder="Search order…" className="max-w-xl" />
      {shown.map((o) => {
        const f = flowOf(flows, o.id), last = mine(o)[0];
        return (
          <Card key={o.id} className={`p-4 border-l-4 ${stat(o) === "Approved" ? "border-l-emerald-500" : stat(o) === "Rejected" ? "border-l-rose-500" : "border-l-amber-400"}`} data-gate-order={o.order_number}>
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="font-semibold text-sm">{label(o)} <Pill s={stat(o)} /></div>
                <div className="text-xs text-stone-500">{(o.items || []).map((i) => `${i.description} × ${i.quantity}`).join(", ")}</div>
                {gate === "G2" && <div className="text-xs text-stone-500 mt-0.5">Quantity approved by the Production Manager: <b>{totalOf(f.tl_completed)}</b> pcs{f.pm_review_by ? ` (${f.pm_review_by})` : ""}</div>}
                {last && <div className="text-xs text-stone-500 mt-0.5">Last check: {last.decision} by {last.inspected_by_name} on {fmtT(last.created_at)}{last.comments ? ` — “${last.comments}”` : ""}</div>}
              </div>
              <div className="flex gap-2 flex-wrap">
                {canInspect && stat(o) === "Pending" && <Btn onClick={() => setForm(o)}><ClipboardCheck size={13} /> {gate === "G1" ? "Inspect first piece" : "Start Gate 2 checklist"}</Btn>}
                <span data-testid={`print-blank-${o.id}`}><Btn variant="ghost" onClick={() => setReport({ order: o, history: blankSheets(o, gate, plans.filter((p) => p.order_id === o.id), flowOf(flows, o.id)) })}><Printer size={13} /> {gate === "G1" ? "Print first-piece sheet" : "Print checklist sheet"}</Btn></span>
                {last && <Btn variant="ghost" onClick={() => setReport({ order: o, check: last })}><Printer size={13} /> Print last check</Btn>}
                <MoveBackButton order={o} flow={f} profile={profile} onDone={load} />
                {mine(o).length > 1 && <Btn variant="ghost" onClick={() => setReport({ order: o, history: mine(o) })}><History size={13} /> History ({mine(o).length})</Btn>}
              </div>
            </div>
            {mine(o).length > 0 && (
              <details className="mt-2" data-testid="gate-checks-list">
                <summary className="text-xs text-indigo-700 cursor-pointer">All checks ({mine(o).length}) — print each one in English or Telugu</summary>
                <div className="mt-1.5 divide-y divide-stone-100 border border-stone-100 rounded-lg">
                  {mine(o).map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 flex-wrap px-2.5 py-1.5 text-xs">
                      <span><Pill s={c.decision} /> <span className="text-stone-600">{c.gate === "G1" ? `${c.item_description || ""}${c.size ? ` · ${c.size}` : ""}` : "Final checklist"} · {c.inspected_by_name || "—"} · {fmtT(c.created_at)}</span></span>
                      <span className="flex gap-1.5">
                        <button onClick={() => setReport({ order: o, check: c, lang: "en" })} className="inline-flex items-center gap-1 border border-stone-300 rounded px-2 py-0.5 hover:bg-stone-50"><Printer size={11} /> English</button>
                        <button onClick={() => setReport({ order: o, check: c, lang: "te" })} className="inline-flex items-center gap-1 border border-stone-300 rounded px-2 py-0.5 hover:bg-stone-50"><Printer size={11} /> తెలుగు</button>
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </Card>
        );
      })}
      {shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">{filter === "Awaiting" ? (gate === "G1" ? "No first piece is waiting for a check. The team lead requests it from Production flow." : "Nothing is waiting for Gate 2. It opens after the Production Manager approves the team lead's quantity.") : "No orders in this list."}</Card>}
      {form && (gate === "G1" ? <Gate1Modal order={form} done={mine(form)} spec={specs[form.id]?.spec || {}} plans={plans.filter((p) => p.order_id === form.id)} onClose={() => setForm(null)} onSaved={load} /> : <Gate2Modal order={form} flow={flowOf(flows, form.id)} spec={specs[form.id]?.spec || {}} plans={plans.filter((p) => p.order_id === form.id)} onClose={() => setForm(null)} onSaved={load} />)}
      {report && <GateReport {...report} spec={specs[report.order.id]?.spec || {}} photos={specs[report.order.id]?.photos || {}} onClose={() => setReport(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- shared form pieces
const Pass = ({ v, set, disabled }) => (
  <div className="flex gap-1">
    {[["Pass", "bg-emerald-100 text-emerald-800 border-emerald-300"], ["Fail", "bg-rose-100 text-rose-800 border-rose-300"], ["NA", "bg-stone-200 text-stone-700 border-stone-300"]].map(([x, cls]) => (
      <button key={x} type="button" disabled={disabled} onClick={() => set(x)} className={`px-2.5 py-1 text-xs font-medium border rounded-full ${v === x ? cls : "bg-white text-stone-500 border-stone-200 hover:border-stone-300"} disabled:cursor-not-allowed`}>{x === "NA" ? "N/A" : x}</button>
    ))}
  </div>
);

// measurement table: size chart vs actual; `cols` = number of pieces measured
function MeasureTable({ rows, setRows, cols = 1, tolDefault = DEFAULT_TOL }) {
  const upd = (i, patch) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const okRow = (r) => { const chart = Number(r.chart), tol = Number(r.tol); const a = (r.actual || []).filter((x) => x !== "" && x != null); return a.length > 0 && a.every((x) => Math.abs(Number(x) - chart) <= tol + 1e-9); };
  return (
    <div className="overflow-x-auto" data-measure-table>
      <table className="w-full text-xs">
        <thead className="bg-stone-50 text-stone-500 uppercase"><tr><th className="text-left px-2 py-1.5">Measurement (cm)</th><th className="px-1">Size chart</th><th className="px-1">± Tol</th>{Array.from({ length: cols }).map((_, c) => <th key={c} className="px-1">{cols > 1 ? `Piece ${c + 1}` : "Actual"}</th>)}<th className="px-2">Result</th></tr></thead>
        <tbody className="divide-y divide-stone-100">
          {rows.map((r, i) => {
            const any = (r.actual || []).some((x) => x !== "" && x != null);
            return (
              <tr key={i} data-measure-row={r.point}>
                <td className="px-2 py-1 font-medium">{r.point}</td>
                <td className="px-1"><input className="w-16 border border-stone-300 rounded px-1 py-0.5 text-center" inputMode="decimal" value={r.chart} onChange={(e) => upd(i, { chart: e.target.value })} aria-label={`${r.point} chart`} /></td>
                <td className="px-1"><input className="w-12 border border-stone-300 rounded px-1 py-0.5 text-center" inputMode="decimal" value={r.tol} onChange={(e) => upd(i, { tol: e.target.value })} aria-label={`${r.point} tolerance`} /></td>
                {Array.from({ length: cols }).map((_, c) => <td key={c} className="px-1"><input className="w-16 border border-stone-300 rounded px-1 py-0.5 text-center" inputMode="decimal" value={r.actual?.[c] ?? ""} onChange={(e) => { const a = [...(r.actual || [])]; a[c] = e.target.value; upd(i, { actual: a }); }} aria-label={`${r.point} actual ${c + 1}`} /></td>)}
                <td className="px-2 text-center">{any ? (okRow(r) ? <span className="text-emerald-700 font-semibold">OK</span> : <span className="text-rose-700 font-semibold">Out</span>) : <span className="text-stone-300">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
const chartRows = (kind, size) => defaultChart(kind, size).map(([point, chart]) => ({ point, chart: String(chart), tol: String(DEFAULT_TOL), actual: [] }));
const measureSummary = (rows) => {
  const measured = rows.filter((r) => (r.actual || []).some((x) => x !== "" && x != null));
  if (!measured.length) return null;
  return measured.every((r) => (r.actual || []).filter((x) => x !== "").every((x) => Math.abs(Number(x) - Number(r.chart)) <= Number(r.tol) + 1e-9)) ? "Pass" : "Fail";
};
const packMeasure = (item, size, rows) => rows.filter((r) => (r.actual || []).some((x) => x !== "")).map((r) => ({ item, size, point: r.point, chart: Number(r.chart), tol: Number(r.tol), actual: (r.actual || []).filter((x) => x !== "").map(Number), ok: (r.actual || []).filter((x) => x !== "").every((x) => Math.abs(Number(x) - Number(r.chart)) <= Number(r.tol) + 1e-9) }));
// A BLANK inspection sheet for the paper trail: the team prints it (English / Telugu), the inspector fills and signs it by hand,
// and the result is then entered / approved in the system.
// every size of an order item: the sizes entered on the order + the cutting plan
export const sizesOfItem = (order, plans, desc) => {
  const it = (order.items || []).find((i) => i.description === desc);
  const plan = plans.find((p) => p.item_description === desc);
  return sortSizes([...new Set([...itemSizes(it), ...Object.keys(toPlain(plan?.sizes))].map(String))]);
};
const blankSheets = (order, gate, plans, flow) => {
  const base = { id: `blank-${gate}`, blank: true, gate, decision: "", comments: "" };
  if (gate === "G1") {
    const items = order.items || [];
    return items.flatMap((it, n) => {
      const kind = kindOf(it.description);
      const sizes = sizesOfItem(order, plans, it.description);
      return (sizes.length ? sizes : [""]).map((sz, k) => ({ ...base, id: `blank-G1-${n}-${k}`, item_description: it.description, size: sz,
        checks: g1Checks(checklistKind(it.description)).map((c) => ({ key: c.key, label: c.label, result: "" })),
        measurements: chartRows(checklistKind(it.description), sz).map((r) => ({ point: r.point, chart: r.chart, tol: r.tol, actual: [] })) }));
    });
  }
  const lot = totalOf(flow?.tl_completed) || (order.items || []).reduce((t, i) => t + (Number(i.quantity) || 0), 0);
  const plan = aqlPlan(lot);
  const kinds = [...new Set((order.items || []).map((i) => kindOf(i.description)).filter((k) => k !== "other"))];
  return [{ ...base, aql: { ...plan, lot }, checks: G2_CHECKS.map((c) => ({ key: c.key, section: c.section, label: c.label, result: "" })),
    measurements: kinds.flatMap((k) => { const plan0 = plans.find((p) => kindOf(p.item_description) === k); const sizes = sortSizes(Object.keys(toPlain(plan0?.sizes))); const sz = sizes[Math.floor(sizes.length / 2)] || "";
      return chartRows(k, sz).map((r) => ({ item: KIND_LABEL[k], size: sz, point: r.point, chart: r.chart, tol: r.tol, actual: [] })); }) }];
};

// ---------------------------------------------------------------------------------------------------- Gate 1
function Gate1Modal({ order, spec, plans, done = [], onClose, onSaved }) {
  const garmentItems = (order.items || []).filter((i) => kindOf(i.description) !== "other");
  const [itemDesc, setItemDesc] = useState((garmentItems[0] || order.items?.[0])?.description || "");
  const kind = kindOf(itemDesc);
  const plan = plans.find((p) => p.item_description === itemDesc);
  const sizeOpts = sizesOfItem(order, plans, itemDesc);
  const [size, setSize] = useState("");
  const checkedKey = (d, z) => done.some((c) => c.item_description === d && String(c.size) === String(z));
  const sz = size || sizeOpts[Math.floor(sizeOpts.length / 2)] || "";
  const ckind = checklistKind(itemDesc);
  const defs = g1Checks(ckind);
  const [answers, setAnswers] = useState({});
  const [rows, setRows] = useState([]);
  const [lenBefore, setLenBefore] = useState(""); const [lenAfter, setLenAfter] = useState("");
  const [comments, setComments] = useState("");
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRows(chartRows(ckind, sz)); }, [ckind, sz]);
  useEffect(() => { setAnswers({}); }, [ckind]);
  const ms = measureSummary(rows);
  const lenDiff = lenBefore !== "" && lenAfter !== "" ? Number(lenBefore) - Number(lenAfter) : null;
  const lenKey = (defs.find((c) => c.key.startsWith("length_after")) || {}).key; // pant / shorts / skirt only
  const noun = G1_TYPE_LABEL[ckind] || "Garment";
  const auto = { size_chart: ms, ...(lenKey ? { [lenKey]: lenDiff != null ? (Math.abs(lenDiff) <= 0.5 ? "Pass" : "Fail") : null } : {}) };
  const res = (k) => auto[k] || answers[k]?.result || "";
  const failed = defs.filter((c) => res(c.key) === "Fail");
  const unanswered = defs.filter((c) => !res(c.key));
  const canApprove = failed.length === 0 && unanswered.length === 0;
  const s = spec[kind];

  const submit = async (decision) => {
    if (decision === "Rejected" && !comments.trim()) return alert("Write the reason for rejecting in the comments box.");
    if (decision === "Approved" && !canApprove) return;
    setBusy(true);
    const checks = defs.map((c) => ({ key: c.key, label: c.label, result: res(c.key), note: answers[c.key]?.note || (c.key.startsWith("length_after") && lenDiff != null ? `Before stripes ${lenBefore} cm, after ${lenAfter} cm (difference ${lenDiff.toFixed(1)} cm)` : "") }));
    const { data, error } = await supabase.rpc("submit_gate_check", { p_order: order.id, p_gate: "G1", p_item: itemDesc, p_size: sz, p_decision: decision, p_checks: checks, p_measurements: packMeasure(itemDesc, sz, rows), p_aql: {}, p_comments: comments, p_photos: photos });
    setBusy(false);
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    onSaved(); onClose();
  };
  return (
    <WideModal title={`Gate 1 — first piece — ${order.order_number}`} onClose={onClose}>
      <div className="mb-3 rounded-lg border border-stone-200 bg-stone-50 p-2.5" data-testid="g1-coverage">
        <div className="text-xs font-medium text-stone-600 mb-1">All items &amp; sizes of this order — tap a size to inspect it (<span className="text-emerald-700">green = first piece checked</span>)</div>
        {(order.items || []).map((i) => { const all = sizesOfItem(order, plans, i.description); return (
          <div key={i.description} className="flex flex-wrap items-center gap-1 text-xs mb-1">
            <span className="font-medium w-full sm:w-44 truncate">{i.description}</span>
            {all.length ? all.map((z) => <button type="button" key={z} onClick={() => { setItemDesc(i.description); setSize(z); }} data-size-chip={`${i.description}|${z}`}
              className={`px-1.5 py-0.5 rounded border ${checkedKey(i.description, z) ? "bg-emerald-100 border-emerald-300 text-emerald-800" : "bg-white border-stone-300 text-stone-700"} ${itemDesc === i.description && sz === z ? "ring-2 ring-indigo-400" : ""}`}>{z}</button>)
              : <span className="text-stone-400">no sizes entered yet</span>}
          </div>); })}
      </div>
      <div className="grid md:grid-cols-[1fr_auto] gap-4 mb-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Garment inspected"><select className={inputCls} value={itemDesc} onChange={(e) => { setItemDesc(e.target.value); setSize(""); }} aria-label="Garment">{(order.items || []).map((i) => { const all = sizesOfItem(order, plans, i.description); const n = all.filter((z) => checkedKey(i.description, z)).length; return <option key={i.description} value={i.description}>{i.description}{all.length ? ` (${n}/${all.length} sizes checked)` : ""}</option>; })}</select></Field>
          <Field label="Size of this piece">
            {sizeOpts.length ? <select className={inputCls} value={sz} onChange={(e) => setSize(e.target.value)} aria-label="Size">{sizeOpts.map((x) => <option key={x} value={x}>{x}{checkedKey(itemDesc, x) ? "  ✓ checked" : ""}</option>)}</select> : <input className={inputCls} value={size} onChange={(e) => setSize(e.target.value)} placeholder="e.g. 34" aria-label="Size" />}
          </Field>
        </div>
        {s && s.enabled !== false && kind !== "other" && (
          <div className="text-center" data-g1-reference><div className="text-[11px] text-stone-500 mb-0.5">Approved image — compare the piece with this</div><div className="border border-stone-200 rounded-lg p-1 inline-block"><GarmentArt kind={kind} spec={s} width={kind === "tshirt" ? 120 : 90} /></div>
            <div className="flex flex-wrap gap-1 justify-center max-w-[220px] mt-1">{swatchesFor(kind, s).map(([l, n, h]) => <Swatch key={l} label={l} name={n} hex={h} />)}</div></div>
        )}
      </div>
      {!s && <p className="text-xs text-amber-700 mb-2">No order spec / image saved for this order (Orders → Spec). The checks below still apply.</p>}

      <div className="text-xs font-semibold uppercase text-stone-500 mb-1">Size chart vs actual measurement</div>
      <MeasureTable rows={rows} setRows={setRows} cols={1} />
      {hasLengthCheck(ckind) && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2 items-end">
          <Field label={`${noun} length BEFORE attaching stripes (cm)`}><input className={inputCls} inputMode="decimal" value={lenBefore} onChange={(e) => setLenBefore(e.target.value)} aria-label="Length before stripes" /></Field>
          <Field label={`${noun} length AFTER attaching stripes (cm)`}><input className={inputCls} inputMode="decimal" value={lenAfter} onChange={(e) => setLenAfter(e.target.value)} aria-label="Length after stripes" /></Field>
          <p className={`text-xs mb-3 ${lenDiff == null ? "text-stone-400" : Math.abs(lenDiff) <= 0.5 ? "text-emerald-700" : "text-rose-700"}`}>{lenDiff == null ? "Enter both lengths" : Math.abs(lenDiff) <= 0.5 ? `Same length (difference ${lenDiff.toFixed(1)} cm)` : `${noun} became ${lenDiff > 0 ? "shorter" : "longer"} by ${Math.abs(lenDiff).toFixed(1)} cm after the stripes`}</p>
        </div>
      )}

      <div className="space-y-2 my-3" data-g1-checks>
        {defs.map((c) => (
          <div key={c.key} className="border border-stone-200 rounded-lg p-2.5">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="min-w-0"><div className="text-sm font-medium">{c.label}</div><div className="text-[11px] text-stone-400">{auto[c.key] ? "Filled automatically from the measurements above." : c.hint}</div></div>
              <Pass v={res(c.key)} disabled={!!auto[c.key]} set={(v) => setAnswers((a0) => ({ ...a0, [c.key]: { ...a0[c.key], result: v } }))} />
            </div>
            {(res(c.key) === "Fail" || answers[c.key]?.note) && !auto[c.key] && <input className="mt-2 w-full border border-stone-300 rounded px-2 py-1 text-xs" placeholder={res(c.key) === "Fail" ? "What is wrong?" : "Note"} value={answers[c.key]?.note || ""} onChange={(e) => { const v = e.target.value; setAnswers((a0) => ({ ...a0, [c.key]: { ...a0[c.key], note: v } })); }} />}
          </div>
        ))}
      </div>
      <Field label="Photos of the first piece"><PhotoPicker prefix={`gate/${order.id}`} paths={photos} onChange={setPhotos} label="photo" /></Field>
      <Field label="Comments (required if rejecting)"><textarea rows={2} className={inputCls} value={comments} onChange={(e) => setComments(e.target.value)} aria-label="Comments" /></Field>
      {!canApprove && <p className="text-xs text-amber-700 mb-2">{failed.length > 0 ? `${failed.length} check(s) failed — approval is blocked.` : `${unanswered.length} check(s) still need an answer.`}</p>}
      <div className="flex justify-end gap-2 flex-wrap"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn variant="ghost" onClick={() => submit("Rejected")} disabled={busy}>Reject first piece</Btn><Btn onClick={() => submit("Approved")} disabled={busy || !canApprove}>{busy ? "Saving…" : "Approve — team lead can start"}</Btn></div>
    </WideModal>
  );
}

// ---------------------------------------------------------------------------------------------------- Gate 2
function Gate2Modal({ order, flow, spec, plans, onClose, onSaved }) {
  const lot = totalOf(flow.tl_completed) || (order.items || []).reduce((t, i) => t + (Number(i.quantity) || 0), 0);
  const plan = aqlPlan(lot);
  const [answers, setAnswers] = useState({});
  const [sev, setSev] = useState({});
  const kinds = [...new Set((order.items || []).map((i) => kindOf(i.description)).filter((k) => k !== "other"))];
  const [m, setM] = useState(() => Object.fromEntries(kinds.map((k) => { const plan0 = plans.find((p) => kindOf(p.item_description) === k); const sizes = sortSizes(Object.keys(toPlain(plan0?.sizes))); const sz0 = sizes[Math.floor(sizes.length / 2)] || ""; return [k, { size: sz0, rows: chartRows(k, sz0) }]; })));
  const [found, setFound] = useState({ critical: "", major: "", minor: "" });
  const [comments, setComments] = useState("");
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const pomPass = (() => { const all = kinds.map((k) => measureSummary(m[k].rows)).filter(Boolean); return all.length ? (all.every((x) => x === "Pass") ? "Pass" : "Fail") : null; })();
  const auto = { pom: pomPass };
  const res = (k) => auto[k] || answers[k]?.result || "";
  const unanswered = G2_CHECKS.filter((c) => !res(c.key));
  const fails = G2_CHECKS.filter((c) => res(c.key) === "Fail");
  const failsBy = (s) => fails.filter((c) => (sev[c.key] || "Minor") === s).length;
  const crit = found.critical === "" ? failsBy("Critical") : Number(found.critical), maj = found.major === "" ? failsBy("Major") : Number(found.major), min = found.minor === "" ? failsBy("Minor") : Number(found.minor);
  const withinAql = plan && crit <= plan.acCritical && maj <= plan.acMajor && min <= plan.acMinor;
  const canApprove = unanswered.length === 0 && withinAql && fails.every((c) => (answers[c.key]?.note || "").trim());

  const submit = async (decision) => {
    if (decision === "Rejected" && !comments.trim()) return alert("Write the reason for rejecting in the comments box.");
    if (decision === "Approved" && !canApprove) return;
    setBusy(true);
    const checks = G2_CHECKS.map((c) => ({ key: c.key, section: c.section, label: c.label, result: res(c.key), severity: res(c.key) === "Fail" ? sev[c.key] || "Minor" : "", note: answers[c.key]?.note || "" }));
    const meas = kinds.flatMap((k) => packMeasure(KIND_LABEL[k], m[k].size, m[k].rows));
    const { data, error } = await supabase.rpc("submit_gate_check", { p_order: order.id, p_gate: "G2", p_item: null, p_size: null, p_decision: decision, p_checks: checks, p_measurements: meas, p_aql: { ...plan, critical: crit, major: maj, minor: min }, p_comments: comments, p_photos: photos });
    setBusy(false);
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    onSaved(); onClose();
  };
  return (
    <WideModal title={`Gate 2 — final checklist — ${order.order_number} · ${order.customer_name}`} onClose={onClose}>
      <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm mb-3" data-aql>
        <b>AQL sampling</b> (general inspection level II, normal): lot <b>{lot}</b> pcs → inspect <b>{plan?.sample}</b> pieces (code {plan?.code}). Acceptable defects — Critical {plan?.acCritical}, Major (AQL 2.5) {plan?.acMajor}, Minor (AQL 4.0) {plan?.acMinor}. Reference values; the checklist result below decides.
      </div>

      {kinds.map((k) => (
        <div key={k} className="mb-3">
          <div className="flex items-center gap-3 mb-1 flex-wrap"><div className="text-xs font-semibold uppercase text-stone-500">{KIND_LABEL[k]} — measurements of sample pieces</div>
            <label className="text-xs text-stone-500">Size <input className="w-16 border border-stone-300 rounded px-1 py-0.5 text-center" value={m[k].size} onChange={(e) => setM({ ...m, [k]: { size: e.target.value, rows: chartRows(k, e.target.value) } })} aria-label={`${k} size`} /></label>
            {spec[k] && spec[k].enabled !== false && <div className="border border-stone-200 rounded p-0.5 bg-white"><GarmentArt kind={k} spec={spec[k]} width={k === "tshirt" ? 56 : 44} /></div>}</div>
          <MeasureTable rows={m[k].rows} setRows={(rows) => setM({ ...m, [k]: { ...m[k], rows } })} cols={3} />
        </div>
      ))}

      <div className="space-y-3" data-g2-sections>
        {G2_SECTIONS.map((s) => (
          <div key={s.id} className="border border-stone-200 rounded-lg">
            <div className="bg-stone-50 px-3 py-1.5 text-sm font-semibold rounded-t-lg">{s.title}</div>
            <div className="divide-y divide-stone-100">
              {s.checks.map(([key, text]) => (
                <div key={key} className="px-3 py-2">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="text-sm min-w-0">{text}{auto[key] ? <span className="text-[11px] text-stone-400"> · from the measurement tables</span> : null}</div>
                    <div className="flex items-center gap-2">
                      {res(key) === "Fail" && <select className="text-xs border border-stone-300 rounded px-1 py-1" value={sev[key] || "Minor"} onChange={(e) => setSev({ ...sev, [key]: e.target.value })} aria-label="Severity">{SEVERITY.map((x) => <option key={x}>{x}</option>)}</select>}
                      <Pass v={res(key)} disabled={!!auto[key]} set={(v) => setAnswers((a0) => ({ ...a0, [key]: { ...a0[key], result: v } }))} />
                    </div>
                  </div>
                  {res(key) === "Fail" && !auto[key] && <input className="mt-1.5 w-full border border-stone-300 rounded px-2 py-1 text-xs" placeholder="What is wrong? (required)" value={answers[key]?.note || ""} onChange={(e) => { const v = e.target.value; setAnswers((a0) => ({ ...a0, [key]: { ...a0[key], note: v } })); }} />}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3 mt-3">
        {[["critical", "Critical defective pcs"], ["major", "Major defective pcs"], ["minor", "Minor defective pcs"]].map(([k, l]) => (
          <Field key={k} label={`${l} (auto: ${failsBy(k[0].toUpperCase() + k.slice(1))} failed checks)`}><input className={inputCls} inputMode="numeric" value={found[k]} onChange={(e) => setFound({ ...found, [k]: e.target.value })} placeholder={String(failsBy(k[0].toUpperCase() + k.slice(1)))} aria-label={l} /></Field>
        ))}
      </div>
      <div className={`text-xs mb-3 ${withinAql ? "text-emerald-700" : "text-rose-700"}`} data-aql-result>{withinAql ? `Defects (critical ${crit}, major ${maj}, minor ${min}) are within the acceptable limits.` : `Defects (critical ${crit}, major ${maj}, minor ${min}) exceed the acceptable limits — the lot cannot be approved; reject it for rework.`}</div>
      <Field label="Photos (defects, packing, labels)"><PhotoPicker prefix={`gate/${order.id}`} paths={photos} onChange={setPhotos} label="photo" /></Field>
      <Field label="Comments (required if rejecting)"><textarea rows={2} className={inputCls} value={comments} onChange={(e) => setComments(e.target.value)} aria-label="Comments" /></Field>
      {unanswered.length > 0 && <p className="text-xs text-amber-700 mb-2">{unanswered.length} check(s) still need an answer.</p>}
      <div className="flex justify-end gap-2 flex-wrap"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn variant="ghost" onClick={() => submit("Rejected")} disabled={busy}>Reject lot</Btn><Btn onClick={() => submit("Approved")} disabled={busy || !canApprove}>{busy ? "Saving…" : "Approve — send to final inspection (Gate 3)"}</Btn></div>
    </WideModal>
  );
}

// ---------------------------------------------------------------------------------------------------- printable report
export function GateReport({ order, check, history, spec, photos, onClose, lang: lang0 }) {
  const [st, setSt] = useState({});
  const [lang, setLang] = useState(lang0 || (() => { try { return localStorage.getItem("gateLang") || "en"; } catch { return "en"; } })());
  const te = lang === "te";
  const t = (s) => (te && UI_TE[s]) || s; // Telugu for fixed phrases
  const pickLang = (l) => { setLang(l); try { localStorage.setItem("gateLang", l); } catch { /* ignore */ } };
  useEffect(() => { supabase.from("settings").select("*").eq("id", 1).single().then(({ data }) => setSt(data || {})); }, []);
  const list = history || [check];
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 flex justify-between items-center gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <span className="text-sm text-stone-600 px-2">{list[0]?.blank ? "Blank inspection sheet" : "Quality check report"} — {order.order_number}</span>
        <div className="flex gap-2 items-center">
          <div className="inline-flex rounded-lg border border-stone-300 overflow-hidden text-xs" data-testid="gate-lang">
            {[["en", "English"], ["te", "తెలుగు"]].map(([k, l]) => <button key={k} onClick={() => pickLang(k)} className={`px-3 py-1.5 ${lang === k ? "bg-indigo-900 text-white" : "bg-white text-stone-700"}`}>{l}</button>)}
          </div><Btn variant="ghost" onClick={onClose}><X size={14} /> Close</Btn><Btn onClick={() => window.print()}><Printer size={14} /> Print / Save PDF</Btn></div>
      </div>
      <div id="print-gate" className="print-page max-w-3xl mx-auto p-4 text-[12.5px]" style={te ? { fontFamily: "'Noto Sans Telugu', 'Nirmala UI', Gautami, 'Segoe UI', sans-serif" } : undefined} data-lang={lang}>
        <PrintFrame header={<PrintHeader name={st.business_name || "T AND P TEXTILES"} address={st.address} phone={st.phone} gstin={st.gstin} />}>
          {list.map((c, idx) => {
            const kind = kindOf(c.item_description);
            const sections = c.gate === "G2" ? G2_SECTIONS.map((s) => [s.title, (c.checks || []).filter((x) => x.section === s.title), te ? SECTION_TE[s.id] : s.title]) : [["Checklist", c.checks || [], t("Checklist")]];
            return (
              <div key={c.id} className={idx > 0 ? "mt-6 pt-4 border-t-2 border-stone-300 avoid-break" : ""} data-gate-report>
                <h2 className="text-center text-base font-bold tracking-wide mb-2">{t(c.gate === "G1" ? "QUALITY GATE 1 — FIRST PIECE INSPECTION" : c.gate === "G3" ? "QUALITY GATE 3 — FINAL INSPECTION" : "QUALITY GATE 2 — FINAL CHECKLIST")}</h2>
                <div className="overflow-x-auto max-w-full"><table className="w-full text-xs border-collapse mb-2"><tbody>
                  <tr><td className="border border-stone-400 px-2 py-1 bg-stone-50 w-24">{t("Order")}</td><td className="border border-stone-400 px-2 py-1 font-semibold">{order.order_number} — {order.customer_name}</td><td className="border border-stone-400 px-2 py-1 bg-stone-50 w-24">{t("Decision")}</td><td className={`border border-stone-400 px-2 py-1 font-bold ${c.decision === "Approved" ? "text-emerald-700" : "text-rose-700"}`}>{c.blank ? "☐ " + t("APPROVED") + "   ☐ " + t("REJECTED") : t(c.decision.toUpperCase())}</td></tr>
                  <tr><td className="border border-stone-400 px-2 py-1 bg-stone-50">{t(c.gate === "G1" ? "Garment / size" : "Lot")}</td><td className="border border-stone-400 px-2 py-1">{c.gate === "G1" ? `${c.item_description || "—"} · ${t("size")} ${c.size || "—"}` : `${c.aql?.lot || "—"} ${t("pcs")} · ${t("sample")} ${c.aql?.sample || "—"} (${t("AQL code")} ${c.aql?.code || "—"})`}</td><td className="border border-stone-400 px-2 py-1 bg-stone-50">{t("Inspected by")}</td><td className="border border-stone-400 px-2 py-1">{c.blank ? "" : <>{c.inspected_by_name || "—"} · {fmtT(c.created_at)}</>}</td></tr>
                </tbody></table></div>
                {c.gate === "G1" && spec[kind] && spec[kind].enabled !== false && kind !== "other" && (
                  <div className="avoid-break border border-stone-400 rounded p-2 flex gap-3 items-center mb-2"><GarmentArt kind={kind} spec={spec[kind]} width={kind === "tshirt" ? 110 : 80} />
                    <div className="flex flex-wrap gap-1">{swatchesFor(kind, spec[kind]).map(([l, n, h]) => <Swatch key={l} label={l} name={n} hex={h} />)}</div>
                    {(photos[kind] || []).slice(0, 1).map((p) => <SignedImg key={p} path={p} className="w-24 h-24 object-cover border border-stone-300 ml-auto" />)}</div>
                )}
                {(c.measurements || []).length > 0 && (
                  <div className="overflow-x-auto max-w-full"><table className="w-full text-xs border-collapse mb-2 avoid-break"><thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1.5 py-1 text-left">{t("Measurement (cm)")}</th><th className="border border-stone-400 px-1.5">{t("Size chart")}</th><th className="border border-stone-400 px-1.5">{t("± Tol")}</th><th className="border border-stone-400 px-1.5">{t("Actual")}</th><th className="border border-stone-400 px-1.5">{t("Result")}</th></tr></thead>
                    <tbody>{c.measurements.map((r, i) => <tr key={i}><td className="border border-stone-400 px-1.5 py-0.5">{r.item && c.gate === "G2" ? `${r.item} ${r.size ? `(${r.size}) ` : ""}` : ""}{r.point}</td><td className="border border-stone-400 text-center font-mono">{r.chart}</td><td className="border border-stone-400 text-center font-mono">{r.tol}</td><td className={`border border-stone-400 text-center font-mono ${c.blank ? "h-7 w-40" : ""}`}>{(r.actual || []).join(" / ")}</td><td className={`border border-stone-400 text-center font-semibold ${c.blank ? "w-24" : ""} ${r.ok ? "text-emerald-700" : "text-rose-700"}`}>{c.blank ? "" : t(r.ok ? "OK" : "Out")}</td></tr>)}</tbody></table></div>
                )}
                {sections.map(([title, rows, shownTitle]) => rows.length > 0 && (
                  <div className="overflow-x-auto max-w-full"><table key={title} className="w-full text-xs border-collapse mb-2"><thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1.5 py-1 text-left" colSpan={4}>{shownTitle}</th></tr></thead>
                    <tbody>{rows.map((r) => <tr key={r.key}><td className="border border-stone-400 px-1.5 py-0.5">{te ? (CHECK_TE[r.key] || r.label) : r.label}</td><td className={`border border-stone-400 px-1.5 text-center font-semibold ${c.blank ? "w-32 whitespace-nowrap h-7" : "w-14"} ${r.result === "Fail" ? "text-rose-700" : r.result === "Pass" ? "text-emerald-700" : "text-stone-500"}`}>{c.blank ? `☐ ${t("Pass")}  ☐ ${t("Fail")}` : t(r.result === "NA" ? "N/A" : r.result)}</td><td className="border border-stone-400 px-1.5 w-16 text-center">{r.severity ? t(r.severity) : ""}</td><td className="border border-stone-400 px-1.5 w-44">{r.note}</td></tr>)}</tbody></table></div>
                ))}
                {c.blank && <div className="avoid-break mt-2">
                  {c.gate === "G2" && <p className="text-xs mb-2"><b>{t("Defects found")}:</b> {t("Critical")} ____ ({t("allowed")} {c.aql?.acCritical}), {t("Major")} ____ ({t("allowed")} {c.aql?.acMajor}), {t("Minor")} ____ ({t("allowed")} {c.aql?.acMinor}).</p>}
                  <div className="text-xs"><b>{t("Comments")}:</b><div className="border-b border-stone-400 h-6" /><div className="border-b border-stone-400 h-6" /></div>
                </div>}
                {c.gate === "G2" && !c.blank && c.aql?.sample && <p className="text-xs mb-1"><b>{t("Defects found")}:</b> {t("Critical")} {c.aql.critical ?? 0} ({t("allowed")} {c.aql.acCritical}), {t("Major")} {c.aql.major ?? 0} ({t("allowed")} {c.aql.acMajor}), {t("Minor")} {c.aql.minor ?? 0} ({t("allowed")} {c.aql.acMinor}).</p>}
                {c.comments && <p className="text-xs"><b>{t("Comments")}:</b> {c.comments}</p>}
                {(c.photos || []).length > 0 && <div className="flex gap-2 flex-wrap mt-1">{c.photos.slice(0, 4).map((p) => <SignedImg key={p} path={p} className="w-24 h-24 object-cover border border-stone-300" />)}</div>}
              </div>
            );
          })}
          <div className={`avoid-break grid grid-cols-3 gap-6 text-xs text-center ${list[0]?.blank ? "mt-10" : "mt-3"}`}>{["Quality inspector", "Production manager", "Team lead"].map((s) => <div key={s} className="border-t border-stone-700 pt-1">{t(s)}{list[0]?.blank && <div className="text-stone-500 mt-0.5">{t("Date")}: ____ / ____ / ______</div>}</div>)}</div>
          {list[0]?.blank && <p className="text-[11px] text-stone-500 text-center mt-3">{t("After signing, enter the result and approve in the system.")}</p>}
        </PrintFrame>
      </div>
    </PrintSheet>
  );
}
