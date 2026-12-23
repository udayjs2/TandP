import SubIcon from "./SubIcon";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Loader2, Bell, BellOff, Menu, X, Search, MoreHorizontal, LogOut, Mic, ChevronRight, ChevronDown, Star } from "lucide-react";
import { pushSupported, pushConfigured, pushState, enablePush, disablePush } from "../lib/push";
import { ROLE_LABELS } from "../lib/helpers";
import { speechSupported } from "../lib/voice";
import { groupsFor } from "../lib/homeCatalog";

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
// The screens of one module, grouped. Picking one opens it and closes the pane.
function SubScreens({ m, groups, pick, favs }) {
  const star = (sub) => favs ? (
    <button type="button" onClick={(e) => { e.stopPropagation(); favs.toggle(m.id, sub).then((r) => r?.error && alert(r.error)); }} aria-label={favs.has(m.id, sub) ? "Remove from favourites" : "Add to favourites"} aria-pressed={favs.has(m.id, sub)} title={favs.has(m.id, sub) ? "Remove from favourites" : "Add to favourites"} data-testid="fav-star" className="shrink-0 p-1 rounded hover:bg-white/10">
      <Star size={14} className={favs.has(m.id, sub) ? "text-amber-300" : "text-indigo-300"} fill={favs.has(m.id, sub) ? "currentColor" : "none"} />
    </button>) : null;
  return (
    <div className="space-y-4" data-testid="sidebar-subpane">
      <div className="flex items-center justify-between gap-2"><button type="button" onClick={() => pick(m.id, "")} className="flex items-center gap-1 text-[15px] font-semibold text-white hover:underline text-left" data-testid="sub-open-module">Open {m.label} <ChevronRight size={14} className="text-sky-300" /></button>{star("")}</div>
      {groups.map((g) => (
        <div key={g.heading}>
          <div className="text-[13px] font-semibold text-white mb-1">{g.heading}</div>
          <ul className="space-y-0.5">
            {g.items.map((i) => <li key={i.id} className="flex items-center -mx-2 hover:bg-white/10 rounded"><button type="button" onClick={() => pick(m.id, i.id)} className="flex-1 text-left text-[13px] text-sky-200 hover:text-white px-2 py-1 flex items-center gap-2" data-testid="sub-link"><SubIcon label={i.label} size={22} />{i.label}</button>{star(i.id)}</li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function Sidebar({ hideDesktop, tabs, tab, setTab, go, subIds = {}, favs, open, onClose, profile, onLogout }) {
  const [flyout, setFlyout] = useState(null); // module whose screens are showing in the second pane
  const wrap = useRef(null);
  const groupsOf = (id) => groupsFor(id, profile?.role, subIds[id]);
  useEffect(() => {
    if (!flyout) return;
    const out = (e) => { if (wrap.current && wrap.current.offsetParent !== null && !wrap.current.contains(e.target)) setFlyout(null); };
    const esc = (e) => { if (e.key === "Escape") setFlyout(null); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [flyout]);
  const pick = (id, sub) => { setFlyout(null); (go || ((t) => setTab(t)))(id, sub); onClose?.(); };
  const clickModule = (t, mobile) => {
    if (!groupsOf(t.id).length) { setFlyout(null); setTab(t.id); onClose?.(); return; }
    setFlyout((f) => (f === t.id ? null : t.id));
    if (!mobile) return;
  };
  const list = (mobile) => (
    <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5" aria-label="Main menu">
      {tabs.map((t) => {
        const Icon = t.icon; const active = tab === t.id; const has = groupsOf(t.id).length > 0; const isOpen = flyout === t.id;
        return (
          <div key={t.id}>
            <button onClick={() => clickModule(t, mobile)} aria-current={active ? "page" : undefined} aria-expanded={has ? isOpen : undefined} data-testid="menu-module"
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-left transition-colors ${active || isOpen ? "bg-white/15 text-white font-medium" : "text-indigo-100/80 hover:bg-white/10 hover:text-white"}`}>
              <Icon size={16} strokeWidth={1.75} className="shrink-0" /><span className="truncate flex-1">{t.label}</span>
              {has && (mobile ? (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <ChevronRight size={14} className="opacity-60" />)}
            </button>
            {mobile && isOpen && <div className="ml-3 mt-1 mb-2 pl-3 border-l border-white/20"><SubScreens m={t} groups={groupsOf(t.id)} pick={pick} favs={favs} /></div>}
          </div>
        );
      })}
    </nav>
  );
  const flyTab = tabs.find((t) => t.id === flyout);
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
      <div ref={wrap} className={`${hideDesktop ? "hidden" : "hidden lg:block"} relative shrink-0 w-56 z-40`}>
        <aside className="flex flex-col w-56 h-screen sticky top-0" style={{ background: NAVY }}>{brand}{list(false)}{foot}</aside>
        {flyTab && (
          <div className="absolute top-0 left-56 h-full w-72 pointer-events-none">
            <div className="sticky top-0 h-screen overflow-y-auto p-5 shadow-2xl pointer-events-auto" style={{ background: "linear-gradient(160deg,#222d63,#1a2352)" }} role="menu" aria-label={`${flyTab.label} screens`} data-testid="sidebar-flyout">
              <div className="text-xl font-light text-white mb-4">{flyTab.label}</div>
              <SubScreens m={flyTab} groups={groupsOf(flyTab.id)} pick={pick} favs={favs} />
            </div>
          </div>
        )}
      </div>
      {open && (
        <div className="fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
          <aside className="relative w-64 max-w-[80vw] h-full flex flex-col" style={{ background: NAVY, paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
            <button onClick={onClose} aria-label="Close menu" className="absolute right-3 text-indigo-200" style={{ top: "calc(0.75rem + env(safe-area-inset-top, 0px))" }}><X size={18} /></button>
            {brand}{list(true)}{foot}
          </aside>
        </div>
      )}
    </>
  );
}

// the thin bar above every page: menu button (phones), search / ask, alerts bell
export default function Header({ profile, saving, onMenu, onSearch, onVoice, focus, onBack }) {
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-stone-200" style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>
      <div className="flex items-center gap-2 px-4 sm:px-6 lg:px-8 h-12">
        {focus && <button onClick={onBack} aria-label="Back" title="Back" data-testid="back-btn" className="desk-only -ml-1 p-1.5 rounded-lg text-[#2f3f87] hover:bg-indigo-50"><ArrowLeft size={20} /></button>}
        <button onClick={onMenu} aria-label="Open menu" title="Menu" data-testid="menu-btn" className={`${focus ? "" : "lg:hidden"} -ml-1 p-1.5 text-stone-700`}><Menu size={20} /></button>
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
    <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-stone-200 flex" style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }} aria-label="Quick menu">
      {main.map((t) => { const Icon = t.icon; const active = tab === t.id; return (
        <button key={t.id} onClick={() => setTab(t.id)} className={`flex-1 flex flex-col items-center gap-0.5 py-2 text-[10px] ${active ? "text-[#2f3f87] font-medium" : "text-stone-500"}`}>
          <Icon size={18} strokeWidth={1.75} /><span className="truncate max-w-[70px]">{t.label.split(" ")[0]}</span>
        </button>); })}
      <button onClick={onMore} className="flex-1 flex flex-col items-center gap-0.5 py-2 text-[10px] text-stone-500"><MoreHorizontal size={18} /><span>More</span></button>
    </nav>
  );
}
