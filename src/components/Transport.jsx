import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Truck, Plus, Pencil, Navigation, Radio, Square } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, Modal, Field, inputCls } from "./ui";
import { loadLeaflet } from "../lib/leafletLoader";
import { subscribeTracker, startTracking, stopTracking } from "../lib/tracker";

const MANAGERS = ["admin", "gm", "pm", "hr"];
const LIVE_SEC = 90;      // a fresh report within 90 s = live
const STALE_SEC = 15 * 60; // up to 15 minutes = "last seen"
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ago = (sec) => (sec < 60 ? "just now" : sec < 3600 ? `${Math.floor(sec / 60)} min ago` : sec < 86400 ? `${Math.floor(sec / 3600)} h ago` : `${Math.floor(sec / 86400)} d ago`);
const COLORS = ["#2f3f87", "#0f766e", "#b45309", "#be123c", "#6d28d9", "#0369a1", "#4d7c0f", "#a21caf"];

export function vehicleStatus(pos, now = Date.now()) {
  if (!pos) return { key: "none", label: "Not started", age: null };
  const age = Math.max(0, Math.round((now - new Date(pos.updated_at).getTime()) / 1000));
  if (!pos.sharing) return { key: "off", label: "Sharing off", age };
  if (age <= LIVE_SEC) return { key: "live", label: "Live", age };
  if (age <= STALE_SEC) return { key: "stale", label: `Last seen ${ago(age)}`, age };
  return { key: "off", label: `Offline · ${ago(age)}`, age };
}
const DOT = { live: "bg-green-500", stale: "bg-amber-500", off: "bg-stone-300", none: "bg-stone-300" };

