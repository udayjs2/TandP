// Rate card helpers: class matching, bulk-discount rates, and building agreement lines from measurement counts.

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };

// "LKG", "UKG", "Nursery", "Pre-primary" -> 0;  "1", "1st", "Class 5", "V", "10th A" -> number;  anything else -> null
export function classNo(name) {
  const s = String(name ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/(lkg|ukg|nursery|pre[\s-]*primary|pre[\s-]*kg|play|kg)/.test(s)) return 0;
  const d = s.match(/(\d{1,2})/);
  if (d) { const n = parseInt(d[1], 10); return n >= 1 && n <= 12 ? n : null; }
  const r = s.replace(/class|std|standard|grade/g, "").trim().split(/[\s-]+/)[0];
  return ROMAN[r] ?? null;
}

export const classRangeLabel = (from, to) => {
  const f = from === null || from === undefined || from === "" ? null : Number(from);
  const t = to === null || to === undefined || to === "" ? null : Number(to);
  if (f === null && t === null) return "";
  const nm = (n) => (n === 0 ? "Pre-primary" : `${n}`);
  if (f === t || t === null) return f === 0 ? "Pre-primary" : `Class ${f}`;
  return f === 0 ? `Pre-primary – ${t}` : `Classes ${nm(f)}–${nm(t)}`;
};

export const inRange = (n, from, to) => n !== null && from !== null && from !== undefined && from !== "" && n >= Number(from) && n <= Number(to ?? from);

export const cleanBulk = (tiers) => (tiers || []).map((t) => ({ min_qty: Number(t.min_qty), rate: Number(t.rate), ...(t.discount_pct !== undefined && t.discount_pct !== null && t.discount_pct !== "" ? { discount_pct: Number(t.discount_pct) } : {}) })).filter((t) => t.min_qty > 0 && t.rate > 0).sort((a, b) => a.min_qty - b.min_qty);

// price <-> discount: the final price is the list price less the discount %, either one can be typed and the other follows
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const finalFrom = (list, disc) => (Number(list) > 0 && disc !== "" && disc !== null && disc !== undefined && Number.isFinite(Number(disc)) ? round2(Number(list) * (1 - Number(disc) / 100)) : Number(list) > 0 ? round2(list) : "");
export const discFrom = (list, fin) => (Number(list) > 0 && fin !== "" && fin !== null && fin !== undefined && Number.isFinite(Number(fin)) ? round2((1 - Number(fin) / Number(list)) * 100) : "");

// the rate for a quantity: the best bulk tier reached, else the standard rate
export function rateForQty(item, qty) {
  let r = Number(item.rate) || 0;
  cleanBulk(item.bulk_tiers).forEach((t) => { if (Number(qty) >= t.min_qty) r = t.rate; });
  return r;
}

export const itemLabel = (it) => [it.category, it.description].filter(Boolean).join(" — ");
const keyOf = (it) => `${String(it.category).trim().toLowerCase()}|${String(it.description).trim().toLowerCase()}`;

export const cardIsCurrent = (c, today) => c.is_active !== false && (!c.valid_from || c.valid_from <= today) && (!c.valid_to || c.valid_to >= today);

// a customer's card first, then the standard card for everything the customer card does not price
export function pickCards(cards, customerName, today) {
  const name = String(customerName || "").trim().toLowerCase();
  const live = cards.filter((c) => cardIsCurrent(c, today));
  const customer = live.filter((c) => c.kind === "customer" && name && String(c.customer_name || "").trim().toLowerCase() && (name.includes(String(c.customer_name).trim().toLowerCase()) || String(c.customer_name).trim().toLowerCase().includes(name)));
  const standard = live.filter((c) => c.kind === "standard");
  return { customer, standard };
}

// items of the chosen cards merged (customer price overrides the standard price for the same product)
export function mergedItems(cardIds, cards, items) {
  const out = new Map();
  [...cardIds].reverse().forEach((id) => {            // later in the list = lower priority, so write it first
    const card = cards.find((c) => c.id === id);
    items.filter((i) => i.rate_card_id === id).forEach((i) => out.set(keyOf(i), { ...i, source: card?.name || "" }));
  });
  return [...out.values()].sort((a, b) => (a.sort_no - b.sort_no) || itemLabel(a).localeCompare(itemLabel(b)));
}

