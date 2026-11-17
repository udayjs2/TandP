import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { inputCls, Btn } from "./ui";
import { sortSizes } from "../lib/measurements";
import { evenNumbersBetween } from "../lib/garments";

// plan keys look like "T-32" (garment prefix + size) or "XL"; the editor works on plain sizes
export const plainSize = (k) => { const i = String(k).indexOf("-"); return i > 0 && /^[A-Za-z]+$/.test(k.slice(0, i)) ? k.slice(i + 1) : String(k); };
export const planKey = (prefix, size) => (prefix ? `${prefix}-${size}` : String(size));
export const toPlain = (keyed = {}) => { const o = {}; Object.entries(keyed).forEach(([k, v]) => { o[plainSize(k)] = (o[plainSize(k)] || 0) + (Number(v) || 0); }); return o; };
export const toKeyed = (plain = {}, prefix = "") => Object.fromEntries(Object.entries(plain).filter(([, v]) => Number(v) > 0).map(([s, v]) => [planKey(prefix, s), Number(v)]));
export const totalOf = (m = {}) => Object.values(m).reduce((t, v) => t + (Number(v) || 0), 0);

// spread an order quantity over the order item's size range (used only as a starting point)
export function spreadQuantity(qty, sizes) {
  const q = Number(qty) || 0;
  if (!q || !sizes?.length) return {};
  const base = Math.floor(q / sizes.length); let rem = q - base * sizes.length;
  const o = {};
  sizes.forEach((s) => { o[s] = base + (rem-- > 0 ? 1 : 0); });
  return o;
}

// Size-wise quantity editor: add a range ("32 to 44, 10 each"), edit single sizes, remove sizes.
export function SizePlanEditor({ sizes = {}, onChange, disabled = false, unit = "pcs" }) {
  const [r, setR] = useState({ from: "", to: "", qty: "" });
  const [one, setOne] = useState({ size: "", qty: "" });
  const list = sortSizes(Object.keys(sizes));
  const set = (s, v) => onChange({ ...sizes, [s]: v === "" ? "" : Math.max(0, Number(v) || 0) });
  const del = (s) => { const n = { ...sizes }; delete n[s]; onChange(n); };
  const addRange = () => {
    const l = evenNumbersBetween(r.from, r.to);
    if (!l.length || !(Number(r.qty) >= 0)) return alert("Enter the first size, the last size and the pieces for each size (even sizes only: 32, 34 … 44).");
    const n = { ...sizes }; l.forEach((s) => (n[s] = Number(r.qty) || 0)); onChange(n);
  };
  const addOne = () => { if (!one.size.trim()) return; onChange({ ...sizes, [one.size.trim().toUpperCase()]: Number(one.qty) || 0 }); setOne({ size: "", qty: "" }); };
  return (
    <div className="space-y-2" data-size-plan>
      {!disabled && (
        <div className="flex items-end gap-1.5 flex-wrap text-xs">
          <label className="text-stone-500">From size<input className={`${inputCls}`} style={{ width: 64 }} inputMode="numeric" value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} aria-label="Range from" /></label>
          <label className="text-stone-500">To size<input className={`${inputCls}`} style={{ width: 64 }} inputMode="numeric" value={r.to} onChange={(e) => setR({ ...r, to: e.target.value })} aria-label="Range to" /></label>
          <label className="text-stone-500">Pieces each<input className={`${inputCls}`} style={{ width: 80 }} inputMode="numeric" value={r.qty} onChange={(e) => setR({ ...r, qty: e.target.value })} aria-label="Range pieces each" /></label>
          <Btn variant="ghost" onClick={addRange}><Plus size={13} /> Add range</Btn>
          <span className="text-stone-300 mx-1">|</span>
          <label className="text-stone-500">Single size<input className={`${inputCls}`} style={{ width: 64 }} value={one.size} onChange={(e) => setOne({ ...one, size: e.target.value })} placeholder="XL / 30" aria-label="Single size" /></label>
          <label className="text-stone-500">Pcs<input className={`${inputCls}`} style={{ width: 64 }} inputMode="numeric" value={one.qty} onChange={(e) => setOne({ ...one, qty: e.target.value })} aria-label="Single size pieces" /></label>
          <Btn variant="ghost" onClick={addOne}><Plus size={13} /> Add</Btn>
        </div>
      )}
      {list.length === 0 ? <p className="text-xs text-stone-400">No sizes yet.</p> : (
        <div className="flex flex-wrap gap-1.5">
          {list.map((s) => (
            <div key={s} className="border border-stone-200 rounded-lg px-1.5 py-1 text-center bg-stone-50" data-size-cell={s}>
              <div className="text-[11px] font-mono font-semibold text-stone-600 flex items-center justify-center gap-1">{s}{!disabled && <button type="button" onClick={() => del(s)} className="text-stone-300 hover:text-rose-600" title="Remove size"><Trash2 size={10} /></button>}</div>
              <input className="w-14 text-center text-sm border border-stone-300 rounded px-1 py-0.5 bg-white" inputMode="numeric" disabled={disabled} value={sizes[s]} onChange={(e) => set(s, e.target.value)} aria-label={`Size ${s} ${unit}`} />
            </div>
          ))}
        </div>
      )}
      <div className="text-xs text-stone-500">Total <b className="text-stone-800">{totalOf(sizes)}</b> {unit}</div>
    </div>
  );
}
