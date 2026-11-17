import { useState } from "react";
import { Printer, Plus, Trash2, Save } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, inputCls } from "./ui";
import { SizePlanEditor, toPlain, toKeyed, totalOf, plainSize } from "./SizePlan";
import { GarmentArt, Swatch, swatchesFor } from "./GarmentArt";
import { OrderPrintModal } from "./OrderPrint";
import { sortSizes } from "../lib/measurements";
import { kindOf } from "../lib/orderSpec";

const prefixOf = (keyed = {}) => { const k = Object.keys(keyed)[0]; if (!k) return ""; const i = k.indexOf("-"); return i > 0 && /^[A-Za-z]+$/.test(k.slice(0, i)) ? k.slice(0, i) : ""; };

// Cutting → "Cutting plan": size-wise counts sent from Measurements / the order spec. The cutting master can change quantities and add items.
export default function CuttingPlanView({ plans, entries, specs, orderLabel, canEdit, profile, onChanged, q }) {
  const [print, setPrint] = useState(null);
  const shown = plans.filter((p) => !q || `${orderLabel(p.order_id)} ${p.item_description}`.toLowerCase().includes(q.toLowerCase()));
  if (!shown.length) return <Card className="p-8 text-center text-stone-400 text-sm">No cutting plan yet. Measurements → Cutting sheet → <b>Send to cutting master</b> (or Orders → Spec) creates one.</Card>;
  return (
    <div className="space-y-3" data-cutting-plans>
      {shown.map((p) => <PlanCard key={p.id} plan={p} entries={entries} spec={specs[p.order_id]} orderLabel={orderLabel(p.order_id)} canEdit={canEdit} profile={profile} onChanged={onChanged} onPrint={() => setPrint(p.order_id)} />)}
      {print && <OrderPrintModal orderId={print} mode="cutting" onClose={() => setPrint(null)} />}
    </div>
  );
}

