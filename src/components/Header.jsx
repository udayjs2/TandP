import { useEffect, useState } from "react";
import { Loader2, Bell, BellOff, Menu, X, Search, MoreHorizontal, LogOut, Mic } from "lucide-react";
import { pushSupported, pushConfigured, pushState, enablePush, disablePush } from "../lib/push";
import { ROLE_LABELS } from "../lib/helpers";
import { speechSupported } from "../lib/voice";

function PushBell({ profile }) {
  const [st, setSt] = useState("off");
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setSt); }, []);
  if (!["admin", "gm", "pm", "hr", "tl"].includes(profile?.role) || !pushSupported() || !pushConfigured()) return null;
  const toggle = async () => {
    setBusy(true);
    try {
      if (st === "on") { await disablePush(); setSt("off"); }
      else { await enablePush(profile.id); setSt("on"); }
    } catch (e) { alert(e.message); setSt(await pushState()); }
    setBusy(false);
  };
  const on = st === "on";
  return (
    <button onClick={toggle} disabled={busy || st === "blocked"} title={st === "blocked" ? "Notifications are blocked in this browser" : on ? "Push notifications are on for this device — click to turn off" : "Turn on alerts on this device: material received, attendance, work and hourly output reminders"}
      aria-label="Push notifications" className={`flex items-center gap-1 rounded-full px-2 py-1 ${on ? "bg-emerald-500/20 text-emerald-200" : "hover:text-white"}`}>
      {on ? <Bell size={14} /> : <BellOff size={14} />}<span className="hidden sm:inline">{on ? "Alerts on" : "Alerts off"}</span>
    </button>
  );
}


const NAVY = "#2f3f87";

// the left menu: every module the signed-in person can open (nothing is hidden behind other screens)
export function Sidebar({ tabs, tab, setTab, open, onClose, profile, onLogout }) {
  const list = (
    <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5" aria-label="Main menu">
      {tabs.map((t) => {
        const Icon = t.icon; const active = tab === t.id;
        return (
          <button key={t.id} onClick={() => { setTab(t.id); onClose?.(); }} aria-current={active ? "page" : undefined}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-left transition-colors ${active ? "bg-white/15 text-white font-medium" : "text-indigo-100/80 hover:bg-white/10 hover:text-white"}`}>
            <Icon size={16} strokeWidth={1.75} className="shrink-0" /><span className="truncate">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
  const brand = (
    <div className="flex items-center gap-2 px-4 pt-4 pb-3">
      <img src="/logo-mark-white.png" alt="T&P Textiles" className="h-7 w-auto" />
      <div className="text-[11px] text-indigo-200 leading-tight">Girls &amp; Women's Wear<br />Workshop management</div>
    </div>
  );
  const foot = (
    <div className="px-4 py-3 border-t border-white/10 text-xs text-indigo-100">
      <div className="truncate text-white">{profile?.name}</div>
      <div className="text-indigo-300 mb-1.5">{ROLE_LABELS[profile?.role] || "Staff"}</div>
      <button onClick={onLogout} className="flex items-center gap-1.5 text-indigo-200 hover:text-white"><LogOut size={13} /> Log out</button>
    </div>
  );
  return (
    <>
      <aside className="hidden lg:flex flex-col w-56 shrink-0 h-screen sticky top-0" style={{ background: NAVY }}>{brand}{list}{foot}</aside>
      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
          <aside className="relative w-64 max-w-[80vw] h-full flex flex-col" style={{ background: NAVY }}>
            <button onClick={onClose} aria-label="Close menu" className="absolute top-3 right-3 text-indigo-200"><X size={18} /></button>
            {brand}{list}{foot}
          </aside>
        </div>
      )}
    </>
  );
}

// the thin bar above every page: menu button (phones), search / ask, alerts bell
export default function Header({ profile, saving, onMenu, onSearch, onVoice }) {
  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-stone-200">
      <div className="flex items-center gap-2 px-4 sm:px-6 lg:px-8 h-12">
        <button onClick={onMenu} aria-label="Open menu" className="lg:hidden -ml-1 p-1.5 text-stone-700"><Menu size={20} /></button>
        <button onClick={onSearch} className="flex-1 max-w-xl flex items-center gap-2 border border-stone-300 rounded-xl px-3 py-1.5 text-sm text-stone-500 hover:border-stone-400 bg-white text-left">
          <Search size={15} className="text-[#2f3f87] shrink-0" /><span className="truncate">Search or ask: "who is absent today"</span><kbd className="hidden sm:inline ml-auto text-[11px] border border-stone-300 rounded px-1.5">Ctrl K</kbd>
        </button>
        {speechSupported() && <button onClick={onVoice} aria-label="Voice search" title="Speak a command, e.g. open pending approvals" className="p-2 rounded-full text-[#2f3f87] hover:bg-indigo-50"><Mic size={18} /></button>}
        <div className="ml-auto flex items-center gap-3 text-xs text-stone-600">
          {saving && <span className="flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> saving</span>}
          <div className="[&_button]:text-stone-600 [&_button:hover]:text-stone-900"><PushBell profile={profile} /></div>
        </div>
      </div>
    </header>
  );
}

// phones: the four most used modules and "More" (opens the full menu)
export function BottomNav({ tabs, tab, setTab, onMore }) {
  const main = tabs.filter((t) => t.id !== "floor-display").slice(0, 4);
  return (
    <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-stone-200 flex" aria-label="Quick menu">
      {main.map((t) => { const Icon = t.icon; const active = tab === t.id; return (
        <button key={t.id} onClick={() => setTab(t.id)} className={`flex-1 flex flex-col items-center gap-0.5 py-2 text-[10px] ${active ? "text-[#2f3f87] font-medium" : "text-stone-500"}`}>
          <Icon size={18} strokeWidth={1.75} /><span className="truncate max-w-[70px]">{t.label.split(" ")[0]}</span>
        </button>); })}
      <button onClick={onMore} className="flex-1 flex flex-col items-center gap-0.5 py-2 text-[10px] text-stone-500"><MoreHorizontal size={18} /><span>More</span></button>
    </nav>
  );
}
