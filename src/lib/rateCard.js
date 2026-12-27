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

// which garment a text is about (rate card product names, order item names, measurement item names)
export function garmentKey(text) {
  const t = String(text || "").toLowerCase();
  if (/t[\s-]*shirt|tee\b|polo/.test(t)) return "tshirt";
  if (/skirt|pinafore|frock/.test(t)) return "skirt";
  if (/short/.test(t.replace(/shirt/g, ""))) return "short";
  if (/pant|trouser|track/.test(t)) return "pant";
  if (/shirt/.test(t)) return "shirt";
  return "";
}
export const GARMENT_OPTS = [["", "Auto / other"], ["tshirt", "T-shirt"], ["shirt", "Shirt"], ["pant", "Pant"], ["short", "Short"], ["skirt", "Skirt"]];

// "22,23,24,25"  "22-26"  "22.24.26"  "22 to 26"  "S, M, L"  ->  ["22","23",...]; ranges of whole numbers are filled in (22-26 = 22,23,24,25,26)
export function parseSizes(text) {
  let s = String(text ?? "").toUpperCase().replace(/\bTO\b/g, "-").replace(/[–—]/g, "-").replace(/\s*-\s*/g, "-");
  s = s.split(/[,;/\s]+/).map((tok) => (/^\d+(\.\d+){2,}$/.test(tok) ? tok.split(".").join(",") : tok)).join(",");
  const out = [];
  s.split(",").map((x) => x.trim()).filter(Boolean).forEach((tok) => {
    const r = tok.match(/^(\d+)-(\d+)$/);
    if (r && Number(r[2]) >= Number(r[1]) && Number(r[2]) - Number(r[1]) <= 80) { for (let n = Number(r[1]); n <= Number(r[2]); n++) out.push(String(n)); return; }
    if (/^\d+(\.\d+)?-\d+(\.\d+)?(-\d+(\.\d+)?)+$/.test(tok)) { tok.split("-").forEach((n) => out.push(n)); return; }   // 22-24-26 = a list
    out.push(tok);
  });
  return [...new Set(out)].sort((a, b) => (isNaN(a) || isNaN(b) ? String(a).localeCompare(String(b)) : Number(a) - Number(b)));
}
export const normSizes = (text) => parseSizes(text).join(",");
// "22,23,24,25,26,30" -> "22–26, 30"
export function sizesLabel(text) {
  const a = parseSizes(text); if (!a.length) return "";
  if (a.some((x) => isNaN(x))) return a.join(", ");
  const n = a.map(Number); const out = []; let k = 0;
  while (k < n.length) { let e = k; while (e + 1 < n.length && n[e + 1] === n[e] + 1) e++; out.push(e - k >= 2 ? `${n[k]}–${n[e]}` : n.slice(k, e + 1).join(", ")); k = e + 1; }
  return out.join(", ");
}
export const sizeNorm = (v) => { const m = String(v ?? "").match(/\d+(\.\d+)?/); return m ? String(Number(m[0])) : String(v ?? "").trim().toUpperCase(); };
// "Classes 1–5, sizes 22–26" — tells apart the lines of one product
export const itemExtra = (i) => [classRangeLabel(i.class_from, i.class_to), parseSizes(i.sizes).length ? `sizes ${sizesLabel(i.sizes)}` : ""].filter(Boolean).join(", ");
export const itemGarment = (i) => i.garment || garmentKey(`${i.category} ${i.description}`);
export const sizesOverlap = (a, b) => { const x = parseSizes(a), y = parseSizes(b); return !x.length || !y.length || x.some((v) => y.includes(v)); };

const words = (t) => new Set(String(t || "").toLowerCase().match(/[a-z]{3,}/g) || []);

// Agreement lines. ctx = { orderItems: [{description, quantity}], records: [{student_id, item, size}] }
//  1) products with classes and/or sizes: students in those classes (with a measured size in the range) x price
//  2) when nothing above applies: products without classes (e.g. from a saved Price Estimate) matched to the order's items by garment
export function buildLines(items, students, ctx = {}) {
  const { orderItems = [], records = [] } = ctx;
  const { byNo, unknown } = classCounts(students);
  const recBy = new Map();
  records.forEach((r) => { const g = garmentKey(r.item); if (!recBy.has(r.student_id)) recBy.set(r.student_id, []); recBy.get(r.student_id).push({ g, size: sizeNorm(r.size) }); });
  const lines = []; const covered = new Set(); const notes = [];
  items.filter((i) => (i.class_from !== null && i.class_from !== undefined && i.class_from !== "") || parseSizes(i.sizes).length).forEach((i) => {
    const sz = parseSizes(i.sizes).map(sizeNorm); const g = itemGarment(i); const hasCls = i.class_from !== null && i.class_from !== undefined && i.class_from !== "";
    if (sz.length && !g) notes.push(`${itemLabel(i)}: sizes need a garment (T-shirt / Pant / Short / Skirt) to be counted`);
    let qty = 0;
    (students || []).forEach((st) => {
      const n = classNo(st.class_name);
      if (hasCls && !inRange(n, i.class_from, i.class_to)) return;
      if (sz.length) { if (!g) return; if (!(recBy.get(st.id) || []).some((r) => r.g === g && sz.includes(r.size))) return; }
      qty++; if (n !== null) covered.add(n);
    });
    const rl = hasCls ? classRangeLabel(i.class_from, i.class_to) : ""; const flat = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    const parts = [rl && !flat(itemLabel(i)).includes(flat(rl)) ? rl : "", sz.length ? `sizes ${sizesLabel(i.sizes)}` : ""].filter(Boolean);
    if (qty > 0) lines.push({ label: itemLabel(i) + (parts.length ? ` (${parts.join(", ")})` : ""), qty, rate: rateForQty(i, qty), class_from: hasCls ? Number(i.class_from) : null, class_to: hasCls ? Number(i.class_to ?? i.class_from) : null, source: i.source || "" });
  });
  let unmatchedOrder = [];
  if (!lines.length) {
    const used = new Set();
    const loose = items.filter((i) => (i.class_from === null || i.class_from === undefined || i.class_from === "") && !parseSizes(i.sizes).length);
    (orderItems || []).forEach((oi) => {
      const q = Number(oi.quantity) || 0; const g = garmentKey(oi.description); if (!q) return;
      const cand = loose.filter((i) => itemGarment(i) === g && g);
      if (!cand.length) { unmatchedOrder.push(oi.description); return; }
      const ow = words(oi.description);
      const score = (i) => [...words(`${i.category} ${i.description}`)].filter((w) => ow.has(w)).length;
      const best = cand.reduce((a, b) => (score(b) > score(a) ? b : a), cand[0]);
      if (used.has(best.id)) return; used.add(best.id);
      lines.push({ label: itemLabel(best), qty: q, rate: rateForQty(best, q), source: best.source || "", from_order: true });
    });
  }
  const unpriced = [...byNo.entries()].filter(([n]) => !covered.has(n)).map(([n, c]) => ({ cls: n === 0 ? "Pre-primary" : `Class ${n}`, count: c }));
  Object.entries(unknown).forEach(([k, c]) => unpriced.push({ cls: k, count: c }));
  return { lines, unpriced: lines.some((l) => l.from_order) ? [] : unpriced, notes, unmatchedOrder, total: [...byNo.values()].reduce((s, x) => s + x, 0) + Object.values(unknown).reduce((s, x) => s + x, 0) };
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