function PlanCard({ plan, entries, spec, orderLabel, canEdit, profile, onChanged, onPrint }) {
  const [sizes, setSizes] = useState(() => toPlain(plan.sizes));
  const [extra, setExtra] = useState(plan.extra || []);
  const [note, setNote] = useState(plan.note || "");
  const [saving, setSaving] = useState(false);
  const kind = kindOf(plan.item_description);
  const cutMap = {};
  entries.filter((e) => e.order_id === plan.order_id && e.item_description === plan.item_description && e.status !== "Rejected").forEach((e) => Object.entries(toPlain(e.sizes)).forEach(([s, v]) => (cutMap[s] = (cutMap[s] || 0) + v)));
  const all = sortSizes([...new Set([...Object.keys(sizes), ...Object.keys(cutMap)])]);
  const dirty = JSON.stringify(sizes) !== JSON.stringify(toPlain(plan.sizes)) || JSON.stringify(extra) !== JSON.stringify(plan.extra || []) || note !== (plan.note || "");
  const done = totalOf(cutMap), planned = totalOf(sizes);

  const save = async () => {
    setSaving(true);
    const keyed = toKeyed(sizes, prefixOf(plan.sizes) || prefixOf(plan.original_sizes));
    const { error } = await supabase.from("order_cutting_plans").update({ sizes: keyed, extra: extra.filter((x) => x.description && Number(x.quantity) > 0).map((x) => ({ ...x, quantity: Number(x.quantity) })), note: note || null, modified_by: profile?.name || null, modified_at: new Date().toISOString() }).eq("id", plan.id);
    setSaving(false);
    if (error) return alert(`Couldn't save:\n${error.message}`);
    onChanged();
  };
  return (
    <Card className="p-4 space-y-3" data-plan-card={plan.item_description}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="font-semibold text-sm">{orderLabel} · {plan.item_description}</div>
          <div className="text-xs text-stone-500">Sent by {plan.sent_by || "—"} on {String(plan.sent_at).slice(0, 10)}{plan.modified_by ? ` · adjusted by ${plan.modified_by} on ${String(plan.modified_at).slice(0, 10)}` : ""} · planned <b>{planned}</b> · cut so far <b>{done}</b> · balance <b className={planned - done < 0 ? "text-rose-700" : ""}>{planned - done}</b></div>
        </div>
        <Btn variant="ghost" onClick={onPrint}><Printer size={14} /> Print cutting sheet</Btn>
      </div>
      <div className="grid md:grid-cols-[auto_1fr] gap-4">
        {spec && kind !== "other" && spec[kind] && spec[kind].enabled !== false ? (
          <div className="text-center"><div className="border border-stone-200 rounded-lg p-1.5 inline-block bg-white"><GarmentArt kind={kind} spec={spec[kind]} width={110} /></div>
            <div className="flex flex-wrap gap-1 justify-center max-w-[150px] mt-1">{swatchesFor(kind, spec[kind]).map(([l, n, h]) => <Swatch key={l} label={l} name={n} hex={h} />)}</div></div>
        ) : null}
        <div className="space-y-2 min-w-0">
          <SizePlanEditor sizes={sizes} onChange={setSizes} disabled={!canEdit} />
          {all.length > 0 && (
            <div className="overflow-x-auto"><table className="text-xs border-collapse">
              <thead><tr className="bg-stone-50"><th className="border border-stone-200 px-2 py-1 text-left">Size</th>{all.map((s) => <th key={s} className="border border-stone-200 px-2 font-mono">{s}</th>)}</tr></thead>
              <tbody>
                <tr><td className="border border-stone-200 px-2 py-1">Planned</td>{all.map((s) => <td key={s} className="border border-stone-200 px-2 text-center font-mono">{sizes[s] || 0}</td>)}</tr>
                <tr><td className="border border-stone-200 px-2 py-1">Cut</td>{all.map((s) => <td key={s} className="border border-stone-200 px-2 text-center font-mono">{cutMap[s] || 0}</td>)}</tr>
                <tr className="font-semibold"><td className="border border-stone-200 px-2 py-1">Balance</td>{all.map((s) => { const b = (Number(sizes[s]) || 0) - (cutMap[s] || 0); return <td key={s} className={`border border-stone-200 px-2 text-center font-mono ${b < 0 ? "text-rose-700" : b === 0 ? "text-emerald-700" : ""}`}>{b}</td>; })}</tr>
              </tbody></table></div>
          )}
          <div>
            <div className="text-xs font-medium text-stone-600 mb-1">Additional items (spares, samples, extra pieces)</div>
            {extra.map((x, i) => (
              <div key={i} className="flex gap-2 mb-1.5 items-center">
                <input className={`${inputCls} flex-1`} disabled={!canEdit} placeholder="e.g. Spare T-shirts size 36" value={x.description} onChange={(e) => setExtra(extra.map((y, k) => (k === i ? { ...y, description: e.target.value } : y)))} aria-label="Additional item" />
                <input className={`${inputCls}`} style={{ width: 80 }} disabled={!canEdit} inputMode="numeric" placeholder="Qty" value={x.quantity} onChange={(e) => setExtra(extra.map((y, k) => (k === i ? { ...y, quantity: e.target.value } : y)))} aria-label="Additional quantity" />
                {canEdit && <button onClick={() => setExtra(extra.filter((_, k) => k !== i))} className="text-stone-400 hover:text-rose-700"><Trash2 size={14} /></button>}
              </div>
            ))}
            {canEdit && <Btn variant="ghost" onClick={() => setExtra([...extra, { description: "", quantity: "" }])}><Plus size={13} /> Add item</Btn>}
          </div>
          {canEdit && <textarea rows={1} className={inputCls} placeholder="Note to production (optional)" value={note} onChange={(e) => setNote(e.target.value)} />}
          {canEdit && dirty && <Btn onClick={save} disabled={saving}><Save size={14} /> {saving ? "Saving…" : "Save changes"}</Btn>}
        </div>
      </div>
    </Card>
  );
}
