import { useEffect, useState } from "react";
import { Plus, Trash2, Shirt } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import EstimateFabrics from "./EstimateFabrics";
import EstimateCosts from "./EstimateCosts";
import { GARMENTS, customDressTypes, dressKey } from "../lib/estimate";

// CRM & Sales → Material: the fabric types you sell (Mars, NJS, Locosto …), their colours and the fabric price for each dress type
// (T-shirt, Pant, Short, Skirt and any dress type added here). Price Estimate picks its fabrics from here or from Inventory.
export default function Materials({ profile }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [nd, setNd] = useState({ label: "", like: "skirt", kg: "", m: "" });
  const canEdit = ["admin", "finance", "gm", "pm"].includes(profile?.role); // dress types live in the estimate settings row

  const load = async () => {
    const { data: d, error } = await supabase.rpc("estimate_data");
    if (error) setErr(`${error.message} (run migration_107.sql – migration_115.sql)`); else { setErr(""); setData(d); }
  };
  useEffect(() => { load(); }, []);

  const settings = data?.settings || {};
  const custom = customDressTypes(settings);
  const saveTypes = async (list, costs) => {
    const row = { id: 1, dress_types: list, updated_at: new Date().toISOString(), updated_by: profile?.name || null };
    if (costs) row.garment_costs = costs;
    const { error } = await supabase.from("estimate_settings").upsert(row);
    if (error) return setMsg(error.message);
    return load();
  };
  const add = async () => {
    const label = nd.label.trim();
    if (!label) return setMsg("Type the dress type name, e.g. Frock, Track pant, Pinafore.");
    const key = dressKey(label);
    if (GARMENTS.some(([, t]) => t.toLowerCase() === label.toLowerCase()) || custom.some((d) => d.key === key)) return setMsg(`${label} already exists.`);
    const costs = { ...(settings.garment_costs || {}), [key]: { ...(settings.garment_costs?.[nd.like] || {}) } }; // starts from the cost sheet of the garment it is like
    await saveTypes([...custom, { key, label, like: nd.like, kg: Number(nd.kg) || 0, m: Number(nd.m) || 0 }], costs);
    setMsg(`${label} added — set its stitching and other costs in “Cost per piece” below, and its fabric price on each material above.`); setNd({ label: "", like: "skirt", kg: "", m: "" });
  };
  const del = async (d) => {
    if (!confirm(`Remove the dress type ${d.label}? Saved estimates keep their prices.`)) return;
    await saveTypes(custom.filter((x) => x.key !== d.key));
    setMsg(`${d.label} removed.`);
  };

  return (
    <div className="space-y-4" data-testid="materials">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <p className="text-xs text-stone-500 max-w-3xl">Add each fabric type you sell — T-shirt fabric such as Mars or NJS, pant fabric and so on — with the colours it comes in and its price. Give a price per kg / metre, or a fixed fabric cost per piece for each dress type. Price Estimate lets the sales team pick a fabric from here or from Inventory.</p>
      <EstimateFabrics profile={profile} fabrics={data?.fabrics || []} settings={settings} onChanged={load} />
      <Card className="p-4">
        <div className="font-semibold mb-1 flex items-center gap-1.5"><Shirt size={15} /> Dress types</div>
        <p className="text-[11px] text-stone-500 mb-2">T-shirt, Pant, Short and Skirt are built in. Add any other dress type; it gets its own price column above and its own cost column in Estimate Rates.</p>
        <div className="flex gap-2 flex-wrap mb-3" data-testid="dress-types">
          {GARMENTS.map(([k, t]) => <span key={k} className="text-xs px-2.5 py-1 rounded-full bg-stone-100 text-stone-700">{t}</span>)}
          {custom.map((d) => (
            <span key={d.key} className="text-xs pl-2.5 pr-1.5 py-1 rounded-full bg-indigo-50 text-indigo-900 inline-flex items-center gap-1.5" data-testid="custom-dress">
              {d.label} <span className="text-indigo-400">like {(GARMENTS.find((g) => g[0] === d.like) || [])[1]}</span>
              {canEdit && <button onClick={() => del(d)} className="text-indigo-400 hover:text-rose-600" aria-label={`Remove ${d.label}`}><Trash2 size={12} /></button>}
            </span>
          ))}
        </div>
        {canEdit && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-3 items-end">
            <Field label="New dress type"><input className={inputCls} value={nd.label} onChange={(e) => setNd({ ...nd, label: e.target.value })} placeholder="e.g. Frock" data-testid="dress-name" /></Field>
            <Field label="Drawn / sized like"><select className={inputCls} value={nd.like} onChange={(e) => setNd({ ...nd, like: e.target.value })} aria-label="Like">{GARMENTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
            <Field label="Fabric per piece (kg)"><input className={inputCls} inputMode="decimal" value={nd.kg} onChange={(e) => setNd({ ...nd, kg: e.target.value })} placeholder="optional" /></Field>
            <Field label="Fabric per piece (m)"><input className={inputCls} inputMode="decimal" value={nd.m} onChange={(e) => setNd({ ...nd, m: e.target.value })} placeholder="optional" /></Field>
            <div className="mb-3"><Btn onClick={add} data-testid="dress-add"><Plus size={14} /> Add dress type</Btn></div>
          </div>
        )}
        {msg && <p className="text-xs text-indigo-700">{msg}</p>}
      </Card>
      <EstimateCosts profile={profile} settings={settings} onSaved={load} />
    </div>
  );
}
