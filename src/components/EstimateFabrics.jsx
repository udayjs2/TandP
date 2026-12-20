import { useState } from "react";
import { Plus, Trash2, Save, Pencil, X } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import { garmentsOf } from "../lib/estimate";

// CRM & Sales → Price Estimate → "Fabrics & colours": the fabrics from the vendors' swatch books, the colours each comes in,
// and either a rate per kg / metre or a fixed fabric cost per piece for each garment.
const blank = () => ({ id: null, name: "", vendor: "", unit: "kg", rate: "", colors: "", piece: {} });
const splitColors = (t) => [...new Set(String(t || "").split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean))];

export default function EstimateFabrics({ profile, fabrics, settings, onChanged }) {
  const GARMENTS = garmentsOf(settings);
  const [f, setF] = useState(blank());
  const [msg, setMsg] = useState("");
  const swatch = (fabrics || []).filter((x) => x.source === "swatch");

  const edit = (x) => setF({ id: x.sw_id, name: x.name || "", vendor: x.vendor || "", unit: x.unit || "kg", rate: x.rate || "", colors: (x.colors || []).join(", "), piece: Object.fromEntries(Object.entries(x.piece_cost || {}).map(([k, v]) => [k, v])) });
  const save = async () => {
    if (!f.name.trim()) return setMsg("Enter the fabric name.");
    const piece = Object.fromEntries(Object.entries(f.piece).map(([k, v]) => [k, Number(v) || 0]).filter(([, v]) => v > 0));
    const row = { name: f.name.trim(), vendor: f.vendor.trim() || null, unit: f.unit, rate: Number(f.rate) || 0, colors: splitColors(f.colors), piece_cost: piece, updated_at: new Date().toISOString(), updated_by: profile?.name || null };
    const { error } = f.id ? await supabase.from("estimate_fabrics").update(row).eq("id", f.id) : await supabase.from("estimate_fabrics").insert(row);
    if (error) return setMsg(error.message);
    setMsg(`${row.name} saved.`); setF(blank()); onChanged?.();
  };
  const del = async (x) => {
    if (!confirm(`Delete ${x.name}? Saved estimates keep their prices.`)) return;
    const { error } = await supabase.from("estimate_fabrics").delete().eq("id", x.sw_id);
    setMsg(error ? error.message : `${x.name} deleted.`); if (!error) { if (f.id === x.sw_id) setF(blank()); onChanged?.(); }
  };

  return (
    <Card className="p-4" data-testid="estimate-fabrics">
      <div className="font-semibold mb-1">Fabrics &amp; colours (swatch books)</div>
      <p className="text-[11px] text-stone-500 mb-2">Add each fabric from the vendors' swatch books with the colours it comes in. Give either a fixed fabric cost per piece (as in your cost sheets) for the garments it is used for, or a rate per kg / metre and the estimate works out the fabric per piece.</p>
      {msg && <p className="text-xs text-indigo-700 mb-2" data-testid="fab-msg">{msg}</p>}
      <div className="divide-y divide-stone-100 mb-3">
        {swatch.map((x) => (
          <div key={x.key} className="py-2 flex items-center gap-2 flex-wrap text-sm" data-testid="swatch-row">
            <div className="flex-1 min-w-[12rem]">
              <div className="font-medium">{x.name}{x.vendor ? <span className="text-stone-400 font-normal"> · {x.vendor}</span> : null}</div>
              <div className="text-xs text-stone-500">
                {(x.colors || []).length ? `Colours: ${x.colors.join(", ")}` : "No colours added yet"}
                {" · "}{Object.entries(x.piece_cost || {}).map(([g, v]) => `${(GARMENTS.find((a) => a[0] === g) || [])[1] || g} ₹${v}/piece`).join(", ") || (x.rate > 0 ? `₹${x.rate} per ${x.unit}` : "no cost yet")}
              </div>
            </div>
            <Btn variant="ghost" onClick={() => edit(x)}><Pencil size={13} /> Edit</Btn>
            <button className="text-stone-400 hover:text-rose-600" onClick={() => del(x)} aria-label={`Delete ${x.name}`}><Trash2 size={14} /></button>
          </div>
        ))}
        {swatch.length === 0 && <p className="text-sm text-stone-400 py-1">No swatch-book fabric yet.</p>}
      </div>
      <div className="border-t border-stone-100 pt-3">
        <div className="text-xs font-semibold text-stone-600 mb-1">{f.id ? `Editing ${f.name || "fabric"}` : "Add a fabric"}</div>
        <div className="grid sm:grid-cols-3 gap-x-3">
          <Field label="Fabric name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Mars, Locosto, Superpoly" data-testid="fab-name" /></Field>
          <Field label="Vendor (optional)"><input className={inputCls} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
          <Field label="Colours available (comma separated)"><input className={inputCls} value={f.colors} onChange={(e) => setF({ ...f, colors: e.target.value })} placeholder="Navy, Sky blue, Maroon" data-testid="fab-colors" /></Field>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-3">
          <Field label="Rate ₹"><input className={inputCls} inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
          <Field label="per"><select className={inputCls} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="kg">kg</option><option value="m">metre</option></select></Field>
          {GARMENTS.map(([g, t]) => <Field key={g} label={`${t}: fabric ₹ / piece`}><input className={inputCls} inputMode="decimal" value={f.piece[g] ?? ""} onChange={(e) => setF({ ...f, piece: { ...f.piece, [g]: e.target.value } })} aria-label={`Fabric cost per ${t}`} data-testid={`fab-piece-${g}`} /></Field>)}
        </div>
        <div className="flex gap-2">
          <Btn onClick={save}>{f.id ? <><Save size={14} /> Save changes</> : <><Plus size={14} /> Add fabric</>}</Btn>
          {f.id && <Btn variant="ghost" onClick={() => setF(blank())}><X size={14} /> Cancel</Btn>}
        </div>
      </div>
    </Card>
  );
}
