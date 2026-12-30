export const initials = (n) => (n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
export const personName = (p) => p?.name || p?.email?.split("@")[0] || "Unknown";

export function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso), n = new Date();
  const same = d.toDateString() === n.toDateString();
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (same) return t;
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return `${d.toLocaleDateString([], { day: "2-digit", month: "short" })} ${t}`;
}
export const fmtDateTime = (iso) => iso ? new Date(iso).toLocaleString([], { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

// a room's display name: the group name, or the other person's name for a direct chat
export function roomTitle(room, members, people, myId) {
  if (room.kind === "group") return room.name || (members || []).filter((m) => m.user_id !== myId).map((m) => personName(people[m.user_id])).slice(0, 3).join(", ") || "Group";
  const other = (members || []).find((m) => m.user_id !== myId);
  return personName(people[other?.user_id]);
}

// meeting window: can be joined from 10 minutes before the start until 30 minutes after the end
export function meetingState(m, now = Date.now()) {
  const s = new Date(m.starts_at).getTime(), e = s + m.duration_min * 60000;
  if (m.cancelled) return "cancelled";
  if (now < s - 10 * 60000) return "upcoming";
  if (now <= e + 30 * 60000) return now < s ? "soon" : "live";
  return "past";
}
