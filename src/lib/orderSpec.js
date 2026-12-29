// Order spec helpers: garment kinds, fabric estimation, accessories (BOM), inventory matching, quality checklists.
// The estimates are engineering estimates (pattern area / marker efficiency × GSM) that are calibrated automatically from the
// shop's own cutting history; they are a starting point, every number can be edited before a purchase request is raised.

// ---------------------------------------------------------------- garment kinds
export const kindOf = (desc) => {
  const d = String(desc || "").toLowerCase();
  if (/pant|trouser|track|jogger|bottom/.test(d)) return "pant";
  if (/t-?shirt|tee\b|polo/.test(d)) return "tshirt";
  return "other";
};
export const KIND_LABEL = { tshirt: "T-shirt", pant: "Pant", other: "Dress / other" };
export const KIND_PREFIX = { tshirt: "T", pant: "P" }; // default size prefixes, the garment master can differ

// ---------------------------------------------------------------- other garments (shorts, skirt, shirt, coat, chudidhar, safari, custom)
// m = default fabric metres per piece at 150 cm width (editable per order); buttons / zips = accessories per piece
export const OTHER_TYPES = [
  { id: "short", label: "Shorts", m: 0.7, zips: 1, buttons: 1, re: /short|bermuda/ },
  { id: "skirt", label: "Skirt", m: 0.9, zips: 1, buttons: 1, re: /skirt|skort|pinafore/ },
  { id: "shirt_full", label: "Shirt — full sleeve", m: 1.6, buttons: 8, re: /full.{0,12}shirt|shirt.{0,12}full|long sleeve/ },
  { id: "shirt_half", label: "Shirt — half sleeve", m: 1.3, buttons: 8, re: /half.{0,12}shirt|shirt.{0,12}half|short sleeve/ },
  { id: "coat", label: "Coat", m: 2.2, buttons: 5, re: /coat|blazer|jacket/ },
  { id: "chudidhar", label: "Chudidhar", m: 2.8, zips: 1, re: /chudi|churi|salwar|kameez|kurta|punjabi/ },
  { id: "safari", label: "Safari", m: 2.5, buttons: 6, re: /safari/ },
  { id: "custom", label: "Custom type…", m: 1.5 },
];
export const otherLabel = (o = {}) => (o.type === "custom" ? (String(o.name || "").trim() || "Custom garment") : (OTHER_TYPES.find((t) => t.id === o.type)?.label || "Garment"));
// which picture to draw: the preset itself, or — for a custom name — the closest known shape to what was typed
export function shapeFor(o = {}) {
  if (o.type && o.type !== "custom") return o.type;
  const n = String(o.name || "").toLowerCase();
  if (/pant|trouser|track|jogger|legging/.test(n)) return "pant";
  if (/shirt/.test(n) && /full|long/.test(n)) return "shirt_full";
  const hit = OTHER_TYPES.find((t) => t.re && t.re.test(n));
  if (hit) return hit.id;
  if (/shirt|polo|tee|top|blouse|vest|bib|apron/.test(n)) return /blouse|long/.test(n) ? "shirt_full" : "shirt_half";
  if (/frock|dress|pinafore/.test(n)) return "skirt";
  if (/overall|coverall|suit|uniform|gown/.test(n)) return "coat";
  return "generic";
}
// the order item this garment belongs to (by type, or by the typed custom name), if any
export const otherItemOf = (o = {}, items = []) => {
  const t = OTHER_TYPES.find((x) => x.id === o.type);
  const words = o.type === "custom" ? String(o.name || "").trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean) : [];
  const re = o.type === "custom" ? (words.length ? new RegExp(words.join(".*"), "i") : null) : t?.re;
  return (re && items.find((it) => re.test(String(it.description || "").toLowerCase()))) || null;
};
export const otherDefaultQty = (o, items = []) => Number(otherItemOf(o, items)?.quantity) || 0;
export const BOTTOM_SHAPES = ["short", "skirt", "pant"];
export const isBottom = (o) => BOTTOM_SHAPES.includes(shapeFor(o));
export const STRIPE_PLACES = { bottom: [["side", "Side stripe (each side)"], ["hem", "Hem band"]], top: [["chest", "Across the chest"], ["sleeves", "On the sleeves"], ["both", "Chest and sleeves"]] };
// T-shirt types, collar types and trouser / shorts patches (order spec)
export const TSHIRT_TYPES = ["Crew neck", "Round neck", "V-neck", "Scoop neck", "Polo T-shirt", "Henley T-shirt", "Collar T-shirt", "Plain T-shirt", "Graphic T-shirt", "Striped T-shirt", "Pocket T-shirt", "Ringer T-shirt", "Oversized T-shirt", "Slim fit T-shirt", "Long sleeve T-shirt", "Longline T-shirt", "Crop T-shirt", "Muscle T-shirt"];
export const COLLAR_TYPES = ["Round neck rib (crew)", "V-neck rib", "Scoop neck rib", "Polo collar (flat knit)", "Polo collar with tipping", "Shirt collar (spread)", "Mandarin / band collar", "Henley (placket, no collar)", "Boat neck", "Hooded", "No collar (sleeveless / muscle)"];
export const PATCH_TYPES = ["Logo patch", "Woven label patch", "Embroidered patch", "Rubber / PVC patch", "Badge / emblem", "Leather patch"];
export const PATCH_SHAPES = [["round", "Round"], ["square", "Square"], ["rect", "Rectangle"]];
export const PATCH_PLACES = [["hip", "Side hip (below the waist)"], ["thigh", "Thigh"], ["back_pocket", "Back pocket"], ["knee", "Knee"], ["waist_front", "Front waistband"]];
export const patchText = (o = {}) => o.patch ? `${o.patch_type || "Patch"}, ${(PATCH_SHAPES.find(([v]) => v === o.patch_shape) || PATCH_SHAPES[0])[1].toLowerCase()}, ${(PATCH_PLACES.find(([v]) => v === o.patch_place) || PATCH_PLACES[0])[1].toLowerCase()} — ${o.patch_color || "colour?"}` : "";
export const stripePlace = (o = {}) => { const list = STRIPE_PLACES[isBottom(o) ? "bottom" : "top"]; return list.some(([v]) => v === o.stripe_place) ? o.stripe_place : list[0][0]; };

