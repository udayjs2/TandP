import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import { fmtMoney } from "../lib/helpers";
import { garmentsOf, COST_ITEMS } from "../lib/estimate";

// CRM & Sales → Material: cost per piece for each dress type, the extras (design / sublimation), fabric per piece and the profit / bargain margins used by Price Estimate.
const COST_FIELDS = [
  ["design_extra", "Design (₹ extra per piece)"], ["sublimation_extra", "Sublimation print (₹ extra per piece)"],
  ["kg_tshirt", "Fabric per T-shirt (kg)"], ["kg_pant", "Fabric per pant (kg)"], ["kg_short", "Fabric per short (kg)"], ["kg_skirt", "Fabric per skirt (kg)"],
  ["m_tshirt", "Fabric per T-shirt (metres)"], ["m_pant", "Fabric per pant (metres)"], ["m_short", "Fabric per short (metres)"], ["m_skirt", "Fabric per skirt (metres)"],
  ["profit_pct", "Profit (% on cost)"], ["bargain_pct", "Bargain cushion (% added to the quote)"],
];

export default function EstimateCosts({ profile, settings, onSaved }) {
  const canEdit = ["admin", "finance", "gm", "pm"].includes(profile?.role);
  const [s, setS] = useState({});
  const [gc, setGc] = useState({}); // dress type -> item -> Rs
  const [msg, setMsg] = useState("");
  useEffect(() => { setS(settings || {}); setGc(settings?.garment_costs || {}); }, [settings]);
  const saveSettings = async () => {
    const row = { id: 1, updated_at: new Date().toISOString(), updated_by: profile?.name || null };
    COST_FIELDS.forEach(([k]) => { row[k] = Number(s[k]) || 0; });
    row.garment_costs = Object.fromEntries(garmentsOf(s).map(([g]) => [g, Object.fromEntries(COST_ITEMS.map(([k]) => [k, Number(gc[g]?.[k]) || 0]))]));
    const { error } = await supabase.from("estimate_settings").upsert(row);
    setMsg(error ? error.message : "Cost settings saved."); if (!error) onSaved?.();
  };
  return (
    <div data-testid="estimate-costs">
      {msg && <p className="text-sm text-indigo-700 mb-2">{msg}</p>}
      <Card className="p-4">
        <div className="font-semibold mb-1">Cost per piece, by garment (₹)</div>
        <p className="text-[11px] text-stone-500 mb-2">From your cost sheets: stitching, printing, elastic, drawcord, collar &amp; cuff, accessories, power bill and transport for each garment. The fabric cost is added separately from the fabric chosen in the estimate.</p>
        <div className="overflow-x-auto mb-4">
          <table className="text-sm" data-testid="garment-costs">
            <thead><tr><th className="text-left pr-3 py-1 text-xs text-stone-500">Item</th>{garmentsOf(s).map(([g, t]) => <th key={g} className="px-1 py-1 text-xs text-stone-500 text-left">{t}</th>)}</tr></thead>
            <tbody>
              {COST_ITEMS.map(([k, l]) => (
                <tr key={k}><td className="pr-3 py-0.5 whitespace-nowrap">{l}</td>
                  {garmentsOf(s).map(([g, t]) => <td key={g} className="px-1 py-0.5"><input className={inputCls + " w-20"} inputMode="decimal" disabled={!canEdit} value={gc[g]?.[k] ?? ""} onChange={(e) => setGc({ ...gc, [g]: { ...(gc[g] || {}), [k]: e.target.value } })} aria-label={`${l} for ${t}`} data-testid={`gc-${g}-${k}`} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="font-semibold mb-2">Extras, fabric per piece &amp; margins</div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4">
          {COST_FIELDS.map(([k, l]) => /^(kg|m)_/.test(k) ? (
            <Field key={k} label={l}>
              <div className="flex items-center gap-1.5">
                <input className={inputCls} inputMode="decimal" value={s[k] ?? ""} disabled={!canEdit} onChange={(e) => setS({ ...s, [k]: e.target.value })} data-testid={`set-${k}`} />
                <span className="text-[11px] text-stone-400 shrink-0">or</span>
                <input className={inputCls + " w-20"} inputMode="decimal" disabled={!canEdit} placeholder="pcs" value={Number(s[k]) > 0 ? Math.round((1 / Number(s[k])) * 100) / 100 : ""} onChange={(e) => { const v = Number(e.target.value); setS({ ...s, [k]: v > 0 ? Math.round((1 / v) * 10000) / 10000 : "" }); }} aria-label={`Pieces per ${k.startsWith("kg") ? "kg" : "metre"} for ${k.slice(k.indexOf("_") + 1)}`} data-testid={`pcs-${k}`} />
                <span className="text-[11px] text-stone-400 shrink-0">pcs per {k.startsWith("kg") ? "kg" : "m"}</span>
              </div>
            </Field>
          ) : <Field key={k} label={l}><input className={inputCls} inputMode="decimal" value={s[k] ?? ""} disabled={!canEdit} onChange={(e) => setS({ ...s, [k]: e.target.value })} data-testid={`set-${k}`} /></Field>)}
        </div>
        <p className="text-[11px] text-stone-500 mb-2">Fabric per piece here is only the fallback: when a fabric has been cut before, the estimate uses what that cutting really used per piece. Example: cost ₹200 → with {Number(s.profit_pct) || 0}% profit minimum {fmtMoney(Math.ceil(200 * (1 + (Number(s.profit_pct) || 0) / 100)))} → quote {fmtMoney(Math.ceil(200 * (1 + (Number(s.profit_pct) || 0) / 100) * (1 + (Number(s.bargain_pct) || 0) / 100)))}.</p>
        {canEdit && <Btn onClick={saveSettings}><Save size={14} /> Save cost settings</Btn>}
      </Card>
    </div>
  );
}
