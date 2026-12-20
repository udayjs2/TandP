import { useState } from "react";
import { Camera, Plus } from "lucide-react";
import { Field, inputCls } from "./ui";
import { GarmentArt, Swatch } from "./GarmentArt";
import ColorCapture from "./ColorCapture";
import { COLOR_NAMES, COLOR_HEX, hexFor } from "../lib/orderSpec";
import { normHex } from "../lib/colorDetect";
import { lookSpec, hasLook, lookChips, STRIPE_PLACE_OPTS } from "../lib/estimateLook";

// colour name + exact shade + "from a photo" — same idea as the Order Spec colour field
export function ColorPick({ label, name, hex, onChange, options = [], listId, testid, canAdd, onAdd }) {
  const [cam, setCam] = useState(false);
  const shade = normHex(hex) || hexFor(name, "#cccccc");
  const known = options.find((o) => o.toLowerCase() === String(name || "").trim().toLowerCase());
  const extra = {}; // this fabric's own colours help name a photographed colour
  options.forEach((o) => { if (COLOR_HEX[o.toLowerCase()]) extra[o] = COLOR_HEX[o.toLowerCase()]; });
  return (
    <Field label={label}>
      <div className="flex gap-1.5">
        <input className={inputCls} list={listId} value={name || ""} data-testid={testid} aria-label={label} placeholder="Type or pick"
          onChange={(e) => { const v = e.target.value; onChange({ name: v, hex: COLOR_NAMES.includes(v.trim().toLowerCase()) ? hexFor(v) : normHex(hex) || "" }); }} />
        <input type="color" className="h-[38px] w-10 border border-stone-300 rounded-lg p-0.5 bg-white shrink-0" value={shade.length === 7 ? shade : "#cccccc"}
          onChange={(e) => onChange({ name, hex: e.target.value })} title="Pick the exact shade" aria-label={`${label} shade`} />
        <button type="button" onClick={() => setCam(true)} className="h-[38px] w-10 border border-stone-300 rounded-lg bg-white text-indigo-900 inline-flex items-center justify-center shrink-0" title="Take a photo of the colour" aria-label={`${label} from a photo`} data-testid="color-camera"><Camera size={16} /></button>
      </div>
      {name && !known && canAdd && <button type="button" onClick={() => onAdd?.(name.trim())} className="text-[11px] text-indigo-700 hover:underline mt-0.5 inline-flex items-center gap-0.5" data-testid="add-swatch-color"><Plus size={11} /> Add “{name.trim()}” to this fabric’s colours</button>}
      {cam && <ColorCapture extra={extra} onClose={() => setCam(false)} onPick={(c) => onChange({ name: c.name, hex: c.hex })} />}
    </Field>
  );
}

const Tog = ({ checked, onChange, children }) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />{children}</label>;

// the garment picture + its options for one estimate line
export default function EstimateLook({ line, set, fabricColors = [], idx = 0, canAddColor, onAddColor }) {
  const g = line.garment, { kind, spec } = lookSpec(g, line);
  const listId = `est-colors-${idx}`;
  const places = STRIPE_PLACE_OPTS[g] || [];
  const pick = (k) => (c) => set({ [k]: c.name, [`${k}_hex`]: c.hex });
  const contrastLabel = g === "tshirt" ? "Collar & cuff colour" : g === "pant" ? null : "Waistband colour";
  return (
    <div className="grid md:grid-cols-[1fr_auto] gap-4 border-t border-stone-100 pt-3" data-testid="est-look">
      <datalist id={listId}>{[...fabricColors, ...COLOR_NAMES.filter((c) => !fabricColors.map((x) => x.toLowerCase()).includes(c))].map((c) => <option key={c} value={c} />)}</datalist>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3">
        <ColorPick label="Fabric colour" name={line.color} hex={line.color_hex} options={fabricColors} listId={listId} testid="est-color" onChange={(c) => set({ color: c.name, color_hex: c.hex })} canAdd={canAddColor} onAdd={onAddColor} />
        {contrastLabel && <ColorPick label={contrastLabel} name={line.contrast} hex={line.contrast_hex} listId={listId} onChange={(c) => set({ contrast: c.name, contrast_hex: c.hex })} />}
        <div className="col-span-2 lg:col-span-3 grid sm:grid-cols-3 gap-x-3 gap-y-1">
          {g === "tshirt" && <div><Tog checked={line.tip} onChange={(v) => set({ tip: v })}>Collar / cuff tipping</Tog>
            {line.tip && <div className="mt-1"><ColorPick label="Tipping colour" name={line.tip_color} hex={line.tip_hex} listId={listId} onChange={pick("tip")} /><Tog checked={line.tip_double} onChange={(v) => set({ tip_double: v })}>Double tipping</Tog></div>}</div>}
          <div><Tog checked={line.stripes} onChange={(v) => set({ stripes: v, stripe_place: line.stripe_place || places[0]?.[0] || "" })}>Stripes</Tog>
            {line.stripes && <div className="mt-1">
              <ColorPick label="Stripe colour" name={line.stripe_color} hex={line.stripe_hex} listId={listId} onChange={pick("stripe")} />
              <div className="flex gap-2">
                <select className={inputCls} value={line.stripe_count || 1} onChange={(e) => set({ stripe_count: Number(e.target.value) })} aria-label="Number of stripes">{[1, 2, 3].map((n) => <option key={n} value={n}>{n} stripe{n > 1 ? "s" : ""}</option>)}</select>
                {places.length > 1 && <select className={inputCls} value={line.stripe_place || places[0][0]} onChange={(e) => set({ stripe_place: e.target.value })} aria-label="Stripe place">{places.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
              </div></div>}</div>
          {g !== "tshirt" && <div><Tog checked={line.patch} onChange={(v) => set({ patch: v })}>Logo patch</Tog>
            {line.patch && <div className="mt-1"><ColorPick label="Patch colour" name={line.patch_color} hex={line.patch_hex} listId={listId} onChange={pick("patch")} /></div>}</div>}
        </div>
      </div>
      <div className="text-center">
        <div className="border border-stone-200 rounded-lg p-2 bg-white inline-block" data-testid="est-picture">
          {hasLook(line) ? <GarmentArt kind={kind} spec={spec} width={g === "tshirt" ? 150 : 120} /> : <div className="w-[120px] h-[130px] flex items-center justify-center text-[11px] text-stone-400 px-2">Choose a colour to see the picture</div>}
        </div>
        {hasLook(line) && <div className="flex flex-wrap gap-1 justify-center mt-1 max-w-[190px]">{lookChips(g, line).map(([lab, n, h]) => <Swatch key={lab} label={lab} name={n} hex={h} />)}</div>}
      </div>
    </div>
  );
}
