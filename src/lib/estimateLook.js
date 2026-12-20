// Price Estimate → the garment picture shown to the customer. Builds the same "spec" objects the Order Spec pictures (GarmentArt) draw from.
import { hexFor } from "./orderSpec";
import { normHex } from "./colorDetect";

export const LOOK_BLANK = { color: "", color_hex: "", contrast: "", contrast_hex: "", tip: false, tip_color: "", tip_hex: "", tip_double: false, stripes: false, stripe_color: "", stripe_hex: "", stripe_count: 1, stripe_place: "", patch: false, patch_color: "", patch_hex: "" };
export const LOOK_KEYS = Object.keys(LOOK_BLANK);
export const lookOf = (l = {}) => Object.fromEntries(LOOK_KEYS.map((k) => [k, l[k] ?? LOOK_BLANK[k]]));

export const bottomOf = (g) => g === "pant" || g === "short" || g === "skirt";
export const STRIPE_PLACE_OPTS = { tshirt: [["chest", "Chest"], ["sleeves", "Sleeves"], ["both", "Chest + sleeves"]], pant: [["side", "Side stripe"]], short: [["side", "Side stripe"], ["hem", "Hem band"]], skirt: [["side", "Side stripe"], ["hem", "Hem band"]] };

const hex = (h, name, fb) => normHex(h) || hexFor(name, fb);
// has the sales person chosen anything to draw yet?
export const hasLook = (l = {}) => !!(l.color || l.color_hex || l.contrast || l.tip || l.stripes || l.patch);

export function lookSpec(garment, l = {}) {
  const body = hex(l.color_hex, l.color, "#cfcfcf");
  const contrast = l.contrast || l.contrast_hex ? hex(l.contrast_hex, l.contrast, body) : null;
  const stripe = hex(l.stripe_hex, l.stripe_color, "#d0302f");
  const n = Math.min(3, Math.max(1, Number(l.stripe_count) || 1));
  if (garment === "tshirt") {
    const spec = { enabled: true, color: l.color || "", color_hex: body, tipping: !!l.tip, tee_stripes: !!l.stripes, tee_stripe_count: n, tee_stripe_place: l.stripe_place || "chest", tee_stripe_color: l.stripe_color || "", tee_stripe_color_hex: stripe };
    if (contrast) Object.assign(spec, { collar_color: l.contrast || contrast, collar_color_hex: contrast, cuff_color: l.contrast || contrast, cuff_color_hex: contrast });
    if (l.tip) Object.assign(spec, { tipping_color: l.tip_color || "", tipping_color_hex: hex(l.tip_hex, l.tip_color, "#d0302f"), tipping_type: l.tip_double ? "double" : "single", collar_tipping_type: l.tip_double ? "double" : "single", cuff_tipping_type: l.tip_double ? "double" : "single" });
    return { kind: "tshirt", spec };
  }
  const patch = l.patch ? { patch: true, patch_type: "Logo patch", patch_shape: "round", patch_place: garment === "pant" ? "hip" : "hip", patch_color: l.patch_color || "", patch_color_hex: hex(l.patch_hex, l.patch_color, "#d0302f") } : {};
  if (garment === "pant") return { kind: "pant", spec: { enabled: true, color: l.color || "", color_hex: body, stripes: !!l.stripes, stripe_color: l.stripe_color || "", stripe_color_hex: stripe, stripe_count: n, ...patch } };
  // shorts & skirt are drawn by the "other garment" picture
  return { kind: "other", spec: { type: garment, enabled: true, color: l.color || "", color_hex: body, trim_color: contrast ? (l.contrast || contrast) : "", trim_color_hex: contrast || "", stripes: !!l.stripes, stripe_color: l.stripe_color || "", stripe_color_hex: stripe, stripe_count: n, stripe_place: l.stripe_place || "side", ...patch } };
}
// what to store on a saved estimate line so it can be re-printed later without the live form
export const lookSnapshot = (garment, l) => (hasLook(l) ? { ...lookSpec(garment, l), look: lookOf(l) } : null);
// colour chips under the picture: [label, name, hex]
export function lookChips(garment, l = {}) {
  const c = [["Fabric", l.color, l.color_hex]];
  if (l.contrast || l.contrast_hex) c.push([garment === "tshirt" ? "Collar & cuff" : "Waistband", l.contrast, l.contrast_hex]);
  if (l.tip) c.push(["Tipping", l.tip_color, l.tip_hex]);
  if (l.stripes) c.push(["Stripes", l.stripe_color, l.stripe_hex]);
  if (l.patch) c.push(["Patch", l.patch_color, l.patch_hex]);
  return c.filter(([, n, h]) => n || h);
}
