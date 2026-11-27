// Push notification to the Production Manager, General Manager and Admin when a purchase request is received at the factory.
// Called by the app right after the goods-received form is saved. Sends at most once per request.
import webpush from "web-push";
import { userContext, serviceClient } from "./_lib/clients.js";

const TARGET_ROLES = ["admin", "gm", "pm"];

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return res.status(200).json({ ok: true, skipped: "Push keys are not set up yet." });
  const ctx = await userContext(req);
  if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
  let body = req.body; if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const id = body?.id; if (!id) return res.status(400).json({ error: "Missing request id" });
  const sb = serviceClient();
  if (!sb) return res.status(503).json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY." });

  // only for a request that really was received, and only the first time
  const { data: claimed } = await sb.from("purchase_requests").update({ push_sent_at: new Date().toISOString() })
    .eq("id", id).is("push_sent_at", null).not("received_at", "is", null).select("*").maybeSingle();
  if (!claimed) return res.status(200).json({ ok: true, skipped: "Already notified or not received." });

  const { data: people } = await sb.from("profiles").select("id").in("role", TARGET_ROLES);
  const ids = (people || []).map((p) => p.id).filter((x) => x !== ctx.userId);
  if (!ids.length) return res.status(200).json({ ok: true, sent: 0 });
  const { data: subs } = await sb.from("push_subscriptions").select("*").in("user_id", ids);

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:sales@tandp.co.in", pub, priv);
  const unit = claimed.unit ? ` ${claimed.unit}` : "";
  const payload = JSON.stringify({
    title: `Material received: ${claimed.item}${claimed.size ? ` (${claimed.size})` : ""}`,
    body: `${claimed.received_qty ?? claimed.quantity ?? ""}${unit}${claimed.quantity != null && claimed.received_qty != null ? ` of ${claimed.quantity}${unit}` : ""}${claimed.vendor ? ` · ${claimed.vendor}` : ""} · received by ${claimed.received_by || ctx.name || "store"}`,
    url: "/", tag: `received-${claimed.id}`,
  });
  let sent = 0;
  await Promise.all((subs || []).map(async (s) => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await sb.from("push_subscriptions").delete().eq("id", s.id); }
  }));
  return res.status(200).json({ ok: true, sent });
}
