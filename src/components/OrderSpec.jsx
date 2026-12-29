import { useEffect, useMemo, useRef, useState } from "react";
import { Shirt, Download, Printer, Send, CheckCircle2, AlertTriangle, Pencil, Trash2, Save } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn, WideModal, Modal, SearchBox, matchQ } from "./ui";
import { GarmentArt, Swatch, swatchesFor, PhotoPicker, SignedImg, downloadSvgPng } from "./GarmentArt";
import { SizePlanEditor, spreadQuantity, toPlain, toKeyed, totalOf } from "./SizePlan";
import { TSHIRT_TYPES, COLLAR_TYPES, PATCH_TYPES, PATCH_SHAPES, PATCH_PLACES, OTHER_TYPES, STRIPE_PLACES, variantsOf, styleTitle, isBottom, stripePlace, otherLabel, otherItemOf, kindOf, KIND_LABEL, FABRIC_TYPES, DEFAULT_GSM, COLOR_NAMES, hexFor, buildRequirements, matchInventory, calibrationFromHistory, norm } from "../lib/orderSpec";
import { garmentOfItem, itemSizes } from "../lib/garments";
import { fmtMoney } from "../lib/helpers";
import { OrderPrintModal } from "./OrderPrint";

const EMPTY = {
  tshirt: { enabled: true, tshirt_type: "Round neck", collar_type: "Round neck rib (crew)", fabric_type: "Single jersey", gsm: "", color: "", collar_color: "", cuff_color: "", tipping: false, collar_tipping_type: "single", cuff_tipping_type: "single", tipping_color: "", cuff_tipping_color: "", placket_color: "", sleeve_color: "", sleeve_length: "half", multi_color: false, block_layout: "two", color_upper: "", color_mid: "", color_lower: "", tee_stripes: false, tee_stripe_color: "", tee_stripe_count: 1, tee_stripe_place: "chest", note: "" },
  pant: { enabled: true, fabric_type: "Twill", gsm: "", color: "", closure: "zip", patch: false, patch_type: "Logo patch", patch_shape: "round", patch_place: "hip", patch_color: "", stripes: false, stripe_color: "", stripe_count: 1, piping: false, piping_color: "", note: "" },
};

function ColorField({ label, spec, k, set }) {
  const val = spec[k] || "";
  const hex = spec[`${k}_hex`] || hexFor(val, "#cccccc");
  return (
    <Field label={label}>
      <div className="flex gap-1.5">
        <input className={inputCls} list="color-names" value={val} onChange={(e) => { const v = e.target.value; set({ [k]: v, [`${k}_hex`]: COLOR_NAMES.includes(v.trim().toLowerCase()) ? hexFor(v) : spec[`${k}_hex`] }); }} placeholder="e.g. Navy" aria-label={label} />
        <input type="color" className="h-[38px] w-10 border border-stone-300 rounded-lg p-0.5 bg-white" value={hex.length === 7 ? hex : "#cccccc"} onChange={(e) => set({ [`${k}_hex`]: e.target.value })} title="Pick the exact shade" aria-label={`${label} shade`} />
      </div>
    </Field>
  );
}

function Toggle({ checked, onChange, children }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />{children}</label>;
}

