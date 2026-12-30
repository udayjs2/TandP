// Live location sharing for a transport vehicle. Lives outside React so it keeps running while the driver
// moves around the app. It only works while the app stays open in the phone's browser (see Transport screen).
import { supabase } from "../supabaseClient";

const KEY = "tp_tracker";
let st = { on: false, vehicleId: null, name: "", last: null, sentAt: null, error: "", starting: false };
const subs = new Set();
const emit = () => subs.forEach((f) => f({ ...st }));
let watchId = null, lastSend = 0, wake = null, hb = null;

export const trackerState = () => ({ ...st });
export const subscribeTracker = (f) => { subs.add(f); f({ ...st }); return () => subs.delete(f); };
const set = (p) => { st = { ...st, ...p }; emit(); };

async function send() {
  const p = st.last; if (!p || !st.vehicleId) return;
  lastSend = Date.now();
  const { error } = await supabase.rpc("transport_report", { p_vehicle: st.vehicleId, p_lat: p.lat, p_lng: p.lng, p_speed: p.speed, p_heading: p.heading, p_acc: p.acc });
  if (error) set({ error: error.message }); else set({ sentAt: Date.now(), error: "" });
}

async function lockScreen() {
  try { if ("wakeLock" in navigator && document.visibilityState === "visible") wake = await navigator.wakeLock.request("screen"); } catch { /* optional */ }
}
const onVis = () => { if (st.on && document.visibilityState === "visible") { lockScreen(); if (st.last) send(); } };

const GEO_ERR = { 1: "Location permission was denied. Allow location for this site in the browser settings.", 2: "Phone could not get a GPS fix. Move to an open area.", 3: "Getting the location is taking too long." };

export function startTracking(vehicle) {
  if (!navigator.geolocation) { set({ error: "This phone/browser has no location support." }); return; }
  stopWatch();
  set({ on: true, vehicleId: vehicle.id, name: vehicle.name, error: "", starting: true, last: null });
  try { localStorage.setItem(KEY, JSON.stringify({ id: vehicle.id, name: vehicle.name })); } catch { /* ignore */ }
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const c = pos.coords;
      st.last = { lat: c.latitude, lng: c.longitude, speed: c.speed != null && !isNaN(c.speed) ? Math.round(c.speed * 3.6 * 10) / 10 : null, heading: c.heading != null && !isNaN(c.heading) ? c.heading : null, acc: c.accuracy ?? null, at: Date.now() };
      set({ starting: false });
      if (Date.now() - lastSend >= 10000) send();
    },
    (e) => { set({ error: GEO_ERR[e.code] || e.message, starting: false }); if (e.code === 1) stopWatch(true); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
  );
  // a parked vehicle gives no new fixes: keep telling the server it is still alive
  hb = setInterval(() => { if (st.last && Date.now() - lastSend >= 15000) send(); }, 5000);
  document.addEventListener("visibilitychange", onVis);
  lockScreen();
}

function stopWatch(keepIntent) {
  if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null;
  clearInterval(hb); hb = null;
  document.removeEventListener("visibilitychange", onVis);
  try { wake?.release(); } catch { /* ignore */ } wake = null;
  if (!keepIntent) try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export async function stopTracking() {
  const id = st.vehicleId; stopWatch();
  set({ on: false, starting: false });
  if (id) await supabase.rpc("transport_stop", { p_vehicle: id });
  set({ vehicleId: null, last: null });
}

// reopen the app while the driver had sharing on → carry on (only if the phone already allowed location)
export async function resumeTracking() {
  try {
    const raw = localStorage.getItem(KEY); if (!raw || st.on) return;
    const v = JSON.parse(raw);
    const perm = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
    if (perm && perm.state === "granted") startTracking(v);
  } catch { /* ignore */ }
}