export default function Transport({ profile }) {
  const me = profile?.id;
  const canManage = MANAGERS.includes(profile?.role);
  const [vehicles, setVehicles] = useState([]);
  const [pos, setPos] = useState({});
  const [people, setPeople] = useState({});
  const [route, setRoute] = useState("");
  const [sel, setSel] = useState(null);
  const [trailHrs, setTrailHrs] = useState(0);
  const [follow, setFollow] = useState(false);
  const [edit, setEdit] = useState(null);
  const [mapErr, setMapErr] = useState("");
  const [, setTick] = useState(0);
  const [trk, setTrk] = useState({});
  const mapEl = useRef(null), map = useRef(null), layer = useRef(null), trailLayer = useRef(null), markers = useRef({}), fitted = useRef(false), Lref = useRef(null);

  const load = useCallback(async () => {
    const [v, p] = await Promise.all([supabase.from("transport_vehicles").select("*").order("name"), supabase.from("transport_positions").select("*")]);
    setVehicles(v.data || []); const o = {}; (p.data || []).forEach((r) => (o[r.vehicle_id] = r)); setPos(o);
  }, []);
  useEffect(() => {
    load();
    supabase.from("profiles").select("id,name,email").then(({ data }) => { const o = {}; (data || []).forEach((x) => (o[x.id] = x)); setPeople(o); });
    const ch = supabase.channel(`transport-${me}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "transport_positions" }, (e) => { const r = e.new; if (r?.vehicle_id) setPos((o) => ({ ...o, [r.vehicle_id]: r })); })
      .on("postgres_changes", { event: "*", schema: "public", table: "transport_vehicles" }, load).subscribe();
    const poll = setInterval(load, 20000), tick = setInterval(() => setTick((x) => x + 1), 10000);
    const un = subscribeTracker(setTrk);
    return () => { supabase.removeChannel(ch); clearInterval(poll); clearInterval(tick); un(); };
  }, [load, me]);

  const nameOf = (id) => people[id]?.name || people[id]?.email?.split("@")[0] || "";
  const routes = useMemo(() => [...new Set(vehicles.map((v) => v.route_name).filter(Boolean))].sort(), [vehicles]);
  const shown = vehicles.filter((v) => v.active && (!route || v.route_name === route));
  const mine = vehicles.filter((v) => v.active && v.driver_id === me);

  // ---- the map
  useEffect(() => {
    let dead = false;
    loadLeaflet().then((L) => {
      if (dead || !mapEl.current || map.current) return;
      Lref.current = L;
      map.current = L.map(mapEl.current, { zoomControl: true }).setView([14.45, 79.99], 11); // Nellore area until we have positions
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current); trailLayer.current = L.layerGroup().addTo(map.current);
      setTick((x) => x + 1);
    }).catch((e) => setMapErr(e.message));
    return () => { dead = true; if (map.current) { map.current.remove(); map.current = null; markers.current = {}; fitted.current = false; } };
  }, []);

  useEffect(() => {
    const L = Lref.current; if (!L || !map.current) return;
    const now = Date.now(); const ids = new Set();
    shown.forEach((v) => {
      const p = pos[v.id]; if (!p) return; ids.add(v.id);
      const s = vehicleStatus(p, now);
      const col = s.key === "live" ? v.color : "#9ca3af";
      const html = `<div data-marker="${esc(v.name)}" style="display:flex;align-items:center;gap:4px;transform:translate(-14px,-14px)"><span style="width:28px;height:28px;border-radius:50%;background:${col};border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.45);display:block"></span><span style="background:#fff;border:1px solid ${col};color:#1c1917;font:600 11px system-ui;padding:1px 6px;border-radius:8px;white-space:nowrap">${esc(v.name)}</span></div>`;
      const icon = L.divIcon({ html, className: "", iconSize: [0, 0] });
      const popup = `<b>${esc(v.name)}</b>${v.reg_no ? ` · ${esc(v.reg_no)}` : ""}<br>${esc(v.route_name || "")}<br>Driver: ${esc(nameOf(v.driver_id) || "—")}<br>${esc(s.label)}${p.speed_kmh != null && s.key === "live" ? ` · ${Math.round(p.speed_kmh)} km/h` : ""}<br><a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">Open in Google Maps</a>`;
      let m = markers.current[v.id];
      if (!m) { m = L.marker([p.lat, p.lng], { icon }).addTo(layer.current); m.on("click", () => setSel(v.id)); markers.current[v.id] = m; }
      else { m.setLatLng([p.lat, p.lng]); m.setIcon(icon); }
      m.bindPopup(popup);
    });
    Object.keys(markers.current).forEach((id) => { if (!ids.has(id)) { layer.current.removeLayer(markers.current[id]); delete markers.current[id]; } });
    const pts = [...ids].map((id) => [pos[id].lat, pos[id].lng]);
    if (!fitted.current && pts.length) { fitted.current = true; if (pts.length === 1) map.current.setView(pts[0], 15); else map.current.fitBounds(L.latLngBounds(pts), { padding: [40, 40] }); }
    if (follow && sel && pos[sel]) map.current.panTo([pos[sel].lat, pos[sel].lng]);
  }, [pos, vehicles, route, follow, sel, people, mapErr, Lref.current]); // eslint-disable-line react-hooks/exhaustive-deps

  // route that was driven (breadcrumbs)
  useEffect(() => {
    const L = Lref.current; if (!L || !trailLayer.current) return;
    trailLayer.current.clearLayers();
    if (!trailHrs) return;
    let dead = false;
    const draw = async () => {
      const since = new Date(Date.now() - trailHrs * 3600000).toISOString();
      for (const v of shown) {
        const { data } = await supabase.from("transport_trail").select("lat,lng,at").eq("vehicle_id", v.id).gte("at", since).order("at", { ascending: true }).limit(2000);
        if (dead || !data?.length) continue;
        L.polyline(data.map((r) => [r.lat, r.lng]), { color: v.color, weight: 4, opacity: 0.7 }).addTo(trailLayer.current);
      }
    };
    draw(); const t = setInterval(() => { if (!dead) { trailLayer.current?.clearLayers(); draw(); } }, 30000);
    return () => { dead = true; clearInterval(t); };
  }, [trailHrs, vehicles, route, mapErr, Lref.current]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = (v) => {
    setSel(v.id); const p = pos[v.id];
    if (p && map.current) { map.current.setView([p.lat, p.lng], Math.max(map.current.getZoom(), 15)); markers.current[v.id]?.openPopup(); }
  };
  const liveCount = shown.filter((v) => vehicleStatus(pos[v.id]).key === "live").length;

  return (
    <div data-testid="transport" className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold text-stone-900">Transport</h1>
          <p className="text-sm text-stone-500">Live location of our autos on a free OpenStreetMap map. {liveCount} of {shown.length} live now.</p>
        </div>
        {canManage && <Btn data-testid="add-vehicle" onClick={() => setEdit({ name: "", reg_no: "", route_name: "", color: COLORS[vehicles.length % COLORS.length], driver_id: "", active: true })}><Plus size={14} />Add auto</Btn>}
      </div>

      {mine.map((v) => {
        const on = trk.on && trk.vehicleId === v.id;
        return (
          <Card key={v.id} className="p-4 border-indigo-200" data-testid="my-auto">
            <div className="flex items-center gap-3 flex-wrap">
              <span className={`w-10 h-10 rounded-full flex items-center justify-center ${on ? "bg-green-100 text-green-700" : "bg-stone-100 text-stone-500"}`}><Radio size={18} /></span>
              <div className="flex-1 min-w-[180px]">
                <div className="font-semibold text-sm">You are the driver of {v.name}{v.reg_no ? ` (${v.reg_no})` : ""}</div>
                <div className="text-xs text-stone-500" data-testid="my-status">
                  {on ? (trk.starting ? "Getting your location…" : trk.sentAt ? `Sharing your location · last sent ${ago(Math.round((Date.now() - trk.sentAt) / 1000))}` : "Sharing…") : "Location sharing is OFF — employees cannot see this auto."}
                </div>
                {trk.error && <div className="text-xs text-rose-600 mt-1" data-testid="my-error">{trk.error}</div>}
              </div>
              {on ? <Btn variant="danger" data-testid="stop-sharing" onClick={stopTracking}><Square size={14} />Stop sharing</Btn> : <Btn data-testid="start-sharing" onClick={() => startTracking(v)}><Navigation size={14} />Start sharing location</Btn>}
            </div>
            <p className="text-[11px] text-stone-400 mt-2">Sharing from this page only works while the app is open with the screen on. To keep tracking with the phone locked, use the tracker app below.</p>
            <LockedSetup vehicle={v} />
          </Card>
        );
      })}

      <div className="flex flex-wrap items-center gap-3">
        <select data-testid="route-filter" className={`${inputCls} !w-auto`} value={route} onChange={(e) => { setRoute(e.target.value); fitted.current = false; }}>
          <option value="">All routes</option>{routes.map((r) => <option key={r}>{r}</option>)}
        </select>
        <select data-testid="trail-select" className={`${inputCls} !w-auto`} value={trailHrs} onChange={(e) => setTrailHrs(Number(e.target.value))}>
          <option value={0}>No route history</option><option value={1}>Route driven: last 1 hour</option><option value={4}>Last 4 hours</option><option value={12}>Last 12 hours</option><option value={24}>Last 24 hours</option>
        </select>
        <label className="text-sm flex items-center gap-2"><input type="checkbox" data-testid="follow" checked={follow} onChange={(e) => setFollow(e.target.checked)} disabled={!sel} />Follow selected auto</label>
      </div>

      <div className="grid lg:grid-cols-[1fr_340px] gap-4">
        <Card className="p-0 overflow-hidden relative z-0" style={{ isolation: "isolate" }}>
          {mapErr ? <div className="p-6 text-sm text-rose-700">{mapErr}</div> : <div ref={mapEl} data-testid="map" className="w-full h-[55vh] min-h-[320px] bg-stone-100" />}
        </Card>
        <Card className="p-0 overflow-hidden">
          <div className="px-3 py-2 border-b border-stone-200 text-sm font-semibold">Autos</div>
          <div className="divide-y divide-stone-100 max-h-[55vh] overflow-y-auto" data-testid="vehicle-list">
            {shown.map((v) => {
              const s = vehicleStatus(pos[v.id]);
              return (
                <div key={v.id} className={`flex items-center gap-3 px-3 py-2.5 ${sel === v.id ? "bg-indigo-50" : ""}`} data-testid="vehicle-row" data-status={s.key}>
                  <button className="flex items-center gap-3 flex-1 min-w-0 text-left" onClick={() => focus(v)}>
                    <span className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0" style={{ background: v.color }}><Truck size={16} /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium truncate">{v.name}{v.reg_no ? <span className="text-stone-400 font-normal"> · {v.reg_no}</span> : null}</span>
                      <span className="block text-xs text-stone-500 truncate">{v.route_name || "No route"} · {nameOf(v.driver_id) || "No driver"}</span>
                      <span className="flex items-center gap-1.5 text-xs mt-0.5"><span className={`inline-block w-2 h-2 rounded-full ${DOT[s.key]}`} /><span className={s.key === "live" ? "text-green-700 font-medium" : "text-stone-500"}>{s.label}</span>{s.key === "live" && pos[v.id]?.speed_kmh != null && <span className="text-stone-400">· {Math.round(pos[v.id].speed_kmh)} km/h</span>}</span>
                    </span>
                  </button>
                  {canManage && <button title="Edit" data-testid="edit-vehicle" className="p-1.5 text-stone-400 hover:text-stone-700" onClick={() => setEdit({ ...v, reg_no: v.reg_no || "", route_name: v.route_name || "", driver_id: v.driver_id || "" })}><Pencil size={15} /></button>}
                </div>
              );
            })}
            {!shown.length && <p className="p-4 text-sm text-stone-500">{canManage ? "No autos yet. Press “Add auto”, then choose the driver." : "No autos have been set up yet."}</p>}
          </div>
        </Card>
      </div>
      {edit && <VehicleModal v={edit} people={people} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </div>
  );
}

// Background tracking: a free tracker app (Traccar Client) keeps reporting with the screen locked.
function LockedSetup({ vehicle, canReset }) {
  const [code, setCode] = useState(""); const [err, setErr] = useState(""); const [open, setOpen] = useState(false);
  const url = `${window.location.origin}/api/transport-ingest`;
  const show = async () => { setOpen(true); const { data, error } = await supabase.rpc("transport_setup_info", { p_vehicle: vehicle.id }); if (error) setErr(error.message); else setCode(data || ""); };
  const reset = async () => { if (!window.confirm("Make a new code? The tracker app on the phone must be changed to the new code.")) return; const { data, error } = await supabase.rpc("transport_reset_token", { p_vehicle: vehicle.id }); if (error) setErr(error.message); else setCode(data); };
  const Row = ({ label, value, id }) => (
    <div className="flex items-center gap-2 text-xs"><span className="w-32 text-stone-500 shrink-0">{label}</span><code data-testid={id} className="flex-1 bg-stone-100 rounded px-2 py-1 break-all">{value}</code>
      <button className="text-indigo-900 font-medium" onClick={() => navigator.clipboard?.writeText(value)}>Copy</button></div>
  );
  return (
    <div className="mt-3 border-t border-stone-100 pt-3" data-testid="locked-setup">
      {!open ? <button data-testid="show-locked-setup" className="text-sm font-medium text-indigo-900" onClick={show}>Track with the phone locked (background tracking) →</button> : (
        <div className="space-y-2">
          <div className="text-sm font-semibold">Background tracking for {vehicle.name}</div>
          <ol className="text-xs text-stone-600 list-decimal pl-5 space-y-0.5">
            <li>Install the free <b>Traccar Client</b> app from Play Store / App Store.</li>
            <li>Open it and enter the three values below. Set the frequency to 10 seconds.</li>
            <li>Allow location <b>“Always”</b> and turn off battery saving for the app. Switch <b>Service status</b> on.</li>
            <li>It now reports even when the screen is locked. Switch it off when the trip ends.</li>
          </ol>
          {err ? <p className="text-xs text-rose-600">{err}</p> : code ? (<>
            <Row label="Device identifier" value={code} id="ts-code" /><Row label="Server URL" value={url} id="ts-url" /><Row label="Frequency" value="10 (seconds)" id="ts-freq" />
            <p className="text-[11px] text-stone-400">Keep the device identifier private: anyone who has it can move this auto on the map.</p>
            {canReset && <button className="text-xs text-rose-600" onClick={reset}>Reset code</button>}</>) : <p className="text-xs text-stone-400">Loading…</p>}
        </div>
      )}
    </div>
  );
}

function VehicleModal({ v, people, onClose, onDone }) {
  const [f, setF] = useState(v); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const list = Object.values(people).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const save = async () => {
    if (!f.name.trim()) return setErr("Give the auto a name, e.g. Auto 1.");
    setBusy(true);
    const row = { name: f.name.trim(), reg_no: f.reg_no.trim() || null, route_name: f.route_name.trim() || null, color: f.color, driver_id: f.driver_id || null, active: f.active };
    const { error } = f.id ? await supabase.from("transport_vehicles").update(row).eq("id", f.id) : await supabase.from("transport_vehicles").insert(row);
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  return (
    <Modal title={f.id ? "Edit auto" : "Add auto"} onClose={onClose}>
      <Field label="Auto name"><input data-testid="v-name" className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Auto 1" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Registration no."><input data-testid="v-reg" className={inputCls} value={f.reg_no} onChange={(e) => setF({ ...f, reg_no: e.target.value })} placeholder="AP 26 XX 0000" /></Field>
        <Field label="Route / direction"><input data-testid="v-route" className={inputCls} value={f.route_name} onChange={(e) => setF({ ...f, route_name: e.target.value })} placeholder="Chinthavaram → Factory" /></Field>
      </div>
      <Field label="Driver (their phone shares the location)">
        <select data-testid="v-driver" className={inputCls} value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}>
          <option value="">— none —</option>{list.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
        </select>
      </Field>
      <Field label="Map colour"><div className="flex gap-2 flex-wrap">{COLORS.map((c) => <button key={c} type="button" onClick={() => setF({ ...f, color: c })} className={`w-7 h-7 rounded-full border-2 ${f.color === c ? "border-stone-900" : "border-white shadow"}`} style={{ background: c }} />)}</div></Field>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active (untick to hide this auto)</label>
      {f.id && <LockedSetup vehicle={f} canReset />}
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn data-testid="v-save" disabled={busy} onClick={save}>Save</Btn></div>
    </Modal>
  );
}
