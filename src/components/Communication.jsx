import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, Users, CalendarClock, Phone, Video, UserPlus, Send, Plus, ArrowLeft, Bell, X, Trash2, Search } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, Modal, Field, inputCls } from "./ui";
import { useComm, Avatar, Dot } from "./CommProvider";
import { personName, roomTitle, fmtTime, fmtDateTime, meetingState } from "../lib/comm";

const isAdminRole = (p) => p?.role === "admin";

export default function Communication({ profile }) {
  const comm = useComm();
  const [tab, setTab] = useState("chats");
  const [openRoom, setOpenRoom] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [last, setLast] = useState({});
  const [loading, setLoading] = useState(true);
  const [newGroup, setNewGroup] = useState(false);
  const [err, setErr] = useState("");
  const me = profile?.id;
  const people = comm?.people || {};

  const loadRooms = useCallback(async () => {
    const { data, error } = await supabase.from("chat_rooms").select("*, chat_members(user_id,is_admin)").order("last_message_at", { ascending: false });
    if (error) setErr(error.message); else setRooms(data || []);
    const { data: ms } = await supabase.from("chat_messages").select("room_id,body,kind,created_at,sender_id").order("created_at", { ascending: false }).limit(300);
    const o = {}; (ms || []).forEach((m) => { if (!o[m.room_id]) o[m.room_id] = m; }); setLast(o);
    setLoading(false);
  }, []);
  useEffect(() => {
    loadRooms();
    const ch = supabase.channel(`chat-rooms-${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, loadRooms)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_members" }, loadRooms).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [loadRooms, me]);

  const openDirect = async (uid) => {
    const { data, error } = await supabase.rpc("chat_create_room", { p_kind: "direct", p_name: null, p_members: [uid] });
    if (error) { setErr(error.message); return null; }
    await loadRooms(); setTab("chats"); setOpenRoom(data); return data;
  };
  const room = rooms.find((r) => r.id === openRoom);

  if (!comm) return <Card className="p-6 text-sm text-stone-500">Communication is loading…</Card>;

  return (
    <div data-testid="communication" className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-stone-900">Communication</h1>
        <p className="text-sm text-stone-500">Chat with one person or a group, call, and schedule meetings. Green dot = logged in now.</p>
      </div>
      {err && <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2" onClick={() => setErr("")}>{err}</div>}
      <div className="flex gap-1 border-b border-stone-200">
        {[["chats", "Chats", MessageSquare], ["people", "People", Users], ["meetings", "Meetings", CalendarClock]].map(([id, label, Icon]) => (
          <button key={id} data-testid={`ctab-${id}`} onClick={() => setTab(id)} className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px ${tab === id ? "border-indigo-900 text-indigo-900" : "border-transparent text-stone-500"}`}>
            <Icon size={16} />{label}
            {id === "chats" && comm.totalUnread > 0 && <span className="bg-rose-500 text-white rounded-full text-[11px] px-1.5">{comm.totalUnread}</span>}
            {id === "people" && <span className="text-xs text-stone-400 flex items-center gap-1"><Dot on />{comm.online.size}</span>}
          </button>
        ))}
      </div>

      {tab === "chats" && (
        <div className="grid lg:grid-cols-[320px_1fr] gap-4">
          <Card className={`p-0 overflow-hidden ${openRoom ? "hidden lg:block" : ""}`}>
            <div className="flex items-center justify-between px-3 py-2 border-b border-stone-200">
              <span className="text-sm font-semibold">Chats</span>
              <Btn data-testid="new-group" onClick={() => setNewGroup(true)}><Plus size={14} />New group</Btn>
            </div>
            <div className="max-h-[70vh] overflow-y-auto divide-y divide-stone-100" data-testid="room-list">
              {loading && <p className="p-4 text-sm text-stone-400">Loading…</p>}
              {!loading && !rooms.length && <p className="p-4 text-sm text-stone-500">No chats yet. Open the People tab to message someone, or start a group.</p>}
              {rooms.map((r) => {
                const title = roomTitle(r, r.chat_members, people, me);
                const other = r.kind === "direct" ? r.chat_members.find((m) => m.user_id !== me)?.user_id : null;
                const l = last[r.id]; const u = comm.unread[r.id] || 0;
                return (
                  <button key={r.id} data-testid="room-item" onClick={() => setOpenRoom(r.id)} className={`w-full text-left flex items-center gap-3 px-3 py-3 hover:bg-stone-50 ${openRoom === r.id ? "bg-indigo-50" : ""}`}>
                    {r.kind === "direct" ? <Avatar name={title} on={comm.online.has(other)} /> : <span className="w-9 h-9 rounded-full bg-stone-200 flex items-center justify-center shrink-0"><Users size={16} /></span>}
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium truncate">{title}</span><span className="text-[11px] text-stone-400 shrink-0">{l ? fmtTime(l.created_at) : ""}</span></span>
                      <span className="block text-xs text-stone-500 truncate">{l ? (l.kind === "call" ? `📞 ${l.body}` : `${l.sender_id === me ? "You: " : ""}${l.body}`) : "No messages yet"}</span>
                    </span>
                    {u > 0 && <span className="bg-rose-500 text-white rounded-full text-[11px] min-w-[18px] h-[18px] px-1 flex items-center justify-center">{u}</span>}
                  </button>
                );
              })}
            </div>
          </Card>
          <div className={openRoom ? "" : "hidden lg:block"}>
            {room ? <Conversation key={room.id} room={room} me={me} comm={comm} people={people} profile={profile} onBack={() => setOpenRoom(null)} reload={loadRooms} onOpenRoom={setOpenRoom} />
              : <Card className="p-10 text-center text-sm text-stone-400 hidden lg:block">Pick a chat, or message someone from People.</Card>}
          </div>
        </div>
      )}

      {tab === "people" && <People me={me} comm={comm} people={people} onChat={openDirect} onCall={async (uid, media) => { const rid = await openDirect(uid); if (rid) comm.startCall(rid, media, personName(people[uid])); }} />}
      {tab === "meetings" && <Meetings me={me} comm={comm} people={people} profile={profile} />}
      {newGroup && <NewGroup people={people} me={me} comm={comm} onClose={() => setNewGroup(false)} onDone={async (id) => { setNewGroup(false); await loadRooms(); setOpenRoom(id); }} />}
    </div>
  );
}

