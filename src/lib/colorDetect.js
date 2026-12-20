// Colour helpers for the Price Estimate "look" picture: hex/RGB conversion and naming a colour from a photo.
import { COLOR_HEX } from "./orderSpec";

// a few more everyday garment colour names, used only to NAME a sampled colour (the Order Spec list stays as it is)
const EXTRA = {
  "off white": "#efe9dc", "light grey": "#c9c9c9", charcoal: "#3e4044", "dark grey": "#5d5f63", peach: "#f6b99a", coral: "#f26b5b", rust: "#a9461f",
  wine: "#6d1a36", "dark red": "#8b1a1a", "light pink": "#f9d3df", "dark blue": "#1a3a8a", magenta: "#c2185b", "rani pink": "#d81b78", "baby pink": "#f6c6d4", lavender: "#b9a6dc", violet: "#7a3fb0", "lemon yellow": "#f6e34a",
  gold: "#d1a43a", lime: "#a6cf3a", mint: "#a8e0c4", turquoise: "#2fbfbf", aqua: "#59d0dc", "peacock blue": "#0f6f8a", "dark navy": "#141c43",
  "dark green": "#1f4d2e", "parrot green": "#5bb83a", "dark brown": "#4a2f1c", tan: "#c19a6b", silver: "#c0c3c7", "sea green": "#2e8b6b", "mehendi green": "#7d8f2a",
};
export const NAME_PALETTE = { ...EXTRA, ...COLOR_HEX };

export const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(Number(n) || 0)));
export const rgbToHex = (r, g, b) => "#" + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, "0")).join("");
export function hexToRgb(hex) {
  let h = String(hex || "").trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export const normHex = (v) => { const rgb = hexToRgb(v); return rgb ? rgbToHex(...rgb) : ""; };

export function rgbToLab([r, g, b]) {
  const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const [R, G, B] = [f(r), f(g), f(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, y = R * 0.2126 + G * 0.7152 + B * 0.0722, z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return [116 * t(y) - 16, 500 * (t(x) - t(y)), 200 * (t(y) - t(z))];
}
export const colorDistance = (a, b) => { const A = rgbToLab(a), B = rgbToLab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };

const title = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
// closest named colour; `extra` lets the caller add this fabric's own colours (name → hex) so they win when they are close
export function nameForColor(hexOrRgb, extra = {}) {
  const rgb = Array.isArray(hexOrRgb) ? hexOrRgb : hexToRgb(hexOrRgb);
  if (!rgb) return { name: "", hex: "", distance: 999 };
  let best = null;
  for (const [name, hex] of Object.entries({ ...NAME_PALETTE, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k.toLowerCase(), v])) })) {
    const c = hexToRgb(hex); if (!c) continue;
    const d = colorDistance(rgb, c);
    if (!best || d < best.distance) best = { name: title(name), hex: normHex(hex), distance: d };
  }
  return best;
}

// median of a square of pixels around (x, y) in an ImageData-like { data, width, height } — the median ignores specks, shadows and stitching
export function sampleRgb(img, x, y, radius = 6) {
  const { data, width, height } = img, rs = [], gs = [], bs = [];
  for (let j = Math.max(0, Math.round(y) - radius); j <= Math.min(height - 1, Math.round(y) + radius); j++)
    for (let i = Math.max(0, Math.round(x) - radius); i <= Math.min(width - 1, Math.round(x) + radius); i++) {
      const k = (j * width + i) * 4; if (data[k + 3] < 200) continue;
      rs.push(data[k]); gs.push(data[k + 1]); bs.push(data[k + 2]);
    }
  if (!rs.length) return null;
  const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  return [med(rs), med(gs), med(bs)];
}

// everything the estimate needs to know about a picked colour
export function describeColor(rgb, extra) {
  const hex = rgbToHex(...rgb), near = nameForColor(rgb, extra);
  return { rgb, hex, name: near.name, nameHex: near.hex, exact: near.distance < 6 };
}
