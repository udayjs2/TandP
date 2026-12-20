import { useEffect, useState } from "react";
import { Plus, Trash2, Save } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import { fmtMoney } from "../lib/helpers";

// Inventory & Procurement → Estimate Rates: the fabric rates the CRM price estimate uses. (Cost per piece, extras and margins live in CRM & Sales → Material.)
const SRC = { swatch: "swatch book", typed: "typed here", inventory: "Inventory price", purchase: "latest purchase", none: "no rate yet" };

export default function EstimateRates({ profile }) {
  const canEdit = ["admin", "finance", "gm", "pm"].includes(profile?.role);
  const [data, setData] = useState(null);
  const [rates, setRates] = useState({}); // key -> { rate, unit }
  const [nw, setNw] = useState({ name: "", rate: "", unit: "kg" });
  const [msg, setMsg] = useState("");
  const load = async () => {
    const { data: d, error } = await supabase.rpc("estimate_data");
    if (error) return setMsg(`${error.message} (run migration_107.sql)`);
    setData(d);
    setRates(Object.fromEntries((d.fabrics || []).map((f) => [f.key, { rate: f.rate || "", unit: f.unit || "kg" }])));
  };
  useEffect(() => { load(); }, []);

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
    </div>
  );
}