function PickPeople({ people, comm, me, sel, setSel, exclude = [] }) {
  const [q, setQ] = useState("");
  const list = Object.values(people).filter((p) => p.id !== me && !exclude.includes(p.id) && personName(p).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (comm.online.has(b.id) - comm.online.has(a.id)) || personName(a).localeCompare(personName(b)));
  return (
    <div>
      <input className={`${inputCls} mb-2`} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-60 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-lg">
        {list.map((p) => (
          <label key={p.id} className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-stone-50" data-testid="pick-person">
            <input type="checkbox" checked={sel.includes(p.id)} onChange={() => setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />
            <Avatar name={personName(p)} on={comm.online.has(p.id)} size={28} />
            <span className="text-sm flex-1">{personName(p)}</span>
            <span className="text-xs text-stone-400">{p.role}</span>
          </label>
        ))}
        {!list.length && <p className="p-3 text-sm text-stone-400">Nobody found.</p>}
      </div>
    </div>
  );
}

function NewGroup({ people, me, comm, onClose, onDone, base = [], title = "New group chat" }) {
  const [name, setName] = useState(""); const [sel, setSel] = useState(base); const [err, setErr] = useState("");
  const go = async () => {
    const { data, error } = await supabase.rpc("chat_create_room", { p_kind: "group", p_name: name, p_members: sel });
    if (error) setErr(error.message); else onDone(data);
  };
  return (
    <Modal title={title} onClose={onClose}>
      <Field label="Group name"><input className={inputCls} data-testid="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cutting team" /></Field>
      <PickPeople people={people} comm={comm} me={me} sel={sel} setSel={setSel} />
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn data-testid="group-create" disabled={!sel.length} onClick={go}>Create ({sel.length + 1})</Btn></div>
    </Modal>
  );
}

function People({ me, comm, people, onChat, onCall }) {
  const [q, setQ] = useState("");
  const list = Object.values(people).filter((p) => p.id !== me && personName(p).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (comm.online.has(b.id) - comm.online.has(a.id)) || personName(a).localeCompare(personName(b)));
  const on = list.filter((p) => comm.online.has(p.id)).length;
  return (
    <Card className="p-0 overflow-hidden">
      <div className="p-3 border-b border-stone-200 flex items-center gap-3">
        <div className="relative flex-1"><Search size={14} className="absolute left-3 top-3 text-stone-400" /><input className={`${inputCls} pl-8`} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <span className="text-xs text-stone-500 whitespace-nowrap flex items-center gap-1"><Dot on />{on} online</span>
      </div>
      <div className="divide-y divide-stone-100" data-testid="people-list">
        {list.map((p) => (
          <div key={p.id} className="flex items-center gap-3 px-3 py-2.5" data-testid="person-row" data-online={comm.online.has(p.id) ? "1" : "0"}>
            <Avatar name={personName(p)} on={comm.online.has(p.id)} />
            <div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{personName(p)}</div><div className="text-xs text-stone-500">{p.role} · {comm.online.has(p.id) ? <span className="text-green-700">Online</span> : "Offline"}</div></div>
            <button title="Message" data-testid="person-chat" onClick={() => onChat(p.id)} className="p-2 rounded-lg hover:bg-stone-100 text-stone-600"><MessageSquare size={17} /></button>
            <button title="Voice call" data-testid="person-voice" disabled={comm.inCall} onClick={() => onCall(p.id, "audio")} className="p-2 rounded-lg hover:bg-stone-100 text-stone-600 disabled:opacity-40"><Phone size={17} /></button>
            <button title="Video call" data-testid="person-video" disabled={comm.inCall} onClick={() => onCall(p.id, "video")} className="p-2 rounded-lg hover:bg-stone-100 text-stone-600 disabled:opacity-40"><Video size={17} /></button>
          </div>
        ))}
        {!list.length && <p className="p-4 text-sm text-stone-400">Nobody found.</p>}
      </div>
    </Card>
  );
}

function Conversation({ room, me, comm, people, profile, onBack, reload, onOpenRoom }) {
  const [msgs, setMsgs] = useState([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const [members, setMembers] = useState(false); const [adding, setAdding] = useState(false); const [err, setErr] = useState("");
  const end = useRef(null);
  const mem = room.chat_members || [];
  const title = roomTitle(room, mem, people, me);
  const iAmAdmin = room.kind === "group" && (mem.find((m) => m.user_id === me)?.is_admin || isAdminRole(profile));
  const other = room.kind === "direct" ? mem.find((m) => m.user_id !== me)?.user_id : null;

  const load = useCallback(async () => {
    const { data } = await supabase.from("chat_messages").select("*").eq("room_id", room.id).order("created_at", { ascending: false }).limit(200);
    setMsgs((data || []).slice().reverse());
    await supabase.rpc("chat_mark_read", { p_room: room.id }); comm.loadUnread();
  }, [room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
    const ch = supabase.channel(`chat-room-${room.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `room_id=eq.${room.id}` }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load, room.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  const send = async () => {
    const body = text.trim(); if (!body || busy) return;
    setBusy(true); setText("");
    const { error } = await supabase.from("chat_messages").insert({ room_id: room.id, sender_id: me, body });
    setBusy(false);
    if (error) { setErr(error.message); setText(body); } else load();
  };

  return (
    <Card className="p-0 flex flex-col h-[70vh] min-h-[420px]" data-testid="conversation">
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-stone-200">
        <button className="lg:hidden p-1" onClick={onBack} aria-label="Back"><ArrowLeft size={18} /></button>
        {room.kind === "direct" ? <Avatar name={title} on={comm.online.has(other)} size={34} /> : <span className="w-9 h-9 rounded-full bg-stone-200 flex items-center justify-center"><Users size={16} /></span>}
        <button className="flex-1 min-w-0 text-left" onClick={() => room.kind === "group" && setMembers(true)}>
          <div className="text-sm font-semibold truncate" data-testid="conv-title">{title}</div>
          <div className="text-xs text-stone-500 truncate">{room.kind === "group" ? `${mem.length} members · ${mem.filter((m) => comm.online.has(m.user_id)).length} online` : comm.online.has(other) ? "Online" : "Offline"}</div>
        </button>
        <button title="Add people" data-testid="conv-add" onClick={() => (room.kind === "group" ? (iAmAdmin ? setAdding(true) : setErr("Only a group admin can add people.")) : setAdding(true))} className="p-2 rounded-lg hover:bg-stone-100"><UserPlus size={18} /></button>
        <button title="Voice call" data-testid="conv-voice" disabled={comm.inCall} onClick={() => comm.startCall(room.id, "audio", title)} className="p-2 rounded-lg hover:bg-stone-100 disabled:opacity-40"><Phone size={18} /></button>
        <button title="Video call" data-testid="conv-video" disabled={comm.inCall} onClick={() => comm.startCall(room.id, "video", title)} className="p-2 rounded-lg hover:bg-stone-100 disabled:opacity-40"><Video size={18} /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-stone-50" data-testid="messages">
        {msgs.map((m) => m.kind === "call" || m.kind === "system" ? (
          <div key={m.id} className="text-center text-xs text-stone-400">{m.kind === "call" ? "📞 " : ""}{personName(people[m.sender_id])} · {m.body} · {fmtTime(m.created_at)}</div>
        ) : (
          <div key={m.id} className={`flex ${m.sender_id === me ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.sender_id === me ? "bg-indigo-900 text-white" : "bg-white border border-stone-200"}`} data-testid="msg">
              {room.kind === "group" && m.sender_id !== me && <div className="text-[11px] font-semibold text-indigo-800 mb-0.5">{personName(people[m.sender_id])}</div>}
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              <div className={`text-[10px] mt-0.5 text-right ${m.sender_id === me ? "text-indigo-200" : "text-stone-400"}`}>{fmtTime(m.created_at)}</div>
            </div>
          </div>
        ))}
        {!msgs.length && <p className="text-center text-sm text-stone-400 py-8">Say hello 👋</p>}
        <div ref={end} />
      </div>
      {err && <div className="px-3 py-1 text-xs text-rose-600" onClick={() => setErr("")}>{err}</div>}
      <form className="flex gap-2 p-3 border-t border-stone-200" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input data-testid="msg-input" className={inputCls} placeholder="Type a message" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
        <Btn type="submit" data-testid="msg-send" disabled={!text.trim() || busy}><Send size={15} /></Btn>
      </form>

      {members && (
        <Modal title={room.name || "Group"} onClose={() => setMembers(false)}>
          {iAmAdmin && <RenameRow room={room} reload={reload} />}
          <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg">
            {mem.map((m) => (
              <div key={m.user_id} className="flex items-center gap-3 px-3 py-2" data-testid="member-row">
                <Avatar name={personName(people[m.user_id])} on={comm.online.has(m.user_id)} size={28} />
                <span className="text-sm flex-1">{personName(people[m.user_id])}{m.is_admin && <span className="text-xs text-stone-400"> · admin</span>}</span>
                {(iAmAdmin || m.user_id === me) && <button className="text-stone-400 hover:text-rose-600" title={m.user_id === me ? "Leave group" : "Remove"} onClick={async () => { await supabase.rpc("chat_remove_member", { p_room: room.id, p_user: m.user_id }); await reload(); if (m.user_id === me) onOpenRoom(null); }}><Trash2 size={15} /></button>}
              </div>
            ))}
          </div>
          {iAmAdmin && <Btn className="mt-3" onClick={() => { setMembers(false); setAdding(true); }}><UserPlus size={14} />Add people</Btn>}
        </Modal>
      )}
      {adding && room.kind === "group" && <AddMembers room={room} people={people} comm={comm} me={me} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await reload(); }} />}
      {adding && room.kind === "direct" && <NewGroup title="Add people (makes a new group)" base={[other]} people={people} me={me} comm={comm} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); reload().then(() => onOpenRoom(id)); }} />}
    </Card>
  );
}

function RenameRow({ room, reload }) {
  const [n, setN] = useState(room.name || "");
  return (
    <div className="flex gap-2 mb-3"><input className={inputCls} value={n} onChange={(e) => setN(e.target.value)} placeholder="Group name" />
      <Btn onClick={async () => { await supabase.rpc("chat_rename_room", { p_room: room.id, p_name: n }); reload(); }}>Rename</Btn></div>
  );
}

function AddMembers({ room, people, comm, me, onClose, onDone }) {
  const [sel, setSel] = useState([]); const [err, setErr] = useState("");
  const go = async () => { const { error } = await supabase.rpc("chat_add_members", { p_room: room.id, p_members: sel }); if (error) setErr(error.message); else onDone(); };
  return (
    <Modal title="Add people to this group" onClose={onClose}>
      <PickPeople people={people} comm={comm} me={me} sel={sel} setSel={setSel} exclude={room.chat_members.map((m) => m.user_id)} />
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn data-testid="add-members-go" disabled={!sel.length} onClick={go}>Add {sel.length || ""}</Btn></div>
    </Modal>
  );
}

function Meetings({ me, comm, people, profile }) {
  const [list, setList] = useState([]); const [att, setAtt] = useState({}); const [open, setOpen] = useState(false); const [showPast, setShowPast] = useState(false);
  const [, tick] = useState(0);
  const load = useCallback(async () => {
    const { data } = await supabase.from("chat_meetings").select("*").eq("cancelled", false).order("starts_at", { ascending: true }).limit(200);
    setList(data || []);
    const { data: a } = await supabase.from("chat_meeting_attendees").select("meeting_id,user_id");
    const o = {}; (a || []).forEach((r) => (o[r.meeting_id] ||= []).push(r.user_id)); setAtt(o);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel(`meet-list-${me}`).on("postgres_changes", { event: "*", schema: "public", table: "chat_meetings" }, load).subscribe();
    const t = setInterval(() => tick((x) => x + 1), 20000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load, me]);
  const upcoming = list.filter((m) => meetingState(m) !== "past");
  const past = list.filter((m) => meetingState(m) === "past").reverse();
  const canNotify = typeof Notification !== "undefined" && Notification.permission === "default";
  const Row = ({ m }) => {
    const s = meetingState(m);
    return (
      <div className="flex items-center gap-3 px-4 py-3" data-testid="meeting-row" data-state={s}>
        <span className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${s === "live" ? "bg-green-100 text-green-700" : "bg-indigo-50 text-indigo-900"}`}>{m.media === "video" ? <Video size={18} /> : <Phone size={18} />}</span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">{m.title}{s === "live" && <span className="ml-2 text-[11px] bg-green-600 text-white rounded px-1.5 py-0.5">LIVE</span>}</div>
          <div className="text-xs text-stone-500">{fmtDateTime(m.starts_at)} · {m.duration_min} min · {m.everyone ? "Everyone" : `${(att[m.id] || []).length} invited`} · by {personName(people[m.created_by])}</div>
          {m.notes && <div className="text-xs text-stone-400 truncate">{m.notes}</div>}
        </div>
        {s !== "past" && <Btn data-testid="meeting-join" disabled={s === "upcoming" || comm.inCall} onClick={() => comm.joinMeeting(m)}>{s === "upcoming" ? "Not yet" : "Join"}</Btn>}
        {(m.created_by === me || isAdminRole(profile)) && s !== "past" && <button className="text-stone-400 hover:text-rose-600 p-1" title="Cancel meeting" onClick={async () => { await supabase.rpc("chat_cancel_meeting", { p_meeting: m.id }); load(); }}><X size={16} /></button>}
      </div>
    );
  };
  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-stone-200">
        <div className="text-sm font-semibold">Meetings</div>
        <div className="flex gap-2">
          {canNotify && <Btn variant="ghost" onClick={() => Notification.requestPermission().then(() => tick((x) => x + 1))}><Bell size={14} />Alerts</Btn>}
          <Btn data-testid="schedule-meeting" onClick={() => setOpen(true)}><Plus size={14} />Schedule</Btn>
        </div>
      </div>
      <div className="divide-y divide-stone-100" data-testid="meeting-list">
        {upcoming.map((m) => <Row key={m.id} m={m} />)}
        {!upcoming.length && <p className="p-4 text-sm text-stone-500">No upcoming meetings. Join opens 10 minutes before the start time.</p>}
      </div>
      {past.length > 0 && <button className="w-full text-xs text-stone-500 py-2 border-t border-stone-100" onClick={() => setShowPast((v) => !v)}>{showPast ? "Hide" : "Show"} past meetings ({past.length})</button>}
      {showPast && <div className="divide-y divide-stone-100 opacity-70">{past.slice(0, 20).map((m) => <Row key={m.id} m={m} />)}</div>}
      {open && <ScheduleModal people={people} me={me} comm={comm} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />}
    </Card>
  );
}

function ScheduleModal({ people, me, comm, onClose, onDone }) {
  const soon = new Date(Date.now() + 3600000); soon.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  const [f, setF] = useState({ title: "", notes: "", date: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`, time: `${pad(soon.getHours())}:00`, dur: 30, media: "video", everyone: true });
  const [sel, setSel] = useState([]); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const go = async () => {
    const starts = new Date(`${f.date}T${f.time}`);
    if (!f.title.trim()) return setErr("Give the meeting a title.");
    if (isNaN(starts)) return setErr("Pick a valid date and time.");
    setBusy(true);
    const { error } = await supabase.rpc("chat_schedule_meeting", { p_title: f.title, p_notes: f.notes, p_starts: starts.toISOString(), p_duration: Number(f.dur), p_media: f.media, p_everyone: f.everyone, p_attendees: f.everyone ? [] : sel });
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  return (
    <Modal title="Schedule a meeting" onClose={onClose}>
      <Field label="Title"><input data-testid="mt-title" className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Weekly production review" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date"><input data-testid="mt-date" type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Time"><input data-testid="mt-time" type="time" className={inputCls} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        <Field label="Duration (minutes)"><input type="number" min={5} max={480} className={inputCls} value={f.dur} onChange={(e) => setF({ ...f, dur: e.target.value })} /></Field>
        <Field label="Type"><select className={inputCls} value={f.media} onChange={(e) => setF({ ...f, media: e.target.value })}><option value="video">Video meeting</option><option value="audio">Voice meeting</option></select></Field>
      </div>
      <Field label="Notes (optional)"><textarea className={inputCls} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" data-testid="mt-everyone" checked={f.everyone} onChange={(e) => setF({ ...f, everyone: e.target.checked })} />Everyone in T&amp;P can join</label>
      {!f.everyone && <PickPeople people={people} comm={comm} me={me} sel={sel} setSel={setSel} />}
      <p className="text-xs text-stone-500 mt-2">Meetings work best with up to 6 people on screen at once.</p>
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn data-testid="mt-save" disabled={busy} onClick={go}>Schedule</Btn></div>
    </Modal>
  );
}
