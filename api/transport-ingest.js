// Receives locations from a free tracker app on the driver's phone (Traccar Client), which keeps reporting
// with the screen locked. The phone sends the auto's secret code as its "device identifier".
// Understands Traccar Client's usual formats: query string / form (OsmAnd protocol) and the JSON format.
import { serviceClient } from "./_lib/clients.js";

const num = (v) => { const n = Number(v); return v === undefined || v === null || v === "" || Number.isNaN(n) ? null : n; };

export function parseReport(req) {
  let b = req.body; if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = Object.fromEntries(new URLSearchParams(b)); } }
  const q = { ...(req.query || {}), ...(b && typeof b === "object" ? b : {}) };
  // newer Traccar Client: { device_id, location: { coords: { latitude, longitude, speed (m/s), heading, accuracy } } }
  const c = q.location?.coords;
  if (c) return { token: String(q.device_id || q.id || ""), lat: num(c.latitude), lng: num(c.longitude), speed: c.speed != null && c.speed >= 0 ? Math.round(c.speed * 3.6 * 10) / 10 : null, heading: num(c.heading), acc: num(c.accuracy) };
  // OsmAnd protocol: id, lat, lon, speed (KNOTS), bearing, accuracy
  const kn = num(q.speed);
  return { token: String(q.id || q.deviceid || q.device_id || ""), lat: num(q.lat), lng: num(q.lon ?? q.lng), speed: kn != null ? Math.round(kn * 1.852 * 10) / 10 : null, heading: num(q.bearing ?? q.heading), acc: num(q.accuracy) };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();
  const r = parseReport(req);
  if (!r.token || r.token.length < 16 || r.lat == null || r.lng == null) return res.status(400).send("Bad request");
  const sb = serviceClient();
  if (!sb) return res.status(503).send("Server is missing SUPABASE_SERVICE_ROLE_KEY.");
  const { data, error } = await sb.rpc("transport_ingest", { p_token: r.token, p_lat: r.lat, p_lng: r.lng, p_speed: r.speed, p_heading: r.heading, p_acc: r.acc });
  if (error) return res.status(500).send("Error");
  if (!data) return res.status(401).send("Unknown code");
  return res.status(200).send("OK");
}
