import { checklistKind } from "./orderSpec";

// Price estimate for a dress: fabric + stitching + printing + elastic + drawcord + collar & cuff + accessories + power bill + transport (+ design / sublimation extra)
// => cost; cost + profit % = minimum price; minimum price + bargain % = the price to quote first (the cushion can be given away).
export const GARMENTS = [["tshirt", "T-shirt"], ["pant", "Pant"], ["short", "Short"], ["skirt", "Skirt"]];
// built-in garments + the dress types added by hand in CRM & Sales → Material (estimate_settings.dress_types)
export const customDressTypes = (settings) => (Array.isArray(settings?.dress_types) ? settings.dress_types : []).filter((d) => d && d.key && d.label);
export const garmentsOf = (settings) => [...GARMENTS, ...customDressTypes(settings).map((d) => [d.key, d.label])];
// the built-in garment a dress type is drawn / sized like
export const baseGarment = (settings, g) => (GARMENTS.some((x) => x[0] === g) ? g : (customDressTypes(settings).find((d) => d.key === g)?.like || "tshirt"));
export const dressKey = (label) => "d-" + String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
// per-piece cost items that can differ by garment (the cost sheets): label shown in the estimate and in Estimate Rates
export const COST_ITEMS = [["stitching", "Stitching"], ["printing", "Printing"], ["elastic", "Elastic"], ["drawcord", "Drawcord"], ["collar_cuff", "Collar & cuff"], ["accessories", "Accessories"], ["electricity", "Power bill"], ["transport", "Transport"]];
export const FINISHES = [["plain", "Plain"], ["design", "Design"], ["sublimation", "Sublimation print"]];
const n = (v) => Number(v) || 0;
const KIND_TO_GARMENT = { tshirt: "tshirt", pant: "pant", short: "short", skirt: "skirt" };

// rows from estimate_history(): [{ fabric_id, item, kg, meters, pieces }] -> { [fabric_id]: { [garment]: { kg, m, pieces } } , all: { [garment]: … } }
export function buildHistory(rows) {
  const by = {}; const all = {};
  const add = (o, g, r) => { const x = (o[g] = o[g] || { kg: 0, m: 0, pieces: 0 }); x.kg += n(r.kg); x.m += n(r.meters); x.pieces += n(r.pieces); };
  (rows || []).forEach((r) => {
    const g = KIND_TO_GARMENT[checklistKind(r.item)]; if (!g || !(n(r.pieces) > 0)) return;
    add((by[r.fabric_id] = by[r.fabric_id] || {}), g, r); add(all, g, r);
  });
  return { by, all };
}
// fabric per piece measured from past cutting for this fabric and garment (null when it was never cut)
export function histPerPiece(hist, fabric, garment, unit) {
  const h = hist?.by?.[fabric?.fabric_id]?.[garment];
  if (!h || !(h.pieces > 0)) return null;
  const used = unit === "m" ? h.m : h.kg;
  return used > 0 ? { perPiece: used / h.pieces, pieces: Math.round(h.pieces) } : null;
}

// line: { garment, finish, fabricQty (fabric per piece), perUnit (pieces made from 1 kg / 1 m) }
// fabric per piece comes from, in this order: pieces per kg typed on the line, fabric per piece typed on the line,
// what past cutting of this fabric really used, then the default in the cost settings.
export function estimateLine(settings, fabric, line, hist) {
  const s = settings || {};
  const g = line.garment || "tshirt";
  const unit = fabric?.unit === "m" ? "m" : "kg";
  const past = histPerPiece(hist, fabric, g, unit);
  let perPiece, source;
  if (n(line.perUnit) > 0) { perPiece = 1 / n(line.perUnit); source = "pieces per " + unit; }
  else if (n(line.fabricQty) > 0) { perPiece = n(line.fabricQty); source = "typed"; }
  else if (past) { perPiece = past.perPiece; source = "past cutting"; }
  else { const cd = customDressTypes(s).find((d) => d.key === g); perPiece = n(cd && n(cd[unit]) > 0 ? cd[unit] : s[`${unit}_${baseGarment(s, g)}`]); source = "default"; }
  const rate = n(fabric?.rate);
  // fixed fabric cost per piece from the cost sheet (swatch-book fabrics) wins over rate x fabric per piece
  const fixed = n(fabric?.piece_cost?.[g]);
  if (fixed > 0 && !(n(line.perUnit) > 0) && !(n(line.fabricQty) > 0)) source = "fixed cost per piece";
  const gc = (k) => n(s.garment_costs?.[g]?.[k]);
  const parts = {
    fabric: source === "fixed cost per piece" ? fixed : perPiece * rate,
    stitching: gc("stitching"), printing: gc("printing"), elastic: gc("elastic"), drawcord: gc("drawcord"),
    collar_cuff: gc("collar_cuff"), accessories: gc("accessories"), electricity: gc("electricity"), transport: gc("transport"),
    finish: line.finish === "design" ? n(s.design_extra) : line.finish === "sublimation" ? n(s.sublimation_extra) : 0,
  };
  const cost = Object.values(parts).reduce((t, x) => t + x, 0);
  const minimum = Math.ceil(cost * (1 + n(s.profit_pct) / 100));
  const quote = Math.ceil(cost * (1 + n(s.profit_pct) / 100) * (1 + n(s.bargain_pct) / 100));
  return { parts, perPiece, unit, rate, cost, minimum, quote, missingRate: source !== "fixed cost per piece" && !(rate > 0), source, past };
}
