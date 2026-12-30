// Browser-to-browser audio/video calling (WebRTC mesh). Signalling goes over a PRIVATE Supabase
// Realtime channel named "tp-call-<key>", so only signed-in staff can join or listen.
// Everyone in the call connects to everyone else, so it suits small groups (about 6 people).
import { supabase } from "../supabaseClient";

export const MAX_CALL_PEOPLE = 6;

function iceServers() {
  const s = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];
  try {
    const url = import.meta.env.VITE_TURN_URL;
    if (url) s.push({ urls: url.split(",").map((x) => x.trim()), username: import.meta.env.VITE_TURN_USER, credential: import.meta.env.VITE_TURN_PASS });
  } catch { /* ignore */ }
  return s;
}

export class CallManager {
  constructor({ key, me, name, media = "audio", onChange }) {
    this.key = key; this.me = me; this.name = name; this.media = media; this.onChange = onChange || (() => {});
    this.pcs = {}; this.peers = {}; this.pendingIce = {}; this.local = null;
    this.muted = false; this.camOff = media !== "video"; this.status = "connecting"; this.error = ""; this.closed = false;
  }

  emit() {
    if (this.closed) return;
    this.onChange({
      status: this.status, error: this.error, local: this.local, muted: this.muted, camOff: this.camOff, hasVideo: !!this.local?.getVideoTracks().length,
      peers: Object.entries(this.peers).map(([id, p]) => ({ id, name: p.name, stream: p.stream, state: p.state })),
    });
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the microphone/camera here (needs https).");
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: true, video: this.media === "video" });
    } catch (e) {
      if (this.media === "video") {
        try { this.local = await navigator.mediaDevices.getUserMedia({ audio: true }); this.camOff = true; this.error = "Camera not available — joined with audio only."; }
        catch { throw new Error("Microphone permission was blocked. Allow the microphone for this site and try again."); }
      } else throw new Error("Microphone permission was blocked. Allow the microphone for this site and try again.");
    }
    this.channel = supabase.channel(`tp-call-${this.key}`, { config: { private: true, broadcast: { self: false }, presence: { key: this.me } } });
    this.channel
      .on("broadcast", { event: "signal" }, ({ payload }) => this.onSignal(payload))
      .on("presence", { event: "join" }, ({ key, newPresences }) => this.onJoin(key, newPresences?.[0]))
      .on("presence", { event: "leave" }, ({ key }) => this.drop(key));
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Could not connect to the call channel. Check your internet.")), 15000);
      this.channel.subscribe(async (st) => {
        if (st === "SUBSCRIBED") { clearTimeout(t); await this.channel.track({ name: this.name }); resolve(); }
        else if (st === "CHANNEL_ERROR" || st === "TIMED_OUT") { clearTimeout(t); reject(new Error("Calling is not enabled on the server yet (run migration_135 and turn on Realtime Authorization).")); }
      });
    });
    this.status = "live"; this.emit();
  }

  count() { return Object.keys(this.channel?.presenceState?.() || {}).length; }
  isFull() { return Object.keys(this.channel?.presenceState?.() || {}).filter((k) => k !== this.me).length >= MAX_CALL_PEOPLE - 1; }

  onJoin(id, pres) {
    if (!id || id === this.me || this.closed) return;
    this.peers[id] = { ...(this.peers[id] || {}), name: pres?.name || this.peers[id]?.name || "Guest", state: "connecting" };
    this.emit();
    if (this.me < id) this.offer(id); // lower id makes the offer, so both sides never offer at once
  }

  send(to, type, data) { this.channel?.send({ type: "broadcast", event: "signal", payload: { to, from: this.me, type, data } }); }

  makePc(id) {
    this.pcs[id]?.close();
    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    this.pcs[id] = pc; this.pendingIce[id] = [];
    pc.ontrack = (e) => { const p = (this.peers[id] ||= { name: "Guest" }); p.stream = e.streams[0] || new MediaStream([e.track]); this.emit(); };
    pc.onicecandidate = (e) => { if (e.candidate) this.send(id, "ice", e.candidate.toJSON()); };
    pc.onconnectionstatechange = () => { const p = this.peers[id]; if (p) { p.state = pc.connectionState; this.emit(); } };
    return pc;
  }

  addLocal(pc) {
    this.local?.getTracks().forEach((t) => pc.addTrack(t, this.local));
    if (this.media === "video" && !this.local?.getVideoTracks().length) pc.addTransceiver("video", { direction: "recvonly" });
  }

  async offer(id) {
    const pc = this.makePc(id);
    this.addLocal(pc);
    await pc.setLocalDescription(await pc.createOffer());
    this.send(id, "offer", pc.localDescription.toJSON());
  }

  async onSignal(m) {
    if (!m || m.to !== this.me || this.closed) return;
    const id = m.from;
    try {
      if (m.type === "offer") {
        const pc = this.makePc(id);
        await pc.setRemoteDescription(m.data);
        this.addLocal(pc); // after setRemoteDescription, so existing transceivers are reused
        await pc.setLocalDescription(await pc.createAnswer());
        this.send(id, "answer", pc.localDescription.toJSON());
        await this.drain(id);
      } else if (m.type === "answer") {
        const pc = this.pcs[id]; if (!pc) return;
        await pc.setRemoteDescription(m.data); await this.drain(id);
      } else if (m.type === "ice") {
        const pc = this.pcs[id];
        if (pc?.remoteDescription) await pc.addIceCandidate(m.data).catch(() => {});
        else (this.pendingIce[id] ||= []).push(m.data);
      }
    } catch (e) { console.warn("call signal", e); }
  }

  async drain(id) {
    const pc = this.pcs[id];
    for (const c of this.pendingIce[id] || []) await pc.addIceCandidate(c).catch(() => {});
    this.pendingIce[id] = [];
  }

  drop(id) {
    if (!id || id === this.me) return;
    this.pcs[id]?.close(); delete this.pcs[id]; delete this.peers[id]; this.emit();
  }

  setMuted(v) { this.muted = v; this.local?.getAudioTracks().forEach((t) => (t.enabled = !v)); this.emit(); }
  setCamOff(v) { this.camOff = v; this.local?.getVideoTracks().forEach((t) => (t.enabled = !v)); this.emit(); }

  // returns how many OTHER people were still in the call
  async leave() {
    const others = Object.keys(this.channel?.presenceState?.() || {}).filter((k) => k !== this.me).length;
    this.closed = true;
    Object.values(this.pcs).forEach((pc) => pc.close()); this.pcs = {};
    this.local?.getTracks().forEach((t) => t.stop());
    try { await this.channel?.untrack(); } catch { /* ignore */ }
    if (this.channel) supabase.removeChannel(this.channel);
    return others;
  }
}
