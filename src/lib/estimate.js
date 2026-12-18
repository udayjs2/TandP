import { checklistKind } from "./orderSpec";

// Price estimate for a dress: fabric + transport + electricity + accessories + elastic / collar & cuffs + stitching + design / sublimation
// => cost; cost + profit % = minimum price; minimum price + bargain % = the price to quote first (the cushion can be given away).
export const GARMENTS = [["tshirt", "T-shirt"], ["pant", "Pant"], ["skirt", "Skirt"]];
export const FINISHES = [["plain", "Plain"], ["design", "Design"], ["sublimation", "Sublimation print"]];
const n = (v) => Number(v) || 0;
const KIND_TO_GARMENT = { tshirt: "tshirt", pant: "pant", short: "pant", skirt: "skirt" };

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
  else { perPiece = n(s[`${unit}_${g}`]); source = "default"; }
  const rate = n(fabric?.rate);
  const parts = {
    fabric: perPiece * rate,
    transport: n(s.transport),
    electricity: n(s.electricity),
    accessories: n(s.accessories),
    elastic: g === "tshirt" ? 0 : n(s.elastic),
    collar_cuff: g === "tshirt" ? n(s.collar_cuff) : 0,
    stitching: n(s[`labour_${g}`]),
    finish: line.finish === "design" ? n(s.design_extra) : line.finish === "sublimation" ? n(s.sublimation_extra) : 0,
  };
  const cost = Object.values(parts).reduce((t, x) => t + x, 0);
  const minimum = Math.ceil(cost * (1 + n(s.profit_pct) / 100));
  const quote = Math.ceil(cost * (1 + n(s.profit_pct) / 100) * (1 + n(s.bargain_pct) / 100));
  return { parts, perPiece, unit, rate, cost, minimum, quote, missingRate: !(rate > 0), source, past };
}
