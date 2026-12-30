import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff, UserPlus, MessageSquare, Minimize2, Maximize2, Users } from "lucide-react";
import { supabase } from "../supabaseClient";
import { CallManager, MAX_CALL_PEOPLE } from "../lib/callManager";
import { initials, personName, meetingState } from "../lib/comm";
import { Modal, Btn, inputCls } from "./ui";

const Ctx = createContext(null);
export const useComm = () => useContext(Ctx);

export function Dot({ on, className = "" }) {
  return <span data-online={on ? "1" : "0"} title={on ? "Online" : "Offline"} className={`inline-block w-2.5 h-2.5 rounded-full border border-white ${on ? "bg-green-500" : "bg-stone-300"} ${className}`} />;
}
export function Avatar({ name, on, size = 36 }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <span className="w-full h-full rounded-full bg-indigo-100 text-indigo-900 font-semibold flex items-center justify-center" style={{ fontSize: size * 0.36 }}>{initials(name)}</span>
      {on !== undefined && <Dot on={on} className="absolute -right-0.5 -bottom-0.5 !w-3 !h-3" />}
    </span>
  );
}

function Tile({ stream, name, local, off }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null; }, [stream]);
  const hasVideo = !!stream?.getVideoTracks().some((t) => t.enabled && t.readyState === "live") && !off;
  return (
    <div className="relative bg-stone-800 rounded-xl overflow-hidden aspect-video flex items-center justify-center min-h-[110px]" data-testid="call-tile">
      <video ref={ref} autoPlay playsInline muted={local} className={`w-full h-full object-cover ${hasVideo ? "" : "hidden"}`} />
      {!hasVideo && <Avatar name={name} size={64} />}
      <span className="absolute left-2 bottom-2 text-xs text-white bg-black/50 rounded px-2 py-0.5">{local ? "You" : name}</span>
    </div>
  );
}

