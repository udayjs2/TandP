// GSTIN helpers: format + checksum check (works offline) and the name lookup (Supabase edge function "gst-lookup").
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const GST_STATES = { "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh" };
// The name lookup needs a paid API. It is OFF until VITE_GST_LOOKUP=true is set (Vercel → Environment Variables) and the gst-lookup function is deployed.
export const GST_LOOKUP_ENABLED = String(import.meta.env?.VITE_GST_LOOKUP || "") === "true";
export const cleanGstin = (v) => String(v || "").toUpperCase().replace(/\s+/g, "");
export function gstinValid(v) {
  const g = cleanGstin(v);
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36); }
  return CHARS[(36 - (sum % 36)) % 36] === g[14];
}
export const gstinState = (v) => GST_STATES[cleanGstin(v).slice(0, 2)] || "";
// -> { ok, name, trade_name, address, state, status } or { ok:false, error }
export async function lookupGstin(supabase, gstin) {
  const g = cleanGstin(gstin);
  if (!gstinValid(g)) return { ok: false, error: "Not a valid GSTIN (check the 15 characters)" };
  try {
    const { data, error } = await supabase.functions.invoke("gst-lookup", { body: { gstin: g } });
    if (error) return { ok: false, error: "GST lookup is not set up yet (deploy the gst-lookup function and add the API key)." };
    if (!data || data.error) return { ok: false, error: (data && data.error) || "No details found for this GSTIN" };
    return { ok: true, ...data };
  } catch (e) { return { ok: false, error: "GST lookup failed: " + e.message }; }
}
