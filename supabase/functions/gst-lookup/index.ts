// Supabase Edge Function: gst-lookup — returns the registered name / address for a GSTIN.
// Deploy:  supabase functions deploy gst-lookup
// Secret:  supabase secrets set GST_API_KEY=<your Appyflow key_secret>      (https://appyflow.in — GST verification API)
// (Another provider can be used by editing the fetch below; the app only needs { name, trade_name, address, state, status }.)
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { gstin } = await req.json();
    const g = String(gstin || "").toUpperCase().trim();
    if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return json({ error: "Invalid GSTIN" });
    const key = Deno.env.get("GST_API_KEY");
    if (!key) return json({ error: "GST_API_KEY is not set on the server" });
    const r = await fetch(`https://appyflow.in/api/verifyGST?gstNo=${g}&key_secret=${encodeURIComponent(key)}`);
    const d = await r.json();
    if (d.error || !d.taxpayerInfo) return json({ error: d.message || "No details found for this GSTIN" });
    const t = d.taxpayerInfo, a = t.pradr?.addr || {};
    const address = t.pradr?.adr || [a.bno, a.flno, a.bnm, a.st, a.loc, a.dst, a.stcd, a.pncd].filter(Boolean).join(", ");
    return json({ name: t.lgnm || "", trade_name: t.tradeNam || "", address, state: a.stcd || "", status: t.sts || "" });
  } catch (e) {
    return json({ error: "Lookup failed: " + (e as Error).message });
  }
});