export default function CommProvider({ profile, onOpen, activeTab, children }) {
  const me = profile?.id;
  const [people, setPeople] = useState({});
  const [online, setOnline] = useState(() => new Set());
  const [unread, setUnread] = useState({});
  const [ringing, setRinging] = useState([]);
  const [call, setCall] = useState(null); // { key, callId, title, media, minimized, st }
  const [meetings, setMeetings] = useState([]);
  const [notice, setNotice] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const mgr = useRef(null);
  const peopleRef = useRef({}); peopleRef.current = people;
  const dismissed = useRef(new Set());

  // ---- everyone (names for chats, calls and the online dots)
  useEffect(() => {
    if (!me) return;
    supabase.from("profiles").select("id,name,role,email").then(({ data }) => {
      const o = {}; (data || []).forEach((p) => (o[p.id] = p)); setPeople(o);
    });
  }, [me]);

  // ---- who is online: a private presence channel (signed-in staff only)
  useEffect(() => {
    if (!me) return;
    const ch = supabase.channel("tp-online", { config: { private: true, presence: { key: me } } });
    const sync = () => setOnline(new Set(Object.keys(ch.presenceState())));
    ch.on("presence", { event: "sync" }, sync).subscribe(async (st) => { if (st === "SUBSCRIBED") await ch.track({ at: Date.now() }); });
    return () => { supabase.removeChannel(ch); };
  }, [me]);

  // ---- unread counts
  const loadUnread = useCallback(async () => {
    if (!me) return;
    const { data } = await supabase.rpc("chat_unread");
    const o = {}; (data || []).forEach((r) => (o[r.room_id] = Number(r.n))); setUnread(o);
  }, [me]);
  useEffect(() => {
    if (!me) return;
    loadUnread();
    const ch = supabase.channel(`chat-unread-${me}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, (p) => {
      loadUnread();
      const m = p.new;
      if (m && m.sender_id !== me && m.kind === "text" && document.hidden && "Notification" in window && Notification.permission === "granted") {
        try { new Notification(personName(peopleRef.current[m.sender_id]), { body: m.body.slice(0, 120) }); } catch { /* ignore */ }
      }
    }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [me, loadUnread]);
  const totalUnread = Object.values(unread).reduce((a, b) => a + b, 0);

  // ---- incoming calls
  const addRinging = useCallback(async (inv) => {
    if (!inv || inv.status !== "ringing" || dismissed.current.has(inv.id)) return;
    const { data: c } = await supabase.from("chat_calls").select("*").eq("id", inv.call_id).maybeSingle();
    if (!c || c.ended_at || Date.now() - new Date(inv.created_at).getTime() > 60000) return;
    let title = "";
    if (c.room_id) { const { data: r } = await supabase.from("chat_rooms").select("kind,name").eq("id", c.room_id).maybeSingle(); title = r?.kind === "group" ? r.name || "Group call" : ""; }
    setRinging((r) => (r.some((x) => x.inv.id === inv.id) ? r : [...r, { inv, call: c, title }]));
  }, []);
  useEffect(() => {
    if (!me) return;
    supabase.from("chat_call_invites").select("*").eq("user_id", me).eq("status", "ringing").gte("created_at", new Date(Date.now() - 45000).toISOString()).then(({ data }) => (data || []).forEach(addRinging));
    const ch = supabase.channel(`chat-invites-${me}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_call_invites", filter: `user_id=eq.${me}` }, (p) => addRinging(p.new)).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [me, addRinging]);
  // ring for at most 45 seconds, and stop ringing if the caller hangs up
  useEffect(() => {
    if (!ringing.length) return;
    const t = setInterval(() => {
      setRinging((rs) => {
        const keep = [];
        rs.forEach((r) => { if (Date.now() - new Date(r.inv.created_at).getTime() > 45000) { dismissed.current.add(r.inv.id); supabase.from("chat_call_invites").update({ status: "missed" }).eq("id", r.inv.id).then(() => {}); } else keep.push(r); });
        return keep.length === rs.length ? rs : keep;
      });
    }, 2000);
    return () => clearInterval(t);
  }, [ringing.length]);
  useEffect(() => {
    if (!ringing.length) return;
    let ctx, iv;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const beep = () => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 520; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.35); };
      beep(); iv = setInterval(beep, 1800);
    } catch { /* sound is optional */ }
    return () => { clearInterval(iv); try { ctx?.close(); } catch { /* ignore */ } };
  }, [ringing.length]);

  // ---- running a call
  const leaveCall = useCallback(async (callId) => {
    const m = mgr.current; mgr.current = null;
    if (!m) return;
    const others = await m.leave();
    if (callId && others === 0) await supabase.rpc("chat_end_call", { p_call: callId });
    setCall(null); setAddOpen(false);
  }, []);

  const joinCall = useCallback(async ({ key, callId, title, media, inviteId }) => {
    if (mgr.current) { setNotice("You are already in a call. Leave it first."); return; }
    setNotice("");
    const m = new CallManager({ key, me, name: personName(peopleRef.current[me]) || profile?.name, media, onChange: (st) => setCall((c) => (c ? { ...c, st } : c)) });
    mgr.current = m;
    setCall({ key, callId, title, media, minimized: false, st: { status: "connecting", peers: [], muted: false, camOff: media !== "video" } });
    try {
      await m.start();
      if (inviteId) await supabase.from("chat_call_invites").update({ status: "joined" }).eq("id", inviteId);
    } catch (e) {
      mgr.current = null; try { await m.leave(); } catch { /* ignore */ }
      setCall(null); setNotice(e.message || "Could not start the call.");
    }
  }, [me, profile?.name]);

  const startCall = useCallback(async (roomId, media, title) => {
    setNotice("");
    const { data: cid, error } = await supabase.rpc("chat_start_call", { p_room: roomId, p_media: media });
    if (error) { setNotice(error.message); return; }
    await supabase.from("chat_messages").insert({ room_id: roomId, sender_id: me, kind: "call", body: `${media === "video" ? "Video" : "Voice"} call started` });
    await joinCall({ key: `c-${cid}`, callId: cid, title, media });
  }, [me, joinCall]);

  const joinMeeting = useCallback((m) => joinCall({ key: `m-${m.id}`, callId: null, title: m.title, media: m.media }), [joinCall]);

  const accept = async (r) => {
    setRinging((x) => x.filter((y) => y.inv.id !== r.inv.id)); dismissed.current.add(r.inv.id);
    const { data: c } = await supabase.from("chat_calls").select("ended_at").eq("id", r.call.id).maybeSingle();
    if (c?.ended_at) { setNotice("That call has already ended."); return; }
    await joinCall({ key: `c-${r.call.id}`, callId: r.call.id, title: r.title || personName(people[r.call.started_by]), media: r.call.media, inviteId: r.inv.id });
  };
  const decline = async (r) => {
    setRinging((x) => x.filter((y) => y.inv.id !== r.inv.id)); dismissed.current.add(r.inv.id);
    await supabase.from("chat_call_invites").update({ status: "declined" }).eq("id", r.inv.id);
  };

  useEffect(() => () => { mgr.current?.leave(); mgr.current = null; }, []);

  // ---- meeting reminders
  useEffect(() => {
    if (!me) return;
    const load = () => supabase.from("chat_meetings").select("*").eq("cancelled", false).gte("starts_at", new Date(Date.now() - 6 * 3600000).toISOString()).lte("starts_at", new Date(Date.now() + 24 * 3600000).toISOString()).order("starts_at").then(({ data }) => setMeetings(data || []));
    load();
    const ch = supabase.channel(`chat-meetings-${me}`).on("postgres_changes", { event: "*", schema: "public", table: "chat_meetings" }, load).subscribe();
    const t = setInterval(() => { setTick((x) => x + 1); }, 20000);
    const t2 = setInterval(load, 5 * 60000);
    return () => { supabase.removeChannel(ch); clearInterval(t); clearInterval(t2); };
  }, [me]);
  const due = useMemo(() => meetings.filter((m) => ["soon", "live"].includes(meetingState(m)) && !dismissed.current.has(`m${m.id}`)), [meetings, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const notified = useRef(new Set());
  useEffect(() => {
    due.forEach((m) => {
      if (notified.current.has(m.id)) return; notified.current.add(m.id);
      if ("Notification" in window && Notification.permission === "granted") { try { new Notification(`Meeting: ${m.title}`, { body: "Starting soon — open T&P to join." }); } catch { /* ignore */ } }
    });
  }, [due]);

  const value = useMemo(() => ({ me, people, online, unread, totalUnread, loadUnread, startCall, joinCall, joinMeeting, inCall: !!call, callKey: call?.key, setNotice, notice }), [me, people, online, unread, totalUnread, loadUnread, startCall, joinCall, joinMeeting, call, notice]);

  const st = call?.st || { peers: [] };
  const inviteList = Object.values(people).filter((p) => p.id !== me && !st.peers.some((x) => x.id === p.id));

  return (
    <Ctx.Provider value={value}>
      {children}

      {/* floating chat button: unread + online */}
      {me && activeTab !== "communication" && !call && (
        <button data-testid="comm-fab" onClick={() => onOpen?.()} className="fixed right-4 bottom-20 lg:bottom-6 z-30 bg-indigo-900 text-white rounded-full shadow-lg px-4 py-3 flex items-center gap-2 text-sm">
          <MessageSquare size={18} /> Chat
          {totalUnread > 0 && <span data-testid="fab-unread" className="bg-rose-500 text-white rounded-full text-xs min-w-[20px] h-5 px-1.5 flex items-center justify-center">{totalUnread}</span>}
          <span className="flex items-center gap-1 text-xs text-indigo-100"><Dot on className="!border-0" />{online.size}</span>
        </button>
      )}

      {notice && !call && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 lg:bottom-8 z-[70] bg-stone-900 text-white text-sm rounded-lg px-4 py-2 max-w-[90vw]" role="alert" onClick={() => setNotice("")}>{notice}</div>
      )}

      {/* meeting reminders */}
      {due.length > 0 && !call && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[65] space-y-2 w-[92vw] max-w-md">
          {due.slice(0, 2).map((m) => (
            <div key={m.id} data-testid="meeting-banner" className="bg-white border border-indigo-200 shadow-lg rounded-xl p-3 flex items-center gap-3">
              <Users size={18} className="text-indigo-900 shrink-0" />
              <div className="flex-1 min-w-0"><div className="text-sm font-semibold truncate">{m.title}</div><div className="text-xs text-stone-500">{meetingState(m) === "live" ? "Happening now" : "Starts in a few minutes"}</div></div>
              <Btn onClick={() => joinMeeting(m)}>Join</Btn>
              <button className="text-xs text-stone-400" onClick={() => { dismissed.current.add(`m${m.id}`); setTick((x) => x + 1); }}>Hide</button>
            </div>
          ))}
        </div>
      )}

      {/* incoming call */}
      {ringing.length > 0 && !call && (
        <div className="fixed inset-x-0 top-4 z-[80] flex flex-col items-center gap-2 px-3">
          {ringing.map((r) => (
            <div key={r.inv.id} data-testid="incoming-call" className="bg-stone-900 text-white rounded-2xl shadow-2xl p-4 w-full max-w-sm flex items-center gap-3">
              <Avatar name={personName(people[r.call.started_by])} size={44} />
              <div className="flex-1 min-w-0">
                <div className="font-semibold truncate">{personName(people[r.call.started_by])}</div>
                <div className="text-xs text-stone-300 truncate">{r.call.media === "video" ? "Video" : "Voice"} call{r.title ? ` · ${r.title}` : ""}</div>
              </div>
              <button data-testid="call-decline" onClick={() => decline(r)} className="w-10 h-10 rounded-full bg-rose-600 flex items-center justify-center" title="Decline"><PhoneOff size={18} /></button>
              <button data-testid="call-accept" onClick={() => accept(r)} className="w-10 h-10 rounded-full bg-green-600 flex items-center justify-center" title="Accept"><Phone size={18} /></button>
            </div>
          ))}
        </div>
      )}

      {/* the call itself: stays up while you move around the app */}
      {call && (
        <div data-testid="call-overlay" className={call.minimized ? "fixed right-3 bottom-20 lg:bottom-4 z-[85] bg-stone-900 text-white rounded-2xl shadow-2xl px-3 py-2 flex items-center gap-3" : "fixed inset-0 z-[85] bg-stone-950 text-white flex flex-col"}>
          {call.minimized ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse" />
              <span className="text-sm max-w-[40vw] truncate">{call.title || "Call"} · {st.peers.length + 1}</span>
              <button onClick={() => setCall((c) => ({ ...c, minimized: false }))} className="p-1" title="Open call"><Maximize2 size={16} /></button>
              <button onClick={() => leaveCall(call.callId)} className="bg-rose-600 rounded-full w-8 h-8 flex items-center justify-center" title="Leave"><PhoneOff size={15} /></button>
              <div className="hidden">{st.peers.map((p) => <Tile key={p.id} stream={p.stream} name={p.name} />)}</div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold truncate" data-testid="call-title">{call.title || "Call"}</div>
                  <div className="text-xs text-stone-400">{st.status === "connecting" ? "Connecting…" : `${st.peers.length + 1} in call`}{st.error ? ` · ${st.error}` : ""}</div>
                </div>
                <button onClick={() => setCall((c) => ({ ...c, minimized: true }))} className="p-2 rounded-lg hover:bg-white/10" title="Minimise (keep the call and use the app)"><Minimize2 size={18} /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-3">
                <div className={`grid gap-3 ${st.peers.length === 0 ? "grid-cols-1 max-w-md mx-auto" : st.peers.length < 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 lg:grid-cols-3"}`}>
                  <Tile stream={st.local} name="You" local off={st.camOff} />
                  {st.peers.map((p) => <Tile key={p.id} stream={p.stream} name={p.name} />)}
                </div>
                {st.peers.length === 0 && st.status === "live" && <p className="text-center text-sm text-stone-400 mt-4">Waiting for others to join…</p>}
              </div>
              <div className="flex items-center justify-center gap-3 py-4 pb-6">
                <button data-testid="call-mute" onClick={() => mgr.current?.setMuted(!st.muted)} className={`w-12 h-12 rounded-full flex items-center justify-center ${st.muted ? "bg-white text-stone-900" : "bg-white/15"}`} title={st.muted ? "Unmute" : "Mute"}>{st.muted ? <MicOff size={20} /> : <Mic size={20} />}</button>
                {call.media === "video" && <button data-testid="call-cam" onClick={() => mgr.current?.setCamOff(!st.camOff)} disabled={!st.hasVideo} className={`w-12 h-12 rounded-full flex items-center justify-center disabled:opacity-40 ${st.camOff ? "bg-white text-stone-900" : "bg-white/15"}`} title="Camera">{st.camOff ? <VideoOff size={20} /> : <Video size={20} />}</button>}
                {call.callId && <button data-testid="call-add" onClick={() => setAddOpen(true)} className="w-12 h-12 rounded-full bg-white/15 flex items-center justify-center" title="Add people to this call"><UserPlus size={20} /></button>}
                <button data-testid="call-leave" onClick={() => leaveCall(call.callId)} className="w-14 h-12 rounded-full bg-rose-600 flex items-center justify-center" title="Leave"><PhoneOff size={20} /></button>
              </div>
            </>
          )}
        </div>
      )}
      {addOpen && call?.callId && <AddToCall people={inviteList} online={online} inCount={st.peers.length + 1} callId={call.callId} onClose={() => setAddOpen(false)} />}
    </Ctx.Provider>
  );
}

