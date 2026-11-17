import { useEffect, useMemo, useState } from "react";
import { Printer, Send, RotateCcw } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn } from "./ui";
import { SizePlanEditor, toPlain, toKeyed, totalOf } from "./SizePlan";
import { OrderPrintModal } from "./OrderPrint";
import { sizeCounts } from "../lib/measurements";
import { kindOf } from "../lib/orderSpec";
import { garmentOfItem } from "../lib/garments";

const SEND_ROLES = ["admin", "hr", "gm", "pm", "tl", "cutting_master", "sales_manager"];

// Measurements → "Cutting sheet": size-wise pieces per garment, printable (with garment image) and sent to the cutting master.
export default function CuttingSheet({ order, items, records, students, profile }) {
  const orderItems = order?.items || [];
  const [garments, setGarments] = useState([]);
  const [plans, setPlans] = useState([]);
  const [rows, setRows] = useState([]); // [{ desc, source, counts(plain), fromMeasure }]
  const [msg, setMsg] = useState("");
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);

  const measureCounts = (name) => sizeCounts(records, name);
  const matchMeasureItem = (desc) => {
    const k = kindOf(desc);
    return items.find((m) => m.name.toLowerCase() === String(desc).toLowerCase()) || (k !== "other" ? items.find((m) => kindOf(m.name) === k) : null);
  };
  const classRowsFor = (name) => {
    const byStudent = Object.fromEntries(students.map((s) => [s.id, s]));
    const classes = [...new Set(records.filter((r) => r.item === name && r.size).map((r) => byStudent[r.student_id]?.class_name || "—"))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    return classes.map((c) => { const v = {}; records.filter((r) => r.item === name && r.size && (byStudent[r.student_id]?.class_name || "—") === c).forEach((r) => (v[r.size] = (v[r.size] || 0) + 1)); return { label: `Class ${c}`, values: v }; });
  };

  const load = async () => {
    if (!order) return;
    const [{ data: gt }, { data: pl }] = await Promise.all([
      supabase.from("garment_types").select("id, name, models, size_prefix").eq("active", true),
      supabase.from("order_cutting_plans").select("*").eq("order_id", order.id),
    ]);
    setGarments(gt || []); setPlans(pl || []);
    const list = orderItems.map((it) => {
      const saved = (pl || []).find((p) => p.item_description === it.description);
      const m = matchMeasureItem(it.description);
      return { desc: it.description, qty: it.quantity, measureItem: m?.name || null, counts: saved ? toPlain(saved.sizes) : m ? measureCounts(m.name) : {}, source: saved ? saved.source : m ? "measurements" : "manual", saved: !!saved, item: it };
    });
    items.forEach((m) => { if (!list.some((r) => r.measureItem === m.name) && Object.keys(measureCounts(m.name)).length) list.push({ desc: m.name, qty: null, measureItem: m.name, counts: measureCounts(m.name), source: "measurements", saved: false, item: null }); });
    setRows(list);
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [order?.id, records.length, items.length]);

  const setCounts = (i, counts) => setRows((r) => r.map((x, k) => (k === i ? { ...x, counts, source: x.source === "measurements" ? "measurements (edited)" : x.source } : x)));
  const reload = (i) => setRows((r) => r.map((x, k) => (k === i && x.measureItem ? { ...x, counts: measureCounts(x.measureItem), source: "measurements" } : x)));
  const canSend = SEND_ROLES.includes(profile?.role);
  const sendable = rows.filter((r) => totalOf(r.counts) > 0);

  const send = async () => {
    if (!sendable.length) return alert("Add the size-wise quantity for at least one garment.");
    setBusy(true);
    for (const r of sendable) {
      const prefix = garmentOfItem(r.item || { description: r.desc }, garments)?.size_prefix || "";
      const keyed = toKeyed(r.counts, prefix);
      const ex = plans.find((p) => p.item_description === r.desc);
      const base = { order_id: order.id, item_description: r.desc, sizes: keyed, source: r.source.startsWith("measurements") ? "measurements" : "manual", sent_by: profile?.name || null, sent_at: new Date().toISOString() };
      const { error } = ex ? await supabase.from("order_cutting_plans").update({ ...base, original_sizes: keyed, modified_by: null, modified_at: null }).eq("id", ex.id) : await supabase.from("order_cutting_plans").insert({ ...base, original_sizes: keyed });
      if (error) { setBusy(false); return alert(`Couldn't send:\n${error.message}\n(run supabase/migration_71.sql if the table is missing)`); }
    }
    setBusy(false); setMsg(`Sent to the cutting master (${sendable.length} garment${sendable.length > 1 ? "s" : ""}). They see it in Cutting → Cutting plan and can adjust it.`);
    load();
  };

  const measure = useMemo(() => sendable.map((r) => ({ item: r.desc, counts: r.counts, classRows: r.measureItem ? classRowsFor(r.measureItem) : [] })), [rows]);

  if (!order) return null;
  return (
    <div className="space-y-3" data-cutting-sheet>
      <p className="text-xs text-stone-500">Pieces to cut, size by size. Counts start from the measurements; change them, add a range (e.g. sizes 32 to 44, 10 pieces each) or add spare pieces, then print the sheet (with the garment image) and send it to the cutting master.</p>
      {rows.length === 0 && <Card className="p-6 text-center text-stone-400 text-sm">This order has no items yet.</Card>}
      {rows.map((r, i) => {
        const diff = r.qty != null && totalOf(r.counts) !== Number(r.qty);
        const ex = plans.find((p) => p.item_description === r.desc);
        return (
          <Card key={r.desc} className="p-4 space-y-2" data-sheet-row={r.desc}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div><div className="font-semibold text-sm">{r.desc}{r.qty != null ? <span className="text-xs font-normal text-stone-500"> · order quantity {r.qty}</span> : null}</div>
                <div className="text-[11px] text-stone-500">Source: {r.source}{ex ? ` · last sent by ${ex.sent_by || "—"} on ${String(ex.sent_at).slice(0, 10)}${ex.modified_by ? ` · adjusted by ${ex.modified_by}` : ""}` : " · not sent yet"}</div></div>
              {r.measureItem && <Btn variant="ghost" onClick={() => reload(i)}><RotateCcw size={13} /> Reload from measurements</Btn>}
            </div>
            <SizePlanEditor sizes={r.counts} onChange={(c) => setCounts(i, c)} />
            {diff && <p className="text-[11px] text-amber-700">The order says {r.qty} pieces; this adds up to {totalOf(r.counts)}.</p>}
          </Card>
        );
      })}
      <div className="flex gap-2 flex-wrap items-center">
        <Btn variant="ghost" onClick={() => setPrinting(true)} disabled={!sendable.length}><Printer size={14} /> Print / PDF</Btn>
        {canSend && <Btn onClick={send} disabled={busy || !sendable.length}><Send size={14} /> {busy ? "Sending…" : "Send to cutting master"}</Btn>}
        {msg && <span className="text-sm text-emerald-700" data-send-msg>{msg}</span>}
      </div>
      {printing && <OrderPrintModal orderId={order.id} mode="measure" measure={measure} onClose={() => setPrinting(false)} />}
    </div>
  );
}
