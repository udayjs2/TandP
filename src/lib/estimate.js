// Price estimate for a dress: fabric + transport + electricity + elastic / collar & cuffs + stitching + design / sublimation
// => cost; cost + profit % = minimum price; minimum price + bargain % = the price to quote first (the cushion can be given away).
export const GARMENTS = [["tshirt", "T-shirt"], ["pant", "Pant"], ["skirt", "Skirt"]];
export const FINISHES = [["plain", "Plain"], ["design", "Design"], ["sublimation", "Sublimation print"]];
const n = (v) => Number(v) || 0;

export function estimateLine(settings, fabric, line) {
  const s = settings || {};
  const g = line.garment || "tshirt";
  const unit = fabric?.unit === "m" ? "m" : "kg";
  const perPiece = n(line.fabricQty) > 0 ? n(line.fabricQty) : n(s[`${unit === "m" ? "m" : "kg"}_${g}`]);
  const rate = n(fabric?.rate);
  const parts = {
    fabric: perPiece * rate,
    transport: n(s.transport),
    electricity: n(s.electricity),
    elastic: g === "tshirt" ? 0 : n(s.elastic),
    collar_cuff: g === "tshirt" ? n(s.collar_cuff) : 0,
    stitching: n(s[`labour_${g}`]),
    finish: line.finish === "design" ? n(s.design_extra) : line.finish === "sublimation" ? n(s.sublimation_extra) : 0,
  };
  const cost = Object.values(parts).reduce((t, x) => t + x, 0);
  const minimum = Math.ceil(cost * (1 + n(s.profit_pct) / 100));
  const quote = Math.ceil(cost * (1 + n(s.profit_pct) / 100) * (1 + n(s.bargain_pct) / 100));
  return { parts, perPiece, unit, rate, cost, minimum, quote, missingRate: !(rate > 0) };
}