function AddToCall({ people, online, inCount, callId, onClose }) {
  const [sel, setSel] = useState([]); const [q, setQ] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const list = people.filter((p) => personName(p).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (online.has(b.id) - online.has(a.id)) || personName(a).localeCompare(personName(b)));
  const go = async () => {
    setBusy(true);
    const { error } = await supabase.rpc("chat_invite_to_call", { p_call: callId, p_users: sel });
    setBusy(false);
    if (error) setErr(error.message); else onClose();
  };
  const tooMany = inCount + sel.length > MAX_CALL_PEOPLE;
  return (
    <Modal title="Add people to the call" onClose={onClose}>
      <input className={`${inputCls} mb-3`} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-lg">
        {list.map((p) => (
          <label key={p.id} className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-stone-50">
            <input type="checkbox" checked={sel.includes(p.id)} onChange={() => setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />
            <Avatar name={personName(p)} on={online.has(p.id)} size={30} />
            <span className="text-sm flex-1">{personName(p)}</span>
            <span className="text-xs text-stone-400">{online.has(p.id) ? "Online" : "Offline"}</span>
          </label>
        ))}
      </div>
      {tooMany && <p className="text-xs text-amber-700 mt-2">Calls work best with up to {MAX_CALL_PEOPLE} people. For a bigger group, schedule a meeting instead.</p>}
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={!sel.length || busy} onClick={go}>Ring {sel.length || ""}</Btn></div>
    </Modal>
  );
}
