import { useEffect, useState } from "react";
import { Loader2, Bell, BellOff } from "lucide-react";
import { pushSupported, pushConfigured, pushState, enablePush, disablePush } from "../lib/push";
import { ROLE_LABELS } from "../lib/helpers";

function PushBell({ profile }) {
  const [st, setSt] = useState("off");
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setSt); }, []);
  if (!["admin", "gm", "pm"].includes(profile?.role) || !pushSupported() || !pushConfigured()) return null;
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
    <button onClick={toggle} disabled={busy || st === "blocked"} title={st === "blocked" ? "Notifications are blocked in this browser" : on ? "Push notifications are on for this device — click to turn off" : "Turn on push notifications for materials received at the factory"}
      aria-label="Push notifications" className={`flex items-center gap-1 rounded-full px-2 py-1 ${on ? "bg-emerald-500/20 text-emerald-200" : "hover:text-white"}`}>
      {on ? <Bell size={14} /> : <BellOff size={14} />}<span className="hidden sm:inline">{on ? "Alerts on" : "Alerts off"}</span>
    </button>
  );
}

export default function Header({ tabs, tab, setTab, profile, onLogout, saving }) {
  return (
    <header className="bg-[#232d63] text-stone-100 sticky top-0 z-40">
      <div className="w-full mx-auto px-4 sm:px-6 lg:px-8 pt-3 pb-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <img src="/logo-mark-white.png" alt="T&P Textiles" className="h-7 w-auto" />
            <div>
              <div className="text-[11px] text-indigo-300 leading-tight">Girls &amp; Women's Wear</div>
              <div className="text-[11px] text-indigo-300 leading-tight">Workshop management</div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs text-indigo-300">
            {saving && (
              <span className="flex items-center gap-1">
                <Loader2 size={12} className="animate-spin" /> saving
              </span>
            )}
            <PushBell profile={profile} />
            <span className="text-stone-100">
              {profile?.name} <span className="text-indigo-400">· {ROLE_LABELS[profile?.role] || "Staff"}</span>
            </span>
            <button onClick={onLogout} className="hover:text-white underline underline-offset-2">
              Log out
            </button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-indigo-800/60">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                  active ? "border-amber-400 text-white" : "border-transparent text-indigo-300 hover:text-white"
                }`}
              >
                <Icon size={14} strokeWidth={1.75} />
                {t.label}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