// students per class number from measurement rows
export function classCounts(students) {
  const byNo = new Map(); const unknown = {};
  (students || []).forEach((s) => {
    const n = classNo(s.class_name);
    if (n === null) { const k = String(s.class_name || "(no class)"); unknown[k] = (unknown[k] || 0) + 1; }
    else byNo.set(n, (byNo.get(n) || 0) + 1);
  });
  return { byNo, unknown };
}

// agreement lines: each class-based rate card item x the students in its classes. Classes with no price are reported.
export function buildLines(items, students) {
  const { byNo, unknown } = classCounts(students);
  const lines = []; const covered = new Set();
  items.filter((i) => i.class_from !== null && i.class_from !== undefined && i.class_from !== "").forEach((i) => {
    let qty = 0;
    byNo.forEach((c, n) => { if (inRange(n, i.class_from, i.class_to)) { qty += c; covered.add(n); } });
    const rl = classRangeLabel(i.class_from, i.class_to); const flat = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (qty > 0) lines.push({ label: itemLabel(i) + (rl && !flat(itemLabel(i)).includes(flat(rl)) ? ` (${rl})` : ""), qty, rate: rateForQty(i, qty), class_from: Number(i.class_from), class_to: Number(i.class_to ?? i.class_from), source: i.source || "" });
  });
  const unpriced = [...byNo.entries()].filter(([n]) => !covered.has(n)).map(([n, c]) => ({ cls: n === 0 ? "Pre-primary" : `Class ${n}`, count: c }));
  Object.entries(unknown).forEach(([k, c]) => unpriced.push({ cls: k, count: c }));
  return { lines, unpriced, total: [...byNo.values()].reduce((s, x) => s + x, 0) + Object.values(unknown).reduce((s, x) => s + x, 0) };
}

export const linesTotal = (lines) => (lines || []).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);
export const costTotal = (c) => ["fabric", "stitching", "printing", "labour", "overhead"].reduce((s, k) => s + (Number(c?.[k]) || 0), 0);

export const SAMPLE_ITEMS = [
  { category: "Pre-Primary Uniform", description: "T-shirt + Pant", unit: "set", rate: 350, class_from: 0, class_to: 0 },
  { category: "Classes 1–5", description: "T-shirt + Pant", unit: "set", rate: 370, class_from: 1, class_to: 5 },
  { category: "Classes 6–10", description: "T-shirt + Pant", unit: "set", rate: 410, class_from: 6, class_to: 10 },
  { category: "Sports T-shirt", description: "Plain", unit: "piece", rate: 180 },
  { category: "Sports T-shirt", description: "Sublimation Printed", unit: "piece", rate: 250 },
  { category: "Track Pant", description: "Plain", unit: "piece", rate: 220 },
];

// "1st to 5th", "6th to 10th", "LKG, UKG, Pre-primary", "Class 4" -> { from, to } (0 = pre-primary); null when no class is named
export function parseClassRange(label) {
  const s = String(label || "").toLowerCase();
  const nums = [...s.matchAll(/\d{1,2}/g)].map((m) => parseInt(m[0], 10)).filter((n) => n >= 1 && n <= 12);
  const pre = /lkg|ukg|nursery|pre[\s-]*primary|pre[\s-]*kg/.test(s);
  if (pre) return { from: 0, to: nums.length ? Math.max(...nums) : 0 };
  if (nums.length) return { from: Math.min(...nums), to: Math.max(...nums) };
  return null;
}

// rate card products from the lines of a saved Price Estimate. A line with set prices gives one product per set (with its classes);
// a line with one price gives one per-piece product.
export function itemsFromEstimate(lines, garmentName, finishName) {
  const out = [];
  (lines || []).forEach((l) => {
    const cat = `${garmentName(l.garment)} — ${finishName(l.finish)}`;
    const tiers = (l.tiers || []).filter((t) => String(t.label || "").trim() && Number(t.price) > 0);
    if (tiers.length) tiers.forEach((t) => { const r = parseClassRange(t.label); out.push({ category: cat, description: String(t.label).trim(), unit: "set", rate: Number(t.price), class_from: r ? r.from : null, class_to: r ? r.to : null }); });
    else if (Number(l.price) > 0) out.push({ category: cat, description: [l.fabric, l.color].filter(Boolean).join(" — "), unit: "piece", rate: Number(l.price), class_from: null, class_to: null });
  });
  return out;
}