// ---------------------------------------------------------------- colours
export const COLOR_HEX = {
  white: "#f8f8f6", black: "#1c1c1e", navy: "#1f2a5c", "navy blue": "#1f2a5c", "royal blue": "#2457c5", "sky blue": "#7ab8e8", blue: "#2a62c9",
  red: "#d0302f", maroon: "#7a1f2b", green: "#2f8f4e", "bottle green": "#17573a", "light green": "#8cc98f", yellow: "#f2cf2e", mustard: "#d4a017",
  orange: "#ee7b25", grey: "#9a9a9a", "grey melange": "#b5b5b5", brown: "#7a5232", pink: "#f08fb0", purple: "#6b3fa0", cream: "#f2ead3",
  beige: "#d9c7a3", khaki: "#b09a62", "olive green": "#6b7a2f", teal: "#1d8a8a", "light blue": "#a9d0f0",
};
export const COLOR_NAMES = Object.keys(COLOR_HEX);
export const hexFor = (name, fallback = "#cfcfcf") => COLOR_HEX[String(name || "").trim().toLowerCase()] || fallback;
export const contrastInk = (hex) => {
  const h = String(hex || "#888").replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16) || 0;
  const l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? "#1c1c1e" : "#ffffff";
};

// ---------------------------------------------------------------- fabric types
// factor = extra consumption vs single jersey (loop structure, shrinkage allowance, cutting loss). Editable defaults, refined by history.
export const FABRIC_TYPES = [
  { name: "Single jersey", factor: 1.0, knit: true },
  { name: "Lacoste / Pique", factor: 1.06, knit: true },
  { name: "Mars", factor: 1.08, knit: true },
  { name: "Interlock", factor: 1.04, knit: true },
  { name: "Rib", factor: 0.96, knit: true },
  { name: "Dri-fit / Polyester", factor: 0.98, knit: true },
  { name: "Lycra jersey", factor: 0.97, knit: true },
  { name: "Cotton poplin", factor: 1.0, knit: false },
  { name: "Twill", factor: 1.02, knit: false },
  { name: "Drill", factor: 1.03, knit: false },
  { name: "Polyester-viscose (suiting)", factor: 1.02, knit: false },
  { name: "Super poly", factor: 0.98, knit: true },
  { name: "T815", factor: 1.02, knit: false },
  { name: "Honeycomb", factor: 1.05, knit: true },
  { name: "Spandex", factor: 0.97, knit: true },
];
export const fabricFactor = (type) => {
  const n = norm(type);
  const hit = FABRIC_TYPES.find((f) => norm(f.name) === n) || FABRIC_TYPES.find((f) => n && (norm(f.name).includes(n) || n.includes(norm(f.name).split(/lacoste|pique/)[0] || "~")));
  if (hit) return hit.factor;
  if (/lacoste|pique/.test(n)) return 1.06;
  if (/mars/.test(n)) return 1.08;
  if (/honey/.test(n)) return 1.05;
  return 1.0;
};
export const DEFAULT_GSM = { "Single jersey": 180, "Lacoste / Pique": 200, Mars: 210, Interlock: 220, Rib: 220, "Dri-fit / Polyester": 140, "Lycra jersey": 190, "Cotton poplin": 120, Twill: 200, Drill: 240, "Polyester-viscose (suiting)": 220, "Super poly": 150, T815: 230, Honeycomb: 190, Spandex: 200 };