// Choose a fabric / item from the WHOLE inventory with a search box (the suggested matches come first).
function InventoryPicker({ line, fabrics, items, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const isFab = line.group === "Fabric";
  const suggested = new Set((line.candidates || []).map((c) => c.row.id));
  const rows = (isFab ? fabrics : items).map((r) => isFab
    ? { id: r.id, label: `${r.fabric_type} ${r.color || ""} ${r.weight_gsm ? r.weight_gsm + " gsm" : ""}`.replace(/\s+/g, " ").trim(), stock: `${r.stock_kg ?? 0} kg${Number(r.stock_meters) ? ` · ${r.stock_meters} m` : ""}`, hay: `${r.fabric_type} ${r.color || ""} ${r.weight_gsm || ""}` }
    : { id: r.id, label: r.name, stock: `${r.quantity} ${r.unit || ""}`, hay: `${r.name} ${r.category || ""}` });
  const shown = rows.filter((r) => matchQ(q, r.hay)).sort((a, b) => (suggested.has(b.id) ? 1 : 0) - (suggested.has(a.id) ? 1 : 0));
  const cur = value === "none" ? "Not in inventory" : value ? (rows.find((r) => r.id === value)?.label || "Chosen item") : line.pickedIds.length ? `Auto (${line.pickedIds.length} match${line.pickedIds.length > 1 ? "es" : ""})` : "Auto: none found";
  const pick = (v) => { onChange(v); setOpen(false); setQ(""); };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="text-xs border border-stone-300 rounded px-2 py-1 max-w-[210px] truncate text-left bg-white hover:border-stone-400" aria-label={isFab ? "Match fabric" : "Match item"} title="Click to search the inventory">{cur} ▾</button>
      {open && (
        <Modal title={`Choose ${isFab ? "fabric" : "item"} from inventory · ${line.label}`} onClose={() => { setOpen(false); setQ(""); }}>
          <SearchBox value={q} onChange={setQ} placeholder={isFab ? "Search fabric, colour or GSM…" : "Search item…"} className="mb-2" />
          <div className="flex gap-2 mb-2"><Btn variant="ghost" onClick={() => pick(undefined)}>Auto match</Btn><Btn variant="ghost" onClick={() => pick("none")}>Not in inventory</Btn></div>
          <div className="max-h-[50vh] overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-lg" data-picker-list>
            {shown.map((r) => (
              <button type="button" key={r.id} onClick={() => pick(r.id)} className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-sm text-left hover:bg-indigo-50 ${value === r.id ? "bg-indigo-50" : ""}`}>
                <span className="min-w-0 truncate">{r.label}{suggested.has(r.id) && <span className="ml-2 text-[10px] text-emerald-700 bg-emerald-50 rounded-full px-1.5">suggested</span>}</span>
                <span className="text-xs text-stone-500 whitespace-nowrap">{r.stock}</span>
              </button>
            ))}
            {!shown.length && <p className="px-3 py-4 text-sm text-stone-500">Nothing in inventory matches "{q}".</p>}
          </div>
          <p className="text-[11px] text-stone-400 mt-2">{shown.length} of {rows.length} shown</p>
        </Modal>
      )}
    </>
  );
}

export default function OrderSpecModal({ order, profile, onClose }) {
  const canEdit = ["admin", "hr", "gm", "pm", "tl"].includes(profile?.role);
  const canBuy = ["admin", "hr", "gm", "pm"].includes(profile?.role);
  const items = order.items || [];
  const itemOf = (kind) => items.find((it) => kindOf(it.description) === kind);
  const [spec, setSpec] = useState(null);
  const [addType, setAddType] = useState("shirt_half");
  const [photos, setPhotos] = useState({});
  const [plans, setPlans] = useState({}); // kind -> plain { size: qty }
  const [planDirty, setPlanDirty] = useState({});
  const planInDb = useRef({}); // plan keys that already have a saved row (the others only show a starting spread)
  const [garments, setGarments] = useState([]);
  const [fabrics, setFabrics] = useState([]);
  const [invItems, setInvItems] = useState([]);
  const [calib, setCalib] = useState({});
  const [choice, setChoice] = useState({});
  const [prs, setPrs] = useState([]);
  const [draft, setDraft] = useState({}); // lineId -> { on, qty, unit, vendor, amount, note }
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [printMode, setPrintMode] = useState(null);
  const refMap = useRef({});

  const loadPrs = async () => {
    const { data } = await supabase.from("purchase_requests").select("*").eq("order_id", order.id).order("created_at", { ascending: false });
    setPrs(data || []);
  };
  useEffect(() => {
    (async () => {
      const [{ data: sp }, { data: pl }, { data: gt }, { data: fb }, { data: it }, { data: us }, { data: en }] = await Promise.all([
        supabase.from("order_specs").select("*").eq("order_id", order.id).maybeSingle(),
        supabase.from("order_cutting_plans").select("*").eq("order_id", order.id),
        supabase.from("garment_types").select("id, name, size_prefix, sizes").eq("active", true),
        supabase.from("inventory_fabric").select("id, fabric_type, color, weight_gsm, stock_kg, stock_meters"),
        supabase.from("inventory_items").select("id, category, name, quantity, unit"),
        supabase.from("fabric_usage").select("cutting_entry_id, fabric_id, kg_used, restored").not("cutting_entry_id", "is", null),
        supabase.from("cutting_entries").select("id, item_description, sizes, status"),
      ]);
      setGarments(gt || []); setFabrics(fb || []); setInvItems(it || []);
      setCalib(calibrationFromHistory({ usage: us || [], entries: en || [], fabrics: fb || [] }));
      const s = sp?.spec || {};
      setSpec({
        tshirt: { ...EMPTY.tshirt, ...(s.tshirt || {}), enabled: s.tshirt ? s.tshirt.enabled !== false : !!itemOf("tshirt") || !itemOf("pant") },
        pant: { ...EMPTY.pant, ...(s.pant || {}), enabled: s.pant ? s.pant.enabled !== false : !!itemOf("pant") },
        others: Array.isArray(s.others) ? s.others : [],
        variants: Array.isArray(s.variants) ? s.variants : [],
      });
      setPhotos(sp?.photos || {});
      const p = {};
      ["tshirt", "pant"].forEach((k) => {
        const item = itemOf(k);
        const row = (pl || []).find((x) => item && x.item_description === item.description) || (pl || []).find((x) => kindOf(x.item_description) === k);
        if (s[k] && s[k].sizes_own && (s.variants || []).some((v) => v && v.kind === k)) p[k] = toPlain(s[k].sizes_own); // the plan row holds the total of every style
        else if (row) p[k] = toPlain(row.sizes);
        else if (item) p[k] = spreadQuantity(item.quantity, itemSizes(item));
        else p[k] = {};
      });
      (Array.isArray(s.variants) ? s.variants : []).forEach((v) => { if (v) p[`v:${v.id}`] = toPlain(v.sizes || {}); });
      (Array.isArray(s.others) ? s.others : []).forEach((o) => {
        const item = otherItemOf(o, items), desc = item?.description || otherLabel(o);
        const row = (pl || []).find((x) => x.item_description === desc);
        p[`o:${o.id}`] = row ? toPlain(row.sizes) : item ? spreadQuantity(item.quantity, itemSizes(item)) : {};
        planInDb.current[`o:${o.id}`] = !!row;
      });
      setPlans(p);
      loadPrs();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setK = (k) => (patch) => setSpec((s) => ({ ...s, [k]: { ...s[k], ...patch } }));
  const lines = useMemo(() => (spec ? matchInventory(buildRequirements(spec, plans, calib), fabrics, invItems, choice) : []), [spec, plans, calib, fabrics, invItems, choice]);
  const short = lines.filter((l) => l.status !== "ok");
  const fabKg = (k) => lines.filter((l) => l.kind === k && l.group === "Fabric").reduce((t, l) => t + l.required, 0);
  const totalKg = fabKg("tshirt") + fabKg("pant");

  // keep the purchase-request draft in step with the shortages (user edits are preserved)
  useEffect(() => {
    setDraft((d) => {
      const n = {};
      short.forEach((l) => { n[l.id] = d[l.id] || { on: true, qty: Math.ceil(l.short * 10) / 10, unit: l.haveUnit || l.unit, vendor: "", amount: "" }; });
      return n;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(short.map((l) => [l.id, l.short]))]);

  const save = async () => {
    setSaving(true); setMsg("");
    const snapshot = lines.map((l) => ({ group: l.group, label: l.label, kind: l.kind, required: l.required, unit: l.unit, have: l.have, short: l.short, status: l.status }));
    const hasV = (k) => variantsOf(spec, k).length > 0;
    const specOut = { ...spec, variants: (spec.variants || []).map((v) => ({ ...v, sizes: plans[`v:${v.id}`] || {} })), ...Object.fromEntries(["tshirt", "pant"].map((k) => [k, { ...spec[k], sizes_own: hasV(k) ? (plans[k] || {}) : undefined }])) };
    const { error } = await supabase.from("order_specs").upsert({ order_id: order.id, spec: specOut, photos, requirements: snapshot, updated_by: profile?.name || null, updated_at: new Date().toISOString() });
    if (error) { setSaving(false); return alert(`Couldn't save the spec:\n${error.message}\n(run supabase/migration_71.sql if the table is missing)`); }
    // sizes shown from the order item's size range but never saved would be missing from the job card / cutting plan: save them too
    const toSave = new Set([...Object.keys(planDirty).filter((k) => planDirty[k]), ...Object.keys(plans).filter((k) => k.startsWith("o:") && !planInDb.current[k] && totalOf(plans[k]) > 0)]);
    for (const k of toSave) {
      const og = k.startsWith("o:") ? (spec.others || []).find((x) => `o:${x.id}` === k) : null;
      if (k.startsWith("o:") && !og) continue;
      const item = og ? otherItemOf(og, items) : itemOf(k);
      const desc = item?.description || (og ? otherLabel(og) : KIND_LABEL[k]);
      const prefix = garmentOfItem(item, garments)?.size_prefix || "";
      // with extra styles (another colour for other classes) the cutting plan holds the total of all styles
      const merged = og ? plans[k] : variantsOf(spec, k).reduce((m, v) => { Object.entries(plans[`v:${v.id}`] || {}).forEach(([z, q]) => { m[z] = (Number(m[z]) || 0) + (Number(q) || 0); }); return m; }, { ...(plans[k] || {}) });
      const keyed = toKeyed(merged, prefix);
      const { data: ex } = await supabase.from("order_cutting_plans").select("id, original_sizes").eq("order_id", order.id).eq("item_description", desc).maybeSingle();
      const base = { order_id: order.id, item_description: desc, sizes: keyed, source: "manual", sent_by: profile?.name || null, sent_at: new Date().toISOString() };
      const { error: e2 } = ex ? await supabase.from("order_cutting_plans").update({ ...base, original_sizes: ex.original_sizes && Object.keys(ex.original_sizes).length ? ex.original_sizes : keyed }).eq("id", ex.id)
        : await supabase.from("order_cutting_plans").insert({ ...base, original_sizes: keyed });
      if (e2) { setSaving(false); return alert(`Couldn't save the size plan:\n${e2.message}`); }
      planInDb.current[k] = true;
    }
    setPlanDirty({});
    setSaving(false); setMsg("Saved. The cutting master can see the size plan in Cutting → Cutting plan.");
    return true;
  };

  const submitPrs = async () => {
    const rows = short.filter((l) => draft[l.id]?.on && Number(draft[l.id].qty) > 0);
    if (!rows.length) return alert("Tick at least one line with a quantity.");
    if (!window.confirm(`Submit ${rows.length} purchase request${rows.length > 1 ? "s" : ""} for approval?`)) return;
    let failed = 0;
    for (const l of rows) {
      const d = draft[l.id];
      const { error } = await supabase.from("purchase_requests").insert({
        category: l.group === "Fabric" ? "Fabric" : /collar/i.test(l.group || "") || /collar|cuff/i.test(l.label || "") ? "Collar & Cuffs" : "Accessories",
        item: l.label, quantity: Number(d.qty), unit: d.unit || l.unit, amount: Number(d.amount) || 0, vendor: d.vendor || null,
        order_id: order.id, notes: `For ${order.order_number}: needs ${l.requiredCmp} ${l.haveUnit || l.unit}, in stock ${l.have}. Estimated from the order spec.`,
        requested_by: profile.id, requested_by_name: profile.name || null,
      });
      if (error) { failed++; alert(`Couldn't submit "${l.label}":\n${error.message}`); }
    }
    await loadPrs();
    if (!failed) setMsg(`${rows.length} purchase request${rows.length > 1 ? "s" : ""} submitted for approval (GM → Finance → Admin). You can still edit them below until approval starts.`);
  };

  if (!spec) return <WideModal title={`Order spec — ${order.order_number}`} onClose={onClose}><p className="text-sm text-stone-500">Loading…</p></WideModal>;

  const kinds = ["tshirt", "pant"];
  const others = spec.others || [];
  const setOther = (id, patch) => setSpec((x) => ({ ...x, others: (x.others || []).map((o) => (o.id === id ? { ...o, ...patch } : o)) }));
  const addOther = () => {
    const o = { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, type: addType, name: "", enabled: true, stripes: false, stripe_color: "", stripe_count: 1, stripe_place: "", fabric_type: addType === "short" || addType === "skirt" || addType === "coat" ? "Polyester-viscose (suiting)" : "Cotton poplin", gsm: "", color: "", trim_color: "", m_per_piece: "", qty: "", note: "" };
    const item = otherItemOf(o, items);
    o.qty = Number(item?.quantity) || "";
    setPlans((pl) => ({ ...pl, [`o:${o.id}`]: item ? spreadQuantity(item.quantity, itemSizes(item)) : {} }));
    setSpec((x) => ({ ...x, others: [...(x.others || []), o] }));
  };
  const delOther = (id) => { if (window.confirm("Remove this garment from the spec?")) { setSpec((x) => ({ ...x, others: (x.others || []).filter((o) => o.id !== id) })); setPlans((pl) => { const n = { ...pl }; delete n[`o:${id}`]; return n; }); } };
  const otherSection = (o) => {
    const set = (patch) => setOther(o.id, patch);
    const t = OTHER_TYPES.find((x) => x.id === o.type) || {};
    return (
      <Card className="p-4 space-y-3" key={o.id} data-other={o.id}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="font-semibold flex items-center gap-1.5"><Shirt size={16} className="text-indigo-700" /> {otherLabel(o)}</h3>
          <div className="flex items-center gap-3"><Toggle checked={o.enabled !== false} onChange={(v) => set({ enabled: v })}>Include in this order</Toggle>
            {canEdit && <button type="button" onClick={() => delOther(o.id)} className="text-stone-400 hover:text-rose-700" title="Remove garment"><Trash2 size={15} /></button>}</div>
        </div>
        {o.enabled !== false && (
          <div className="grid md:grid-cols-[1fr_auto] gap-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-x-3">
              {o.type === "custom" && <Field label="Garment name (the picture follows what you type)"><input className={inputCls} value={o.name || ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Blazer, Pinafore, Apron" disabled={!canEdit} aria-label="Custom garment name" /></Field>}
              {totalOf(plans[`o:${o.id}`]) > 0
                ? <Field label="Quantity (pieces)"><div className={inputCls + " bg-stone-50"} aria-label={`${otherLabel(o)} quantity`}>{totalOf(plans[`o:${o.id}`])} <span className="text-[11px] text-stone-400">from the size plan</span></div></Field>
                : <Field label="Quantity (pieces)"><input className={inputCls} inputMode="numeric" value={o.qty ?? ""} onChange={(e) => set({ qty: e.target.value })} disabled={!canEdit} aria-label={`${otherLabel(o)} quantity`} /></Field>}
              <Field label="Fabric type">
                <input className={inputCls} list="fabric-types" value={o.fabric_type || ""} onChange={(e) => set({ fabric_type: e.target.value })} disabled={!canEdit} aria-label={`${otherLabel(o)} fabric type`} />
              </Field>
              <Field label="Fabric GSM"><input className={inputCls} inputMode="numeric" value={o.gsm || ""} onChange={(e) => set({ gsm: e.target.value })} placeholder={`e.g. ${DEFAULT_GSM[o.fabric_type] || 180}`} disabled={!canEdit} aria-label={`${otherLabel(o)} gsm`} /></Field>
              <ColorField label="Fabric colour" spec={o} k="color" set={set} />
              <ColorField label="Contrast colour (collar / band / piping)" spec={o} k="trim_color" set={set} />
              <Field label={`Fabric per piece (m) — default ${t.m || 1.5}`}><input className={inputCls} inputMode="decimal" value={o.m_per_piece || ""} onChange={(e) => set({ m_per_piece: e.target.value })} placeholder={String(t.m || 1.5)} disabled={!canEdit} aria-label={`${otherLabel(o)} fabric per piece`} /></Field>
              {isBottom(o) && <>
                <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Patch</span><Toggle checked={o.patch} onChange={(v) => set({ patch: v })}>Has a patch (logo / badge)</Toggle></div>
                  {o.patch && <>
                    <Field label="Patch type"><select className={inputCls} value={o.patch_type || "Logo patch"} onChange={(e) => set({ patch_type: e.target.value })} disabled={!canEdit} aria-label="Patch type">{PATCH_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
                    <Field label="Patch shape"><select className={inputCls} value={o.patch_shape || "round"} onChange={(e) => set({ patch_shape: e.target.value })} disabled={!canEdit} aria-label="Patch shape">{PATCH_SHAPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                    <Field label="Patch position"><select className={inputCls} value={o.patch_place || "hip"} onChange={(e) => set({ patch_place: e.target.value })} disabled={!canEdit} aria-label="Patch position">{PATCH_PLACES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                    <ColorField label="Patch colour" spec={o} k="patch_color" set={set} />
                  </>}
              </>}
              <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Striping</span><Toggle checked={o.stripes} onChange={(v) => set({ stripes: v })}>{otherLabel(o)} has stripes</Toggle></div>
              {o.stripes && <>
                <ColorField label="Stripe colour" spec={o} k="stripe_color" set={set} />
                <Field label="Number of stripes"><select className={inputCls} value={o.stripe_count || 1} onChange={(e) => set({ stripe_count: Number(e.target.value) })} disabled={!canEdit} aria-label="Stripe count"><option>1</option><option>2</option><option>3</option></select></Field>
                <Field label="Where"><select className={inputCls} value={stripePlace(o)} onChange={(e) => set({ stripe_place: e.target.value })} disabled={!canEdit} aria-label="Stripe place">{STRIPE_PLACES[isBottom(o) ? "bottom" : "top"].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              </>}
              <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Sizes</span>
                <SizePlanEditor sizes={plans[`o:${o.id}`] || {}} disabled={!canEdit} onChange={(v) => { setPlans({ ...plans, [`o:${o.id}`]: v }); setPlanDirty({ ...planDirty, [`o:${o.id}`]: true }); }} />
                {(() => { const it = otherItemOf(o, items); return it && totalOf(plans[`o:${o.id}`]) !== Number(it.quantity) ? <p className="text-[11px] text-amber-700 mt-1">Order quantity is {it.quantity}; the size plan adds up to {totalOf(plans[`o:${o.id}`])}.</p> : null; })()}</div>
              <div className="col-span-2 md:col-span-3"><Field label="Notes"><input className={inputCls} value={o.note || ""} onChange={(e) => set({ note: e.target.value })} disabled={!canEdit} /></Field></div>
            </div>
            <div className="text-center space-y-2">
              <div className="border border-stone-200 rounded-lg p-2 bg-white inline-block"><GarmentArt kind="other" spec={o} width={150} /></div>
              {canEdit && <div className="text-left"><div className="text-[11px] text-stone-500 mb-1">Real sample photo (optional)</div><PhotoPicker prefix={`orderspec/${order.id}`} paths={photos[`other-${o.id}`] || []} onChange={(p) => setPhotos({ ...photos, [`other-${o.id}`]: p })} label="photo" /></div>}
              {!canEdit && (photos[`other-${o.id}`] || []).map((p) => <SignedImg key={p} path={p} className="w-24 h-24 object-cover rounded-lg border" />)}
            </div>
          </div>
        )}
      </Card>
    );
  };
  const setVariant = (id, patch) => setSpec((x) => ({ ...x, variants: (x.variants || []).map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
  const addVariant = (kind) => {
    const id = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const base = { ...spec[kind] }; delete base.sizes_own;
    setPlans((pl) => ({ ...pl, [`v:${id}`]: {} }));
    setSpec((x) => ({ ...x, variants: [...(x.variants || []), { ...base, id, kind, label: "", enabled: true, note: "" }] }));
  };
  const delVariant = (id) => { if (window.confirm("Remove this style from the spec?")) { const v = (spec.variants || []).find((x) => x.id === id); setSpec((x) => ({ ...x, variants: (x.variants || []).filter((y) => y.id !== id) })); setPlans((pl) => { const n = { ...pl }; delete n[`v:${id}`]; return n; }); if (v) setPlanDirty((d) => ({ ...d, [v.kind]: true })); } };
  const kindTotal = (k) => totalOf(plans[k]) + variantsOf(spec, k).reduce((t, v) => t + totalOf(plans[`v:${v.id}`]), 0);
  const sectionFor = (k, vr) => {
    const pk = vr ? `v:${vr.id}` : k;
    const s = vr || spec[k], set = vr ? (patch) => setVariant(vr.id, patch) : setK(k);
    const item = itemOf(k);
    return (
      <Card className="p-4 space-y-3" key={pk} data-style={pk}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="font-semibold flex items-center gap-1.5"><Shirt size={16} className="text-indigo-700" /> {styleTitle(k, s)}{item ? <span className="text-xs font-normal text-stone-500">· {item.description} × {item.quantity}</span> : <span className="text-xs font-normal text-amber-700">· no {KIND_LABEL[k].toLowerCase()} item on this order</span>}</h3>
          <div className="flex items-center gap-3 flex-wrap">
            <input className={`${inputCls} !w-52 !py-1 text-sm`} placeholder="Applies to, e.g. Class 1–5" value={s.label || ""} onChange={(e) => set({ label: e.target.value })} disabled={!canEdit} aria-label={`${pk} applies to`} />
            <Toggle checked={s.enabled} onChange={(v) => set({ enabled: v })}>Include in this order</Toggle>
            {vr && canEdit && <button type="button" onClick={() => delVariant(vr.id)} className="text-rose-600 text-xs inline-flex items-center gap-1" aria-label={`Remove ${pk}`}><Trash2 size={13} /> Remove</button>}
          </div>
        </div>
        {s.enabled && (
          <div className="grid md:grid-cols-[1fr_auto] gap-4">
            <div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-x-3">
                <Field label={`${KIND_LABEL[k]} fabric type`}>
                  <select className={inputCls} value={s.fabric_type} onChange={(e) => set({ fabric_type: e.target.value, gsm: s.gsm || "" })} disabled={!canEdit} aria-label={`${k} fabric type`}>
                    {FABRIC_TYPES.map((f) => <option key={f.name}>{f.name}</option>)}
                    {!FABRIC_TYPES.some((f) => f.name === s.fabric_type) && <option>{s.fabric_type}</option>}
                  </select>
                </Field>
                <Field label="Fabric GSM"><input className={inputCls} inputMode="numeric" value={s.gsm} onChange={(e) => set({ gsm: e.target.value })} placeholder={`e.g. ${DEFAULT_GSM[s.fabric_type] || 180}`} disabled={!canEdit} aria-label={`${k} gsm`} /></Field>
                <ColorField label={`${KIND_LABEL[k]} fabric colour`} spec={s} k="color" set={set} />
                {k === "tshirt" && <>
                  <Field label="T-shirt type"><select className={inputCls} value={s.tshirt_type || ""} onChange={(e) => set({ tshirt_type: e.target.value })} disabled={!canEdit} aria-label="T-shirt type" data-testid="tshirt-type"><option value="">— select —</option>{TSHIRT_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
                  <Field label="Collar type"><select className={inputCls} value={s.collar_type || ""} onChange={(e) => set({ collar_type: e.target.value })} disabled={!canEdit} aria-label="Collar type" data-testid="collar-type"><option value="">— select —</option>{COLLAR_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
                  <ColorField label="Collar colour" spec={s} k="collar_color" set={set} />
                  <ColorField label="Cuffs colour" spec={s} k="cuff_color" set={set} />
                  <Field label="Sleeve length"><select className={inputCls} value={s.sleeve_length || "half"} onChange={(e) => set({ sleeve_length: e.target.value })} disabled={!canEdit} aria-label="Sleeve length" data-testid="sleeve-length"><option value="half">Half sleeve (half hands)</option><option value="full">Full sleeve (full hands)</option></select></Field>
                  <ColorField label="Sleeves (hands) colour" spec={s} k="sleeve_color" set={set} />
                  <ColorField label="Placket colour" spec={s} k="placket_color" set={set} />
                  <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Body colours</span><Toggle checked={s.multi_color} onChange={(v) => set({ multi_color: v })}>T-shirt has more than one colour on the body</Toggle></div>
                  {s.multi_color && <>
                    <Field label="Colour blocks"><select className={inputCls} value={s.block_layout || "two"} onChange={(e) => set({ block_layout: e.target.value })} disabled={!canEdit} aria-label="Colour blocks"><option value="two">Two colours (upper / lower)</option><option value="three">Three colours (upper / middle / lower)</option></select></Field>
                    <ColorField label="Upper body colour" spec={s} k="color_upper" set={set} />
                    {s.block_layout === "three" && <ColorField label="Middle band colour" spec={s} k="color_mid" set={set} />}
                    <ColorField label="Lower body colour" spec={s} k="color_lower" set={set} />
                  </>}
                  <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Collar &amp; cuff tipping</span><Toggle checked={s.tipping} onChange={(v) => set({ tipping: v })}>Tipping stripes</Toggle></div>
                  {s.tipping && <>
                    <ColorField label="Collar tipping colour" spec={s} k="tipping_color" set={set} />
                    <Field label="Collar tipping type"><select className={inputCls} value={s.collar_tipping_type || s.tipping_type || "single"} onChange={(e) => set({ collar_tipping_type: e.target.value })} disabled={!canEdit} aria-label="Collar tipping type"><option value="single">Single stripe</option><option value="double">Double stripe</option></select></Field>
                    <div />
                    <ColorField label="Cuff tipping colour (blank = same as collar)" spec={s} k="cuff_tipping_color" set={set} />
                    <Field label="Cuff tipping type"><select className={inputCls} value={s.cuff_tipping_type || s.tipping_type || "single"} onChange={(e) => set({ cuff_tipping_type: e.target.value })} disabled={!canEdit} aria-label="Cuff tipping type"><option value="single">Single stripe</option><option value="double">Double stripe</option></select></Field>
                    <div />
                  </>}
                  <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Striping</span><Toggle checked={s.tee_stripes} onChange={(v) => set({ tee_stripes: v })}>T-shirt has stripes</Toggle></div>
                  {s.tee_stripes && <>
                    <ColorField label="Stripe colour" spec={s} k="tee_stripe_color" set={set} />
                    <Field label="Number of stripes"><select className={inputCls} value={s.tee_stripe_count || 1} onChange={(e) => set({ tee_stripe_count: Number(e.target.value) })} aria-label="Tee stripe count"><option>1</option><option>2</option><option>3</option></select></Field>
                    <Field label="Where"><select className={inputCls} value={s.tee_stripe_place || "chest"} onChange={(e) => set({ tee_stripe_place: e.target.value })} aria-label="Tee stripe place"><option value="chest">Across the chest</option><option value="sleeves">On the sleeves</option><option value="both">Chest and sleeves</option></select></Field>
                  </>}
                </>}
                {k === "pant" && <>
                  <Field label="Waist closure"><select className={inputCls} value={s.closure} onChange={(e) => set({ closure: e.target.value })} aria-label="Pant closure"><option value="zip">Zip &amp; button</option><option value="elastic">Elastic waist</option></select></Field>
                  <div className="col-span-2 md:col-span-3 mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Patch</span><Toggle checked={s.patch} onChange={(v) => set({ patch: v })}>Has a patch (logo / badge)</Toggle></div>
                  {s.patch && <>
                    <Field label="Patch type"><select className={inputCls} value={s.patch_type || "Logo patch"} onChange={(e) => set({ patch_type: e.target.value })} disabled={!canEdit} aria-label="Patch type">{PATCH_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
                    <Field label="Patch shape"><select className={inputCls} value={s.patch_shape || "round"} onChange={(e) => set({ patch_shape: e.target.value })} disabled={!canEdit} aria-label="Patch shape">{PATCH_SHAPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                    <Field label="Patch position"><select className={inputCls} value={s.patch_place || "hip"} onChange={(e) => set({ patch_place: e.target.value })} disabled={!canEdit} aria-label="Patch position">{PATCH_PLACES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                    <ColorField label="Patch colour" spec={s} k="patch_color" set={set} />
                  </>}
                  <div className="mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Side stripes</span><Toggle checked={s.stripes} onChange={(v) => set({ stripes: v })}>Pant with stripes</Toggle></div>
                  {s.stripes && <><ColorField label="Stripe colour" spec={s} k="stripe_color" set={set} />
                    <Field label="Stripe lines each side"><select className={inputCls} value={s.stripe_count} onChange={(e) => set({ stripe_count: Number(e.target.value) })}><option>1</option><option>2</option><option>3</option></select></Field></>}
                  <div className="mb-3"><span className="block text-xs font-medium text-stone-600 mb-1">Zero piping</span><Toggle checked={s.piping} onChange={(v) => set({ piping: v })}>Piping on side seams</Toggle></div>
                  {s.piping && <ColorField label="Piping colour" spec={s} k="piping_color" set={set} />}
                </>}
              </div>
              <Field label="Notes (print, logo, special instructions)"><textarea rows={2} className={inputCls} value={s.note || ""} onChange={(e) => set({ note: e.target.value })} disabled={!canEdit} /></Field>
              <div className="text-xs font-medium text-stone-600 mb-1">Size-wise quantity {item ? "" : "(no matching item on the order — enter the counts)"}</div>
              <SizePlanEditor sizes={plans[pk] || {}} disabled={!canEdit} onChange={(v) => { setPlans({ ...plans, [pk]: v }); setPlanDirty({ ...planDirty, [k]: true }); }} />
              {vr || variantsOf(spec, k).length > 0 ? <p className="text-[11px] text-stone-500 mt-1">This style: {totalOf(plans[pk])} pcs · all {KIND_LABEL[k]} styles: {kindTotal(k)}{item ? ` · order quantity ${item.quantity}` : ""}{item && kindTotal(k) !== Number(item.quantity) ? <span className="text-amber-700"> — does not match the order</span> : null}</p>
                : item && totalOf(plans[k]) !== Number(item.quantity) && <p className="text-[11px] text-amber-700 mt-1">Order quantity is {item.quantity}; the size plan adds up to {totalOf(plans[k])}.</p>}
            </div>
            <div className="text-center space-y-2" ref={(el) => { refMap.current[pk] = el; }}>
              <div className="border border-stone-200 rounded-lg p-2 bg-white inline-block"><GarmentArt kind={k} spec={s} width={k === "tshirt" ? 200 : 150} /></div>
              <div className="flex flex-wrap gap-1 justify-center max-w-[220px]">{swatchesFor(k, s).map(([l, n, h]) => <Swatch key={l} label={l} name={n} hex={h} />)}</div>
              <button type="button" onClick={() => downloadSvgPng(refMap.current[pk], `${order.order_number}_${pk.replace(":", "-")}.png`)} className="text-xs text-indigo-700 inline-flex items-center gap-1"><Download size={12} /> Download image</button>
              {canEdit && <div className="text-left"><div className="text-[11px] text-stone-500 mb-1">Real sample photo (optional)</div><PhotoPicker prefix={`orderspec/${order.id}`} paths={photos[pk] || []} onChange={(p) => setPhotos({ ...photos, [pk]: p })} label="photo" /></div>}
              {!canEdit && (photos[pk] || []).map((p) => <SignedImg key={p} path={p} className="w-24 h-24 object-cover rounded-lg border" />)}
            </div>
          </div>
        )}
      </Card>
    );
  };

  const statusBadge = (st) => ({ ok: ["Available", "bg-emerald-100 text-emerald-800"], low: ["Low stock", "bg-amber-100 text-amber-800"], none: ["Not in stock", "bg-rose-100 text-rose-800"], nosize: ["Check sizes", "bg-amber-100 text-amber-800"] }[st]);
  const pending = prs.filter((p) => p.status === "Pending");

  return (
    <WideModal title={`Order spec & requirements — ${order.order_number} · ${order.customer_name}`} onClose={onClose}>
      <datalist id="color-names">{COLOR_NAMES.map((c) => <option key={c} value={c} />)}</datalist>
      <div className="space-y-4" data-order-spec>
        <p className="text-xs text-stone-500">Enter the fabric, GSM and colours once the order is confirmed. The illustration, the fabric (kg) and accessories needed, the stock check and the purchase request are all worked out from it. Quantities come from the size-wise counts below.</p>
        {kinds.map((k) => (
          <div key={k} className="space-y-4">
            {sectionFor(k)}
            {(spec.variants || []).filter((v) => v.kind === k).map((v) => sectionFor(k, v))}
            {canEdit && spec[k].enabled && <button type="button" onClick={() => addVariant(k)} className="text-sm text-indigo-700 font-medium" data-add-style={k}>+ Add another {KIND_LABEL[k]} style (e.g. a different colour for other classes)</button>}
          </div>
        ))}
        <datalist id="fabric-types">{FABRIC_TYPES.map((f) => <option key={f.name} value={f.name} />)}</datalist>
        {others.map(otherSection)}
        {canEdit && (
          <Card className="p-3 flex items-center gap-2 flex-wrap" data-add-garment>
            <span className="text-sm font-medium">Add another garment</span>
            <select className={inputCls} style={{ width: 220 }} value={addType} onChange={(e) => setAddType(e.target.value)} aria-label="Garment type to add">
              {OTHER_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <Btn onClick={addOther}>+ Add</Btn>
            <span className="text-[11px] text-stone-400">Shorts, skirt, shirt, coat, chudidhar, safari — or pick “Custom type…” and type any name.</span>
          </Card>
        )}

        <Card className="p-4 space-y-3" data-requirements>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="font-semibold">Requirement &amp; stock check</h3>
            <div className="flex gap-2 flex-wrap">
              <Btn variant="ghost" onClick={async () => { if (canEdit && !(await save())) return; setPrintMode("job"); }}><Printer size={14} /> Print job card</Btn>
              {canEdit && <Btn onClick={save} disabled={saving}><Save size={14} /> {saving ? "Saving…" : "Save spec"}</Btn>}
            </div>
          </div>
          {lines.length === 0 ? <p className="text-sm text-stone-400">Enter the size-wise quantity above to see what is needed.</p> : (
            <>
              <div className={`rounded-lg px-3 py-2 text-sm flex items-center gap-2 ${short.length ? "bg-amber-50 border border-amber-200 text-amber-900" : "bg-emerald-50 border border-emerald-200 text-emerald-900"}`} data-stock-banner>
                {short.length ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
                {short.length ? <span><b>{short.length}</b> item{short.length > 1 ? "s are" : " is"} short or not in stock — raise a purchase request below.</span> : <span><b>Everything is available</b> in inventory for this order.</span>}
                <span className="ml-auto font-semibold" data-total-kg>Total fabric: {totalKg.toFixed(1)} kg{fabKg("tshirt") > 0 && fabKg("pant") > 0 ? ` (T-shirt ${fabKg("tshirt").toFixed(1)} + Pant ${fabKg("pant").toFixed(1)})` : ""}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-req-table>
                  <thead className="text-xs uppercase text-stone-500 bg-stone-50"><tr><th className="text-left px-2 py-1.5">Item</th><th className="text-right px-2">Required</th><th className="text-left px-2">Matched in inventory</th><th className="text-right px-2">In stock</th><th className="text-right px-2">Short</th><th className="px-2"></th></tr></thead>
                  <tbody className="divide-y divide-stone-100">
                    {lines.map((l) => {
                      const [txt, cls] = statusBadge(l.status);
                      return (
                        <tr key={l.id} data-line={l.id}>
                          <td className="px-2 py-1.5"><div className="font-medium">{l.label}</div><div className="text-[11px] text-stone-400">{l.group}{l.pieces ? ` · ${l.pieces} pcs` : ""}{l.altRequired ? ` · ≈ ${l.altRequired} ${l.altUnit}` : ""}{l.calib ? ` · calibrated ×${l.calib.factor.toFixed(2)} from ${l.calib.pcs} pcs cut before` : ""}</div></td>
                          <td className="px-2 text-right font-mono whitespace-nowrap">{l.required} {l.unit}</td>
                          <td className="px-2">
                            <InventoryPicker line={l} fabrics={fabrics} items={invItems} value={choice[l.id]} onChange={(v) => setChoice({ ...choice, [l.id]: v })} />
                          </td>
                          <td className="px-2 text-right font-mono whitespace-nowrap">{l.have} {l.haveUnit}</td>
                          <td className="px-2 text-right font-mono whitespace-nowrap">{l.short > 0 ? <b className="text-rose-700">{l.short} {l.haveUnit}</b> : "—"}</td>
                          <td className="px-2"><span className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${cls}`}>{txt}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-stone-400">Fabric = pattern area ÷ marker efficiency × GSM × fabric-type factor (Mars, Lacoste, single jersey… each use different consumption) + 3 % wastage, then corrected by your own past cutting data once 50+ pieces of that fabric type have been cut. Accessories include a 3 % spare. All figures are estimates — adjust the quantities in the purchase request if needed.</p>
            </>
          )}
        </Card>

        {short.length > 0 && (
          <Card className="p-4 space-y-3" data-pr-draft>
            <h3 className="font-semibold">Purchase request (draft)</h3>
            <p className="text-xs text-stone-500">Untick what you do not want to buy, change the quantity, supplier or amount, then submit. It goes to the General Manager → Finance → Admin for approval.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs uppercase text-stone-500 bg-stone-50"><tr><th className="px-2 py-1.5"></th><th className="text-left px-2">Item</th><th className="px-2">Qty to buy</th><th className="px-2">Unit</th><th className="px-2">Vendor</th><th className="px-2">Amount ₹</th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {short.map((l) => {
                    const d = draft[l.id] || { on: false, qty: "", unit: "", vendor: "", amount: "" };
                    const up = (p) => setDraft({ ...draft, [l.id]: { ...d, ...p } });
                    return (
                      <tr key={l.id} data-pr-line={l.id}>
                        <td className="px-2"><input type="checkbox" checked={d.on} onChange={(e) => up({ on: e.target.checked })} aria-label={`Buy ${l.label}`} /></td>
                        <td className="px-2 py-1.5">{l.label}<div className="text-[11px] text-stone-400">needs {l.requiredCmp} {l.haveUnit}, has {l.have}</div></td>
                        <td className="px-2"><input className={`${inputCls} text-right`} style={{ width: 96 }} inputMode="decimal" value={d.qty} onChange={(e) => up({ qty: e.target.value })} aria-label="Qty to buy" /></td>
                        <td className="px-2"><input className={`${inputCls}`} style={{ width: 80 }} value={d.unit} onChange={(e) => up({ unit: e.target.value })} /></td>
                        <td className="px-2"><input className={`${inputCls}`} style={{ width: 144 }} value={d.vendor} onChange={(e) => up({ vendor: e.target.value })} placeholder="Supplier" /></td>
                        <td className="px-2"><input className={`${inputCls} text-right`} style={{ width: 96 }} inputMode="decimal" value={d.amount} onChange={(e) => up({ amount: e.target.value })} placeholder="0" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {canBuy ? <Btn onClick={submitPrs}><Send size={14} /> Submit for approval</Btn> : <p className="text-xs text-amber-700">Only the PM, GM or admin can submit a purchase request. Ask them to open this order's spec.</p>}
          </Card>
        )}

        {prs.length > 0 && <PurchaseList prs={prs} profile={profile} onChanged={loadPrs} pendingCount={pending.length} />}
        {msg && <p className="text-sm text-emerald-700" data-spec-msg>{msg}</p>}
      </div>
      {printMode && <OrderPrintModal orderId={order.id} mode={printMode} onClose={() => setPrintMode(null)} />}
    </WideModal>
  );
}

function PurchaseList({ prs, profile, onChanged, pendingCount }) {
  const [edit, setEdit] = useState(null);
  const canTouch = (p) => p.status === "Pending" && (p.requested_by === profile?.id || ["admin", "hr"].includes(profile?.role)) && !p.gm_approved_at && !p.finance_approved_at && !p.admin_approved_at;
  const saveEdit = async () => {
    const { data, error } = await supabase.rpc("update_purchase_request", { p_id: edit.id, p_data: { item: edit.item, quantity: edit.quantity, unit: edit.unit, amount: edit.amount, vendor: edit.vendor, notes: edit.notes } });
    if (error || data?.ok === false) return alert(`Couldn't update:\n${error?.message || data?.error}`);
    setEdit(null); onChanged();
  };
  const del = async (p) => {
    if (!window.confirm(`Withdraw the request for "${p.item}"?`)) return;
    const { error } = await supabase.from("purchase_requests").delete().eq("id", p.id);
    if (error) alert(error.message); onChanged();
  };
  const COL = { Pending: "bg-amber-100 text-amber-800", Approved: "bg-emerald-100 text-emerald-800", Rejected: "bg-rose-100 text-rose-800" };
  return (
    <Card className="p-4 space-y-2" data-pr-list>
      <h3 className="font-semibold">Purchase requests for this order {pendingCount ? <span className="text-xs font-normal text-amber-700">· {pendingCount} waiting for approval</span> : null}</h3>
      <div className="divide-y divide-stone-100">
        {prs.map((p) => (
          <div key={p.id} className="py-2 flex items-center gap-3 flex-wrap text-sm" data-pr-row>
            {edit?.id === p.id ? (
              <div className="flex-1 grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
                <input className={`${inputCls} md:col-span-2`} value={edit.item} onChange={(e) => setEdit({ ...edit, item: e.target.value })} aria-label="Item" />
                <input className={inputCls} inputMode="decimal" value={edit.quantity ?? ""} onChange={(e) => setEdit({ ...edit, quantity: e.target.value })} aria-label="Quantity" />
                <input className={inputCls} value={edit.unit || ""} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} aria-label="Unit" />
                <input className={inputCls} value={edit.vendor || ""} onChange={(e) => setEdit({ ...edit, vendor: e.target.value })} placeholder="Vendor" aria-label="Vendor" />
                <input className={inputCls} inputMode="decimal" value={edit.amount ?? ""} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} placeholder="₹" aria-label="Amount" />
                <div className="col-span-2 md:col-span-6 flex gap-2"><Btn onClick={saveEdit}>Save changes</Btn><Btn variant="ghost" onClick={() => setEdit(null)}>Cancel</Btn></div>
              </div>
            ) : (
              <>
                <div className="flex-1 min-w-[12rem]"><div className="font-medium">{p.item}</div><div className="text-xs text-stone-500">{p.quantity} {p.unit || ""}{p.vendor ? ` · ${p.vendor}` : ""} · {fmtMoney(p.amount)}</div></div>
                <span className={`text-[11px] px-2 py-0.5 rounded-full ${COL[p.status] || ""}`}>{p.status}</span>
                {canTouch(p) && <><button onClick={() => setEdit({ ...p })} className="text-stone-400 hover:text-indigo-700 p-1" title="Edit"><Pencil size={14} /></button><button onClick={() => del(p)} className="text-stone-400 hover:text-rose-700 p-1" title="Withdraw"><Trash2 size={14} /></button></>}
              </>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
