// Reminder push notifications: attendance not marked, no work assigned, hourly output missing.
// Called every 20-30 minutes by a free scheduler (GitHub Actions: .github/workflows/reminders.yml) as
// GET /api/reminders-cron with the header  Authorization: Bearer <CRON_SECRET>.
// It only sends during the working day (IST) and repeats a reminder every `repeat_min` minutes until the work is done.
import webpush from "web-push";
import { serviceClient } from "./_lib/clients.js";

const MAX_PER_DAY = 8;

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return res.status(200).json({ ok: true, skipped: "Push keys are not set up yet." });
  const sb = serviceClient();
  if (!sb) return res.status(503).json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." });

  const { data: st, error } = await sb.rpc("reminder_compute", { p_now: new Date().toISOString() });
  if (error) return res.status(500).json({ error: error.message });
  if (st.off) return res.status(200).json({ ok: true, skipped: st.off_reason });
  const { data: cfg } = await sb.from("reminder_settings").select("*").eq("id", 1).maybeSingle();
  const repeatMs = (Number(cfg?.repeat_min) || 60) * 60000;

  const jobs = [];
  if (st.attendance.due) jobs.push({ kind: "attendance", roles: cfg?.attendance_roles || ["admin", "hr"], title: "Attendance not marked", body: `${st.attendance.pending} of ${st.attendance.total} staff are still unmarked. Tap to mark now.` });
  if (st.work.due) jobs.push({ kind: "work", roles: cfg?.work_roles || ["admin", "gm", "pm"], title: st.work.nothing_assigned ? "No work assigned today" : "Work has no team lead", body: st.work.nothing_assigned ? `${st.work.open_orders} orders are open but nothing is assigned for today.` : `${st.work.no_lead} assignments for today have no team lead yet.` });
  if (st.hourly.due) {
    const o = st.hourly.orders, first = o[0];
    jobs.push({ kind: "hourly", roles: cfg?.hourly_roles || ["admin", "gm", "pm", "tl"], title: "Hourly output missing", body: `${first.order_number}: ${first.slots.join(", ")} not entered${o.length > 1 ? ` (and ${o.length - 1} more order${o.length > 2 ? "s" : ""})` : ""}.` });
  }
  if (!jobs.length) return res.status(200).json({ ok: true, sent: 0 });

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:sales@tandp.co.in", pub, priv);
  const out = [];
  for (const j of jobs) {
    const { data: log } = await sb.from("reminder_log").select("*").eq("kind", j.kind).eq("day", st.date).maybeSingle();
    if (log && (log.sent_count >= MAX_PER_DAY || Date.now() - new Date(log.last_sent_at).getTime() < repeatMs - 60000)) { out.push({ kind: j.kind, skipped: "sent recently" }); continue; }
    const { data: people } = await sb.from("profiles").select("id").in("role", j.roles);
    const ids = (people || []).map((p) => p.id);
    const { data: subs } = ids.length ? await sb.from("push_subscriptions").select("*").in("user_id", ids) : { data: [] };
    const payload = JSON.stringify({ title: j.title, body: j.body, url: "/", tag: `reminder-${j.kind}` });
    let sent = 0;
    await Promise.all((subs || []).map(async (s) => {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); sent++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await sb.from("push_subscriptions").delete().eq("id", s.id); }
    }));
    if (sent > 0) await sb.from("reminder_log").upsert({ kind: j.kind, day: st.date, last_sent_at: new Date().toISOString(), sent_count: (log?.sent_count || 0) + 1 });
    out.push({ kind: j.kind, devices: (subs || []).length, sent });
  }
  return res.status(200).json({ ok: true, results: out });
}