export const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---------------------------------------------------------------- pattern dimensions (cm) and fabric per piece
const num = (v) => Number(String(v).replace(/[^0-9.]/g, "")) || 0;
// letter sizes -> chest (T-shirt) / waist (pant) in inches; numeric sizes are read as they are
const LETTER_CHEST = { XXS: 30, XS: 32, S: 36, M: 38, L: 40, XL: 42, XXL: 44, "2XL": 44, XXXL: 46, "3XL": 46, "4XL": 48, "5XL": 50 };
const LETTER_WAIST = { XXS: 24, XS: 26, S: 28, M: 30, L: 32, XL: 34, XXL: 36, "2XL": 36, XXXL: 38, "3XL": 38, "4XL": 40, "5XL": 42 };
export const sizeNum = (sz, kind = "tshirt") => {
  const t = String(sz ?? "").toUpperCase().replace(/\s+/g, "");
  if (/^FREE/.test(t)) return kind === "pant" ? 30 : 38;
  const letter = t.match(/(?:^|[^A-Z0-9])((?:[2-5]|X{1,3})?X?[SML]|[2-5]XL|XXL|XXXL)$/) || t.match(/^((?:[2-5]|X{1,3})?X?[SML]|[2-5]XL|XXL|XXXL)$/);
  if (letter) { const v = (kind === "pant" ? LETTER_WAIST : LETTER_CHEST)[letter[1]]; if (v) return v; }
  const m = t.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
export function teeDims(n, full = false) {
  const chest = n * 2.54;
  return { chest, length: 0.68 * chest + 8, sleeve: full ? 0.62 * chest + 6 : 0.24 * chest + 5, bicep: 0.37 * chest + 4 };
}
export function pantDims(n) {
  const waist = n * 2.54, hip = waist + 16;
  const outseam = (26 + (n - 20) * 0.75) * 2.54;
  return { waist, hip, outseam, inseam: outseam - 0.2 * 2.54 * 9, rise: 0.25 * outseam };
}
// cut area in cm² (before marker loss)
export function pieceArea(kind, n, full = false) {
  if (kind === "tshirt") {
    const d = teeDims(n, full);
    return 2 * (d.chest / 2 + 3) * (d.length + 3) + 2 * d.bicep * (d.sleeve + 2);
  }
  if (kind === "pant") {
    const d = pantDims(n);
    const top = d.hip / 4 + 3, bottom = 0.62 * (d.hip / 4) + 3;
    return 4 * ((top + bottom) / 2) * (d.outseam + 6) + (d.waist + 6) * 8 + 2 * 18 * 20;
  }
  return 0;
}
const MARKER_EFF = 0.88; // share of the fabric that ends up in the garment (rest is cutting loss)
export const WASTAGE = 0.03; // extra for defects / end-bits

// kg and metres for one piece
export function fabricPerPiece(kind, size, { type, gsm, calib = 1, width = 150, full = false }) {
  const n = sizeNum(size, kind);
  if (!n) return { kg: 0, m: 0 };
  const area = pieceArea(kind, n, full) / MARKER_EFF; // cm²
  const g = Number(gsm) || DEFAULT_GSM[type] || 180;
  const kg = (area / 10000) * (g / 1000) * fabricFactor(type) * calib * (1 + WASTAGE);
  const m = area / Math.max(60, Number(width) || 150) / 100 * (1 + WASTAGE);
  return { kg, m };
}

// calibration from the shop's own cutting history: actual kg used vs estimated for the same fabric type
export function calibrationFromHistory({ usage = [], entries = [], fabrics = [] }) {
  const ent = Object.fromEntries(entries.filter((e) => e.status !== "Rejected").map((e) => [e.id, e]));
  const fab = Object.fromEntries(fabrics.map((f) => [f.id, f]));
  const byEntry = {};
  usage.filter((u) => !u.restored && ent[u.cutting_entry_id] && fab[u.fabric_id]).forEach((u) => (byEntry[u.cutting_entry_id] = byEntry[u.cutting_entry_id] || []).push(u));
  const acc = {};
  Object.entries(byEntry).forEach(([id, rows]) => {
    if (rows.length !== 1) return; // only single-fabric cuts are clean
    const e = ent[id], f = fab[rows[0].fabric_id];
    const kind = kindOf(e.item_description);
    if (kind === "other") return;
    let est = 0, pcs = 0;
    Object.entries(e.sizes || {}).forEach(([k, q]) => {
      const sz = k.includes("-") ? k.split("-").slice(1).join("-") : k;
      const pre = k.includes("-") ? k.split("-")[0] : "";
      if (pre && pre !== KIND_PREFIX[kind]) return;
      est += (Number(q) || 0) * fabricPerPiece(kind, sz, { type: f.fabric_type, gsm: f.weight_gsm }).kg;
      pcs += Number(q) || 0;
    });
    const act = Number(rows[0].kg_used) || 0;
    if (!est || !act || !pcs) return;
    const key = norm(f.fabric_type);
    acc[key] = acc[key] || { est: 0, act: 0, pcs: 0 };
    acc[key].est += est; acc[key].act += act; acc[key].pcs += pcs;
  });
  const out = {};
  Object.entries(acc).forEach(([k, v]) => { if (v.pcs >= 50) out[k] = { factor: Math.min(1.4, Math.max(0.7, v.act / v.est)), pcs: v.pcs }; });
  return out;
}

// ---------------------------------------------------------------- T-shirt colour helpers
export const collarTipType = (t = {}) => t.collar_tipping_type || t.tipping_type || "single";
export const cuffTipType = (t = {}) => t.cuff_tipping_type || t.tipping_type || "single";
export const collarTipColor = (t = {}) => t.tipping_color || "";
export const cuffTipColor = (t = {}) => t.cuff_tipping_color || t.tipping_color || "";
export const TEE_PANELS = { two: [["color_upper", "Upper body", 0.4], ["color_lower", "Lower body", 0.6]], three: [["color_upper", "Upper body", 0.3], ["color_mid", "Middle band", 0.3], ["color_lower", "Lower body", 0.4]] };
// who gets how much of the fabric: [{ part, color, share }] merged by colour name
export function teeColourSplit(t = {}) {
  const base = t.color || "";
  const sleeveShare = t.sleeve_color && norm(t.sleeve_color) !== norm(base) ? 0.25 : 0;
  const parts = [];
  if (t.multi_color) (TEE_PANELS[t.block_layout === "three" ? "three" : "two"]).forEach(([k, label, w]) => parts.push({ part: label, color: t[k] || base, share: w * (1 - sleeveShare) }));
  else parts.push({ part: "Body", color: base, share: 1 - sleeveShare });
  if (sleeveShare) parts.push({ part: "Sleeves", color: t.sleeve_color, share: sleeveShare });
  const merged = [];
  parts.forEach((x) => { const hit = merged.find((m) => norm(m.color) === norm(x.color)); if (hit) { hit.share += x.share; hit.part += " + " + x.part; } else merged.push({ ...x }); });
  return merged;
}

// ---------------------------------------------------------------- extra T-shirt / pant styles (e.g. another colour for other classes)
// spec.variants = [{ id, kind: "tshirt" | "pant", label: "Class 6-10", enabled, sizes: {size: qty}, …same fields as spec.tshirt / spec.pant }]
export const variantsOf = (spec = {}, kind) => (Array.isArray(spec.variants) ? spec.variants : []).filter((v) => v && v.enabled !== false && (!kind || v.kind === kind));
export const styleTag = (s = {}) => (String(s.label || "").trim() ? ` (${String(s.label).trim()})` : "");
export const styleTitle = (kind, s = {}) => `${KIND_LABEL[kind]}${String(s.label || "").trim() ? ` — ${String(s.label).trim()}` : ""}`;

// ---------------------------------------------------------------- bill of materials
export const BOM = {
  tshirt: { collarSets: 1, buttons: 2, threadCones: 0.05, labels: 3, polybag: 1 },
  pant: { buttons: 1, zips: 1, threadCones: 0.07, labels: 3, polybag: 1, elasticPerWaistM: 1.0, stripeAllowanceCm: 5 },
};
export const ACC_SPARE = 0.03;
const up = (x, step = 1) => Math.ceil(Math.max(0, x) / step - 1e-9) * step;

export function sizeTotals(counts) {
  return Object.entries(counts || {}).reduce((t, [, q]) => t + (Number(q) || 0), 0);
}

// spec = order_specs.spec ; plans = { tshirt: {size:qty}, pant: {size:qty} } ; calibMap from calibrationFromHistory
export function buildRequirements(spec = {}, plans = {}, calibMap = {}) {
  const lines = [];
  let pre = "", tg = ""; // id prefix and label tag of the style being added (extra T-shirt / pant styles)
  const add = (l) => lines.push({ id: `${pre}${l.kind}-${l.group}-${l.label}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"), ...l });
  const doTee = (tshirt, counts) => {
    const total = sizeTotals(counts);
    if (total > 0) {
      const calib = calibMap[norm(tshirt.fabric_type)]?.factor || 1;
      let kg = 0;
      Object.entries(counts).forEach(([sz, q]) => { kg += (Number(q) || 0) * fabricPerPiece("tshirt", sz, { type: tshirt.fabric_type, gsm: tshirt.gsm, calib, full: tshirt.sleeve_length === "full" }).kg; });
      const split = teeColourSplit(tshirt);
      split.forEach((sp) => add({ kind: "tshirt", group: "Fabric", label: `T-shirt${tg} fabric${split.length > 1 ? ` (${sp.part})` : ""} — ${tshirt.fabric_type || "type?"} ${tshirt.gsm || ""}${tshirt.gsm ? " GSM" : ""} ${sp.color || ""}`.replace(/\s+/g, " ").trim(),
        required: round(kg * sp.share, 1), unit: "kg", fabric: { type: tshirt.fabric_type, gsm: tshirt.gsm, color: sp.color }, pieces: total, calib: calibMap[norm(tshirt.fabric_type)] || null }));
      const tipTxt = tshirt.tipping ? ` — collar ${collarTipType(tshirt) === "double" ? "double " : ""}${collarTipColor(tshirt)} tipping, cuffs ${cuffTipType(tshirt) === "double" ? "double " : ""}${cuffTipColor(tshirt)} tipping` : "";
      add({ kind: "tshirt", group: "Collar & cuffs", label: `Collar & cuff sets${tg} — ${tshirt.collar_type ? tshirt.collar_type + ", " : ""}${tshirt.collar_color || tshirt.color || "colour?"}${tipTxt}`.replace(/\s+/g, " "),
        required: up(total * BOM.tshirt.collarSets * (1 + ACC_SPARE)), unit: "sets", keywords: [["collar"], ["cuff"]], color: tshirt.collar_color || tshirt.color });
      add({ kind: "tshirt", group: "Buttons", label: `Buttons (placket${tg})`, required: up(total * BOM.tshirt.buttons * (1 + ACC_SPARE)), unit: "pcs", keywords: [["button"]], color: tshirt.button_color || tshirt.color });
      add({ kind: "tshirt", group: "Thread", label: `Sewing thread${tg} — ${tshirt.color || "body colour"}`, required: up(total * BOM.tshirt.threadCones * (1 + ACC_SPARE)), unit: "cones", keywords: [["thread"]], color: tshirt.color });
      add({ kind: "tshirt", group: "Labels & packing", label: `Labels (brand, size, care${tg})`, required: up(total * BOM.tshirt.labels), unit: "pcs", keywords: [["label"]] });
      add({ kind: "tshirt", group: "Labels & packing", label: `Poly bags (T-shirt${tg})`, required: up(total * BOM.tshirt.polybag * (1 + ACC_SPARE)), unit: "pcs", keywords: [["poly"], ["bag"]] });
    }
  };
  const doPant = (pant, counts) => {
    const total = sizeTotals(counts);
    if (total > 0) {
      const calib = calibMap[norm(pant.fabric_type)]?.factor || 1;
      let kg = 0, m = 0, outseamM = 0, waistM = 0;
      Object.entries(counts).forEach(([sz, q]) => {
        const f = fabricPerPiece("pant", sz, { type: pant.fabric_type, gsm: pant.gsm, calib }); const n = sizeNum(sz, "pant"); const d = pantDims(n);
        kg += (Number(q) || 0) * f.kg; m += (Number(q) || 0) * f.m; outseamM += (Number(q) || 0) * (d.outseam + BOM.pant.stripeAllowanceCm) / 100; waistM += (Number(q) || 0) * d.waist / 100;
      });
      add({ kind: "pant", group: "Fabric", label: `Pant${tg} fabric — ${pant.fabric_type || "type?"} ${pant.gsm || ""}${pant.gsm ? " GSM" : ""} ${pant.color || ""}`.replace(/\s+/g, " ").trim(),
        required: round(kg, 1), unit: "kg", altRequired: round(m, 0), altUnit: "m", fabric: { type: pant.fabric_type, gsm: pant.gsm, color: pant.color }, pieces: total, calib: calibMap[norm(pant.fabric_type)] || null });
      if (pant.closure === "elastic") add({ kind: "pant", group: "Elastic", label: `Waist elastic${tg}`, required: up(waistM * BOM.pant.elasticPerWaistM * (1 + ACC_SPARE)), unit: "m", keywords: [["elastic"]] });
      else {
        add({ kind: "pant", group: "Zips", label: `Zips (fly${tg})`, required: up(total * BOM.pant.zips * (1 + ACC_SPARE)), unit: "pcs", keywords: [["zip"]], color: pant.color });
        add({ kind: "pant", group: "Buttons", label: `Buttons (waist${tg})`, required: up(total * BOM.pant.buttons * (1 + ACC_SPARE)), unit: "pcs", keywords: [["button"]], color: pant.color });
      }
      if (pant.stripes) add({ kind: "pant", group: "Stripes", label: `Side stripe tape${tg} — ${pant.stripe_color || "colour?"} (${pant.stripe_count || 1} line${Number(pant.stripe_count || 1) > 1 ? "s" : ""} each side)`,
        required: up(outseamM * 2 * (Number(pant.stripe_count) || 1) * (1 + ACC_SPARE)), unit: "m", keywords: [["stripe"], ["tape"]], color: pant.stripe_color });
      if (pant.patch) add({ kind: "pant", group: "Patches", label: `Patch${tg} — ${patchText(pant)}`, required: up(total * (1 + ACC_SPARE)), unit: "pcs", keywords: [["patch"], ["badge"]], color: pant.patch_color });
      if (pant.piping) add({ kind: "pant", group: "Piping", label: `Zero piping${tg} — ${pant.piping_color || "colour?"}`, required: up(outseamM * 2 * (1 + ACC_SPARE)), unit: "m", keywords: [["piping"]], color: pant.piping_color });
      add({ kind: "pant", group: "Thread", label: `Sewing thread${tg} — ${pant.color || "body colour"}`, required: up(total * BOM.pant.threadCones * (1 + ACC_SPARE)), unit: "cones", keywords: [["thread"]], color: pant.color });
      add({ kind: "pant", group: "Labels & packing", label: `Labels (brand, size, care${tg})`, required: up(total * BOM.pant.labels), unit: "pcs", keywords: [["label"]] });
      add({ kind: "pant", group: "Labels & packing", label: `Poly bags (pant${tg})`, required: up(total * BOM.pant.polybag * (1 + ACC_SPARE)), unit: "pcs", keywords: [["poly"], ["bag"]] });
    }
  };
  // the main T-shirt / pant, then each extra style (another colour for other classes)
  if (spec.tshirt && spec.tshirt.enabled !== false) { tg = styleTag(spec.tshirt); doTee(spec.tshirt, plans.tshirt || {}); }
  if (spec.pant && spec.pant.enabled !== false) { tg = styleTag(spec.pant); doPant(spec.pant, plans.pant || {}); }
  variantsOf(spec).forEach((v) => { pre = `v-${v.id}-`; tg = styleTag(v); (v.kind === "pant" ? doPant : doTee)(v, plans[`v:${v.id}`] || {}); });
  pre = ""; tg = "";
  (spec.others || []).filter((o) => o && o.enabled !== false).forEach((o) => {
    const planTotal = sizeTotals(plans[`o:${o.id}`] || {});
    const q = planTotal > 0 ? planTotal : Number(o.qty) || 0; if (!(q > 0)) return;
    const t = OTHER_TYPES.find((x) => x.id === o.type) || {};
    const label = otherLabel(o);
    const mPer = Number(o.m_per_piece) || t.m || 1.5;
    const g = Number(o.gsm) || DEFAULT_GSM[o.fabric_type] || 180;
    const kg = q * mPer * 1.5 * (g / 1000) * (1 + WASTAGE);
    const pre = `other-${o.id}`;
    add({ id: `${pre}-fabric`, kind: "other", group: "Fabric", label: `${label} fabric — ${o.fabric_type || "type?"} ${o.gsm || ""}${o.gsm ? " GSM" : ""} ${o.color || ""}`.replace(/\s+/g, " ").trim(),
      required: round(kg, 1), unit: "kg", altRequired: round(q * mPer * (1 + WASTAGE), 0), altUnit: "m", fabric: { type: o.fabric_type, gsm: o.gsm, color: o.color }, pieces: q, calib: null });
    if (t.buttons) add({ id: `${pre}-buttons`, kind: "other", group: "Buttons", label: `Buttons (${label})`, required: up(q * t.buttons * (1 + ACC_SPARE)), unit: "pcs", keywords: [["button"]], color: o.color });
    if (t.zips) add({ id: `${pre}-zips`, kind: "other", group: "Zips", label: `Zips (${label})`, required: up(q * t.zips * (1 + ACC_SPARE)), unit: "pcs", keywords: [["zip"]], color: o.color });
    if (o.stripes) {
      const place = stripePlace(o), n = Number(o.stripe_count) || 1;
      const perPiece = isBottom(o) ? (place === "hem" ? (shapeFor(o) === "skirt" ? 1.6 : 0.9) : (shapeFor(o) === "pant" ? 1.0 : 0.45) * 2) : (place === "chest" ? 0.6 : place === "sleeves" ? 0.8 : 1.4);
      add({ id: `${pre}-stripes`, kind: "other", group: "Stripes", label: `Stripe tape (${label}) — ${o.stripe_color || "colour?"}, ${n} line${n > 1 ? "s" : ""}, ${STRIPE_PLACES[isBottom(o) ? "bottom" : "top"].find(([v]) => v === place)?.[1].toLowerCase()}`, required: up(q * perPiece * n * (1 + ACC_SPARE)), unit: "m", keywords: [["stripe"], ["tape"]], color: o.stripe_color });
    }
    if (o.patch && isBottom(o)) add({ id: `${pre}-patch`, kind: "other", group: "Patches", label: `Patch (${label}) — ${patchText(o)}`, required: up(q * (1 + ACC_SPARE)), unit: "pcs", keywords: [["patch"], ["badge"]], color: o.patch_color });
    add({ id: `${pre}-thread`, kind: "other", group: "Thread", label: `Sewing thread (${label}) — ${o.color || "body colour"}`, required: up(q * 0.03 * (1 + ACC_SPARE)), unit: "cones", keywords: [["thread"]], color: o.color });
    add({ id: `${pre}-labels`, kind: "other", group: "Labels & packing", label: `Labels (${label})`, required: up(q), unit: "pcs", keywords: [["label"]] });
    add({ id: `${pre}-bags`, kind: "other", group: "Labels & packing", label: `Poly bags (${label})`, required: up(q * (1 + ACC_SPARE)), unit: "pcs", keywords: [["poly"], ["bag"]] });
  });
  return lines;
}
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------- inventory matching
const has = (hay, needle) => norm(hay).includes(norm(needle));
export function fabricCandidates(line, fabrics) {
  const f = line.fabric || {};
  const t = norm(f.type);
  return (fabrics || []).map((r) => {
    let score = 0;
    const rt = norm(r.fabric_type);
    if (t && (rt === t || rt.includes(t) || t.includes(rt))) score += 4; else if (t) return null;
    if (f.color && r.color && (has(r.color, f.color) || has(f.color, r.color))) score += 3;
    else if (f.color && r.color) score -= 3;
    if (f.gsm && r.weight_gsm) { const dev = Math.abs(Number(r.weight_gsm) - Number(f.gsm)) / Number(f.gsm); if (dev <= 0.08) score += 2; else score -= 2; }
    return { row: r, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
}
export function itemCandidates(line, items) {
  const kws = line.keywords || [];
  return (items || []).map((r) => {
    const name = `${r.name} ${r.category}`;
    const hit = kws.every((alts) => alts.some((k) => has(name, k)));
    if (!hit) return null;
    let score = 1;
    const named = COLOR_NAMES.filter((c) => has(r.name, c));
    // an item named for another colour (e.g. "Navy thread" for a grey order) is not a match
    if (line.color && named.length && !named.some((c) => has(line.color, c) || has(c, line.color))) return null;
    if (line.color && has(r.name, line.color)) score += 2;
    if (line.group === "Thread" && /thread/i.test(r.category)) score += 1;
    return { row: r, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
}
// attach stock info; `choice` is the user's override { lineId: inventoryRowId }
export function matchInventory(lines, fabrics, items, choice = {}) {
  return lines.map((l) => {
    const isFab = l.group === "Fabric";
    const cands = isFab ? fabricCandidates(l, fabrics) : itemCandidates(l, items);
    let picked;
    if (choice[l.id] === "none") picked = [];
    else if (choice[l.id]) {
      // a row picked by hand from the full inventory list may be outside the suggested matches (another fabric type, say)
      picked = cands.filter((c) => c.row.id === choice[l.id]);
      if (!picked.length) picked = (isFab ? fabrics : items || []).filter((r) => r.id === choice[l.id]).map((row) => ({ row, score: 0 }));
    }
    else if (isFab) picked = cands.filter((c) => c.score >= cands[0]?.score && c.score >= 4); // every fabric row that is as good as the best
    else picked = cands.slice(0, 1);
    let have = 0, haveUnit = l.unit;
    if (isFab) {
      const kg = picked.reduce((t, c) => t + (Number(c.row.stock_kg) || 0), 0);
      const m = picked.reduce((t, c) => t + (Number(c.row.stock_meters) || 0), 0);
      if (kg > 0 || !(m > 0) || !l.altRequired) have = kg;
      else { have = m; haveUnit = l.altUnit; }
    } else have = picked.reduce((t, c) => t + (Number(c.row.quantity) || 0), 0);
    const required = haveUnit === l.altUnit && l.altUnit ? l.altRequired : l.required;
    const short = Math.max(0, round(required - have, 1));
    const status = isFab && l.pieces > 0 && !(required > 0) ? "nosize" : required <= have ? "ok" : have > 0 ? "low" : "none";
    return { ...l, candidates: cands, pickedIds: picked.map((c) => c.row.id), have: round(have, 1), haveUnit, requiredCmp: required, short, status };
  });
}

// ---------------------------------------------------------------- Quality Gate 1: first stitched piece
const G1_COMMON = [
  { key: "size_chart", label: "Measurements match the size chart", hint: "Fill the measurement table below; out-of-tolerance points fail." },
  { key: "colour", label: "Body colour matches the approved image / sample", hint: "Check under daylight / tube light beside the swatch." },
  { key: "fabric", label: "Fabric type and GSM as per order", hint: "Hand feel, GSM cutter check, no defects." },
  { key: "stitch", label: "Stitch quality", hint: "SPI, no skipped / broken stitches, straight seams, no puckering." },
  { key: "labels", label: "Labels and tags as specified", hint: "Brand, size and care labels in the right place." },
  { key: "finish", label: "Thread trimming, cleanliness and pressing", hint: "No loose threads, stains or shine." },
];
const G1_TSHIRT = [
  { key: "collar_colour", label: "Collar and cuff colour matches the image", hint: "Compare with the collar & cuff swatch." },
  { key: "tipping", label: "Tipping stripes: colour, single / double type and position as per image (placket colour too)", hint: "Same colour and order as the image; evenly placed on collar and both cuffs." },
  { key: "collar_shape", label: "Collar shape, roll and symmetry", hint: "Points equal, lies flat, no twisting." },
  { key: "placket", label: "Placket, buttons and buttonholes", hint: "Straight placket, firm buttons, holes cut clean." },
  { key: "sleeve_hem", label: "Sleeve and bottom hem", hint: "Even, same on both sides." },
  { key: "print", label: "Print / logo placement", hint: "Position, size, colour and sharpness." },
];
const G1_PANT = [
  { key: "stripe_colour", label: "Stripes attached are the same colour as the image", hint: "Colour, number of lines and width as per image." },
  { key: "stripe_attach", label: "Stripe / piping attachment: straight, even, no puckering", hint: "Runs straight from waist to hem on both legs; no twisting." },
  { key: "length_after", label: "Pant length after attaching stripes is still the same", hint: "Measure the length before and after stripes (table below); shortening beyond tolerance fails." },
  { key: "piping", label: "Zero piping: colour, evenness and join at the waistband", hint: "Thin, even and joined neatly." },
  { key: "waist", label: "Waist, elastic / zip and button", hint: "Zip runs smoothly, button firm, elastic stretches back." },
  { key: "pockets", label: "Pockets and bartacks", hint: "Symmetrical pockets, bartacks at stress points." },
];
// ---- which first-piece checklist an item gets: one specific list per garment type, so a skirt is never asked about pant details.
export const G1_TYPE_LABEL = { tshirt: "T-shirt", pant: "Pant", short: "Shorts", skirt: "Skirt", shirt: "Shirt", coat: "Coat / jacket", dress: "Dress / kurta / chudidhar", other: "Garment" };
export const checklistKind = (desc) => {
  const d = String(desc || "").toLowerCase();
  if (/short|bermuda|capri/.test(d)) return "short";
  if (/skirt|skort|skit|pinafore/.test(d)) return "skirt";
  if (/pant|trouser|track|jogger|bottom|pyjama|pajama|lower|slack|jeans|legging/.test(d)) return "pant";
  if (/t[-\s]?shirt|\btee\b|polo|\bvest\b/.test(d)) return "tshirt";
  if (/shirt|safari|blouse/.test(d)) return "shirt";
  if (/coat|blazer|jacket|waistcoat/.test(d)) return "coat";
  if (/frock|dress|kurta|chudi|churi|salwar|kameez|punjabi|gown|\btop\b|saree|lehenga|langa/.test(d)) return "dress";
  return "other";
};
export const hasLengthCheck = (type) => ["pant", "short", "skirt"].includes(type); // length before / after attaching stripes
const G1_SHORT = [
  { key: "stripe_colour", label: "Stripes attached are the same colour as the image", hint: "Colour, number of lines and width as per image." },
  { key: "stripe_attach", label: "Stripe / piping attachment: straight, even, no puckering", hint: "Runs straight from waist to hem on both legs; no twisting." },
  { key: "length_after_short", label: "Shorts length after attaching stripes is still the same", hint: "Measure the length before and after stripes (table below); shortening beyond tolerance fails." },
  { key: "waist", label: "Waist, elastic / zip and button", hint: "Zip runs smoothly, button firm, elastic stretches back." },
  { key: "pockets", label: "Pockets and bartacks", hint: "Symmetrical pockets, bartacks at stress points." },
  { key: "short_hem", label: "Leg opening hem is even and the same on both legs", hint: "Equal width and hem depth." },
];
const G1_SKIRT = [
  { key: "skirt_trim", label: "Stripes / lace / border attached: same colour and position as the image, straight and even", hint: "Compare with the approved image; no puckering where it is attached." },
  { key: "length_after_skirt", label: "Skirt length after attaching stripes / border is still the same", hint: "Measure the length before and after (table below); shortening beyond tolerance fails." },
  { key: "skirt_waist", label: "Waistband, elastic / zip / hook and button", hint: "Zip runs smoothly, hook and button firm, elastic stretches back, waistband flat." },
  { key: "skirt_flare", label: "Pleats / gathers / flare are even and as per the sample", hint: "Equal pleat depth and spacing; gathers spread evenly; no twisting." },
  { key: "skirt_hem", label: "Hem is even all round; length is the same at front, back and sides", hint: "Measure at several points; hem is straight and secure." },
  { key: "skirt_lining", label: "Lining / inner layer (if any) is attached properly and does not hang below the hem", hint: "Mark N/A if the skirt has no lining." },
  { key: "skirt_pocket", label: "Pockets (if any) and bartacks at stress points", hint: "Mark N/A if there are no pockets." },
];
const G1_SHIRT = [
  { key: "shirt_collar", label: "Collar and collar band: shape, equal points, lies flat", hint: "Stand height correct; no twisting or bubbles." },
  { key: "shirt_placket", label: "Front placket straight; buttons firm, holes clean, spacing equal", hint: "Button and buttonhole line straight; correct number of buttons." },
  { key: "shirt_sleeve", label: "Sleeves: equal length; sleeve hem / cuff and sleeve placket neat", hint: "Compare left and right; cuff width equal." },
  { key: "shirt_pocket", label: "Pocket(s): placement, size and symmetry", hint: "Pocket mouth reinforced; at the correct height." },
  { key: "shirt_yoke", label: "Yoke, shoulder seam and armhole are flat and symmetrical", hint: "No puckering at the armhole or yoke." },
  { key: "shirt_hem", label: "Bottom hem even; shirt-tail curve symmetrical", hint: "Same on both sides." },
  { key: "shirt_pattern", label: "Stripes / checks / print are matched across placket, pocket and sleeves (if any)", hint: "Mark N/A for plain fabric." },
];
const G1_COAT = [
  { key: "coat_collar", label: "Collar / lapel: roll, shape and symmetry", hint: "Notch and gorge line neat; collar lies flat on the neck." },
  { key: "coat_shoulder", label: "Shoulder, shoulder pad and armhole: fit and symmetry", hint: "No dimples; both shoulders the same." },
  { key: "coat_lining", label: "Lining is sewn properly — not tight, no twisting", hint: "Inner pocket and label in place." },
  { key: "coat_closure", label: "Front buttons / zip, buttonholes and button position", hint: "Overlap correct; buttons firm." },
  { key: "coat_pocket", label: "Pockets and flaps: position, symmetry and straight edges", hint: "Both sides at the same height." },
  { key: "coat_sleeve", label: "Sleeve length equal; cuff, vent and cuff buttons neat", hint: "Back vent hangs flat." },
  { key: "coat_press", label: "Pressing: lapels and edges flat; no shine, bubbles or fusing marks", hint: "Check lapel edge and collar." },
];
const G1_DRESS = [
  { key: "dress_neck", label: "Neckline / collar: shape and finishing, lies flat", hint: "Facing or binding is even; no stretching." },
  { key: "dress_sleeve", label: "Sleeves and armholes: shape, length, symmetry and finishing", hint: "Compare left and right." },
  { key: "dress_fit", label: "Bodice, yoke / waist seam, darts or gathers are even and as per the sample", hint: "Gathers evenly spread; waist seam level." },
  { key: "dress_closure", label: "Zip / placket / buttons / hooks work smoothly and are firmly attached", hint: "Opening lies flat when closed." },
  { key: "dress_hem", label: "Hem and overall length are even all round and as per the size chart", hint: "Measure at several points." },
  { key: "dress_trim", label: "Print, embroidery, lace, piping or border: position, colour and quality as per the image", hint: "Mark N/A if none." },
  { key: "dress_lining", label: "Lining / inner layer (if any) is attached properly", hint: "Mark N/A if there is none." },
  { key: "dress_set", label: "Matching pieces (bottom / dupatta / top) are the correct colour, size and count", hint: "Mark N/A for a single piece." },
];
const G1_OTHER = [
  { key: "other_style", label: "Style, design and details match the approved image / sample", hint: "Compare with the approved image." },
  { key: "other_closure", label: "Closures and trims (buttons, zips, elastic, hooks) work and are firmly attached", hint: "Mark N/A if there are none." },
  { key: "other_hem", label: "Hems, edges and overall length are even and as per the size chart", hint: "Measure at several points." },
  { key: "other_symmetry", label: "Left–right symmetry; no puckering or twisting", hint: "Sleeves, legs, pockets and panels." },
];
const G1_BY_TYPE = { tshirt: G1_TSHIRT, pant: G1_PANT, short: G1_SHORT, skirt: G1_SKIRT, shirt: G1_SHIRT, coat: G1_COAT, dress: G1_DRESS, other: G1_OTHER };
export const g1Checks = (type) => [...(G1_BY_TYPE[type] || G1_OTHER), ...G1_COMMON];

// size chart rows (defaults come from the pattern formulas — the quality person types the company's chart over them)
export function defaultChart(kind, size) {
  const n = sizeNum(size, kind);
  const r = (x) => Math.round(x * 2) / 2;
  if (kind === "tshirt" && n) { const d = teeDims(n); return [["Chest (full)", r(d.chest)], ["Body length", r(d.length)], ["Sleeve length", r(d.sleeve)], ["Shoulder", r(0.26 * d.chest + 6)]]; }
  if (kind === "pant" && n) { const d = pantDims(n); return [["Waist (relaxed)", r(d.waist)], ["Hip", r(d.hip)], ["Outseam length", r(d.outseam)], ["Inseam", r(d.inseam)]]; }
  const BLANK = {
    short: ["Waist (relaxed)", "Hip", "Outseam length", "Inseam"],
    skirt: ["Waist (relaxed)", "Hip", "Skirt length", "Hem sweep"],
    shirt: ["Chest (full)", "Body length", "Sleeve length", "Shoulder"],
    coat: ["Chest (full)", "Body length", "Sleeve length", "Shoulder"],
    dress: ["Chest / bust", "Waist", "Dress length", "Shoulder", "Sleeve length"],
  };
  if (BLANK[kind]) return BLANK[kind].map((x) => [x, ""]); // no formula for these: the quality person types the company's size chart
  return [["Length", ""], ["Width", ""]];
}
export const DEFAULT_TOL = 1.0; // ± cm

// ---------------------------------------------------------------- Quality Gate 2: final checklist (industry-standard garment inspection)
export const G2_SECTIONS = [
  { id: "A", title: "A. Order, sample & documentation", checks: [
    ["sample", "Garment matches the approved sample / image / tech pack"],
    ["qty_ratio", "Quantity and size ratio match the order"],
    ["trims_vs_spec", "Trims (buttons, zips, elastic, collar-cuff, tipping, piping) match the order spec"],
    ["first_piece", "Gate 1 first-piece comments were all complied with"],
  ] },
  { id: "B", title: "B. Fabric & colour", checks: [
    ["shade", "Shade within approved band; no shade variation between pieces / panels"],
    ["gsm", "Fabric GSM and type as per order (GSM cutter check)"],
    ["fabric_defects", "Fabric defects: holes, slubs, barre, streaks, oil marks, snags"],
    ["pilling", "Pilling / handfeel acceptable"],
    ["shrink", "Dimensional stability (wash test) within tolerance"],
    ["fastness", "Colour fastness: rubbing / wash / perspiration (stripes, tipping, piping do not bleed)"],
  ] },
  { id: "C", title: "C. Construction & stitching", checks: [
    ["spi", "Stitches per inch within spec; correct stitch type"],
    ["seam_strength", "Seam strength / no seam slippage; stress points bartacked"],
    ["skipped", "No skipped, broken, run-off or loose stitches; no open seams"],
    ["puckering", "No seam puckering or twisting (side-seam torque on knits)"],
    ["thread_trim", "All loose threads trimmed; no stray threads inside"],
    ["symmetry", "Symmetry: sleeves, legs, collar points, pockets, stripes left–right"],
    ["hems", "Hems and bottoms even and secure"],
    ["collar_neck", "Collar / neckline lies flat, stable and stretches back (neck stretch test)"],
    ["buttons_zip", "Buttons firm, holes clean; zip / elastic functions properly"],
  ] },
  { id: "D", title: "D. Appearance & finishing", checks: [
    ["colour_match", "Collar, cuffs, tipping, stripes and piping colours match the approved image"],
    ["print_emb", "Print / embroidery position, size, colour and quality"],
    ["pressing", "Pressing and ironing proper; no shine, scorch or crease marks"],
    ["clean", "Free from stains, oil marks, dirt, marker lines and odour"],
  ] },
  { id: "E", title: "E. Measurements (record on the table)", checks: [
    ["pom", "Key measurements of the sample pieces are within tolerance"],
    ["pom_pairs", "Left–right and front–back measurement differences within tolerance"],
  ] },
  { id: "F", title: "F. Labels & compliance", checks: [
    ["brand_label", "Brand and size labels correct and well attached"],
    ["care_label", "Care label: wash symbols, fibre content, origin, size"],
    ["tags", "Hang tags / price tags / barcodes correct and scannable"],
  ] },
  { id: "G", title: "G. Safety (children's wear)", checks: [
    ["needle", "Needle / metal detection done; no broken needle or sharp object"],
    ["button_pull", "Button / snap pull test passed; no loose small parts"],
    ["drawcord", "No drawcords or loops at the neck / hood area for children's garments"],
  ] },
  { id: "H", title: "H. Packing & dispatch readiness", checks: [
    ["fold", "Folding and poly-bagging as per instruction; warning text on poly bag if required"],
    ["assort", "Assortment per carton / size correct; pieces per pack counted"],
    ["carton", "Carton quality, marks (order no., size, quantity, net / gross weight) correct"],
    ["packing_list", "Packing list matches the physical count"],
  ] },
];
export const G2_CHECKS = G2_SECTIONS.flatMap((s) => s.checks.map(([key, label]) => ({ key, label, section: s.title })));
export const SEVERITY = ["Minor", "Major", "Critical"];

// ISO 2859-1 / ANSI Z1.4 General Inspection Level II, single sampling, normal inspection (reference values; the inspector decides)
const LOT_TABLE = [[8, 2, "A"], [15, 3, "B"], [25, 5, "C"], [50, 8, "D"], [90, 13, "E"], [150, 20, "F"], [280, 32, "G"], [500, 50, "H"], [1200, 80, "J"], [3200, 125, "K"], [10000, 200, "L"], [35000, 315, "M"]];
const AC = {
  // sample size: [Ac for AQL 2.5 (major), Ac for AQL 4.0 (minor)]
  2: [0, 0], 3: [0, 0], 5: [0, 0], 8: [0, 1], 13: [1, 1], 20: [1, 2], 32: [2, 3], 50: [3, 5], 80: [5, 7], 125: [7, 10], 200: [10, 14], 315: [14, 21],
};
export function aqlPlan(lot) {
  const l = Number(lot) || 0;
  if (l <= 0) return null;
  const row = LOT_TABLE.find(([max]) => l <= max) || LOT_TABLE[LOT_TABLE.length - 1];
  const sample = Math.min(row[1], l);
  const ac = AC[row[1]] || [0, 0];
  return { lot: l, code: row[2], sample, acMajor: ac[0], acMinor: ac[1], acCritical: 0 };
}
