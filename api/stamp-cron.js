// Daily "We miss you" lock-screen notification for stamp-card customers who have not visited for a while
// (Vercel Cron -> GET /api/stamp-cron). Needs CRON_SECRET, the VAPID keys and SUPABASE_SERVICE_ROLE_KEY.
import webpush from "web-push";
import { serviceClient } from "./_lib/clients.js";

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return res.status(200).json({ ok: true, skipped: "Push keys are not set up yet." });
  const sb = serviceClient();
  if (!sb) return res.status(503).json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." });
  const { data: s } = await sb.from("stamp_settings").select("*").eq("id", 1).maybeSingle();
  if (!s || !s.enabled) return res.status(200).json({ ok: true, skipped: "Stamp card is off." });

  const days = Number(s.miss_after_days) || 90;
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  // away for N days, has allowed notifications, and was not already reminded within the last N days
  const { data: cards, error } = await sb.from("stamp_cards").select("id, card_code, push_endpoint, push_p256dh, push_auth, miss_sent_at")
    .not("push_endpoint", "is", null).lt("last_visit_at", cutoff);
  if (error) return res.status(500).json({ error: error.message });
  const due = (cards || []).filter((c) => !c.miss_sent_at || c.miss_sent_at < cutoff);

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:sales@tandp.co.in", pub, priv);
  let sent = 0, dropped = 0;
  await Promise.all(due.map(async (c) => {
    const payload = JSON.stringify({ title: s.miss_title || "We miss you!", body: s.miss_body || "New arrivals are in at T&P.", url: `/?stamp=1&c=${c.card_code}`, tag: "stamp-miss" });
    try {
      await webpush.sendNotification({ endpoint: c.push_endpoint, keys: { p256dh: c.push_p256dh, auth: c.push_auth } }, payload);
      sent++;
      await sb.from("stamp_cards").update({ miss_sent_at: new Date().toISOString() }).eq("id", c.id);
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { dropped++; await sb.from("stamp_cards").update({ push_endpoint: null, push_p256dh: null, push_auth: null }).eq("id", c.id); }
    }
  }));
  return res.status(200).json({ ok: true, away_days: days, checked: due.length, sent, dropped });
}
