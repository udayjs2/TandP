import { useEffect, useState } from "react";
import { Plus, Trash2, Save } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import { fmtMoney } from "../lib/helpers";
import { garmentsOf, COST_ITEMS } from "../lib/estimate";

// Inventory & Procurement → Estimate Rates: the fabric rates and cost items the CRM price estimate uses.
const COST_FIELDS = [
  ["design_extra", "Design (₹ extra per piece)"], ["sublimation_extra", "Sublimation print (₹ extra per piece)"],
  ["kg_tshirt", "Fabric per T-shirt (kg)"], ["kg_pant", "Fabric per pant (kg)"], ["kg_short", "Fabric per short (kg)"], ["kg_skirt", "Fabric per skirt (kg)"],
  ["m_tshirt", "Fabric per T-shirt (metres)"], ["m_pant", "Fabric per pant (metres)"], ["m_short", "Fabric per short (metres)"], ["m_skirt", "Fabric per skirt (metres)"],
  ["profit_pct", "Profit (% on cost)"], ["bargain_pct", "Bargain cushion (% added to the quote)"],
];
const SRC = { swatch: "swatch book", typed: "typed here", inventory: "Inventory price", purchase: "latest purchase", none: "no rate yet" };

export default function EstimateRates({ profile }) {
  const canEdit = ["admin", "finance", "gm", "pm"].includes(profile?.role);
  const [data, setData] = useState(null);
  const [s, setS] = useState({});
  const [rates, setRates] = useState({}); // key -> { rate, unit }
  const [gc, setGc] = useState({}); // garment -> item -> Rs
  const [nw, setNw] = useState({ name: "", rate: "", unit: "kg" });
  const [msg, setMsg] = useState("");
  const load = async () => {
    const { data: d, error } = await supabase.rpc("estimate_data");
    if (error) return setMsg(`${error.message} (run migration_107.sql)`);
    setData(d); setS(d.settings || {}); setGc(d.settings?.garment_costs || {});
    setRates(Object.fromEntries((d.fabrics || []).map((f) => [f.key, { rate: f.rate || "", unit: f.unit || "kg" }])));
  };
  useEffect(() => { load(); }, []);

  const saveSettings = async () => {
    const row = { id: 1, updated_at: new Date().toISOString(), updated_by: profile?.name || null };
    COST_FIELDS.forEach(([k]) => { row[k] = Number(s[k]) || 0; });
    row.garment_costs = Object.fromEntries(garmentsOf(s).map(([g]) => [g, Object.fromEntries(COST_ITEMS.map(([k]) => [k, Number(gc[g]?.[k]) || 0]))]));
    const { error } = await supabase.from("estimate_settings").upsert(row);
    setMsg(error ? error.message : "Cost settings saved."); if (!error) load();
  };
  const saveRate = async (f) => {
    const r = rates[f.key]; const rate = Number(r.rate) || 0;
    const row = { name: f.label, unit: r.unit, rate, fabric_id: f.fabric_id, updated_at: new Date().toISOString(), updated_by: profile?.name || null };
    const { error } = f.rate_id ? await supabase.from("fabric_rates").update(row).eq("id", f.rate_id) : await supabase.from("fabric_rates").insert(row);
    setMsg(error ? error.message : `Rate saved for ${f.label}.`); if (!error) load();
  };
  const dropRate = async (f) => {
    if (!f.rate_id || !confirm(f.fabric_id ? `Remove the typed rate for ${f.label}? The Inventory / purchase rate will be used again.` : `Delete ${f.label}?`)) return;
    const { error } = await supabase.from("fabric_rates").delete().eq("id", f.rate_id);
    setMsg(error ? error.message : "Removed."); if (!error) load();
  };
  const addFabric = async () => {
    if (!nw.name.trim()) return;
    const { error } = await supabase.from("fabric_rates").insert({ name: nw.name.trim(), unit: nw.unit, rate: Number(nw.rate) || 0, updated_by: profile?.name || null });
    if (error) return setMsg(error.message);
    setNw({ name: "", rate: "", unit: "kg" }); load();
  };

  return (
    <div className="space-y-4" data-testid="estimate-rates">
      <p className="text-xs text-stone-500">These rates feed <b>CRM &amp; Sales → Price Estimate</b>. A fabric's rate is the one typed here; if none is typed, the price on the fabric in Inventory; if none, its latest purchase rate (amount ÷ kg or metres).</p>
      {msg && <p className="text-sm text-indigo-700">{msg}</p>}
      <Card className="p-4">
        <div className="font-semibold mb-2">Fabric rates</div>
        {!data ? <p className="text-sm text-stone-400">Loading…</p> : (
          <div className="divide-y divide-stone-100">
            {(data.fabrics || []).filter((f) => f.source !== "swatch").map((f) => (
              <div key={f.key} className="flex items-center gap-2 py-2 flex-wrap" data-testid="rate-row">
                <div className="flex-1 min-w-[12rem]"><div className="text-sm font-medium">{f.label}</div><div className="text-[11px] text-stone-400">{SRC[f.source]}{f.stock_kg != null ? ` · stock ${Math.round(f.stock_kg * 10) / 10} kg` : ""}</div></div>
                <input className={inputCls + " w-28"} inputMode="decimal" placeholder="Rate ₹" value={rates[f.key]?.rate ?? ""} disabled={!canEdit} onChange={(e) => setRates({ ...rates, [f.key]: { ...rates[f.key], rate: e.target.value } })} aria-label={`Rate for ${f.label}`} />
                <select className={inputCls + " w-24"} value={rates[f.key]?.unit || "kg"} disabled={!canEdit} onChange={(e) => setRates({ ...rates, [f.key]: { ...rates[f.key], unit: e.target.value } })}><option value="kg">per kg</option><option value="m">per metre</option></select>
                {canEdit && <Btn variant="ghost" onClick={() => saveRate(f)}><Save size={13} /> Save</Btn>}
                {canEdit && f.rate_id && <button className="text-stone-400 hover:text-rose-600" onClick={() => dropRate(f)} aria-label="Remove typed rate"><Trash2 size={14} /></button>}
              </div>
            ))}
            {(data.fabrics || []).length === 0 && <p className="text-sm text-stone-400 py-2">No fabric yet — add a fabric type below.</p>}
          </div>
        )}
        {canEdit && (
          <div className="flex items-end gap-2 flex-wrap mt-3 pt-3 border-t border-stone-100">
            <Field label="Add a fabric type"><input className={inputCls} value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} placeholder="e.g. Cotton poplin 120 GSM" data-testid="new-fabric-name" /></Field>
            <Field label="Cost ₹"><input className={inputCls + " w-28"} inputMode="decimal" value={nw.rate} onChange={(e) => setNw({ ...nw, rate: e.target.value })} data-testid="new-fabric-rate" /></Field>
            <Field label="Per"><select className={inputCls} value={nw.unit} onChange={(e) => setNw({ ...nw, unit: e.target.value })}><option value="kg">kg</option><option value="m">metre</option></select></Field>
            <div className="mb-3"><Btn onClick={addFabric}><Plus size={14} /> Add</Btn></div>
          </div>
        )}
      </Card>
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
