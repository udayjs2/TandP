import { useEffect, useRef, useState } from "react";
import { Gift, Check, Bell, BellOff, Loader2, Share, PlusSquare, Sparkles, Smartphone, Copy, MessageCircle } from "lucide-react";
import { stampClient as supabase } from "../stampClient";

// Customer-facing digital stamp card. Opened from the QR code on the shop table (?stamp=1&t=<shop token>),
// or from the home-screen icon / a reminder notification (?stamp=1&c=<card code>).
const NAVY = "#2f3f87";
const LS = "tp_stamp_card";
const KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const b64ToBytes = (s) => { const pad = "=".repeat((4 - (s.length % 4)) % 4); const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
const dmy = (d) => { try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }); } catch { return ""; } };

function Slots({ n, filled, reward }) {
  return (
    <div className="grid gap-2 justify-center" style={{ gridTemplateColumns: `repeat(${n <= 5 ? n : Math.ceil(n / 2)}, minmax(0, 1fr))` }} data-testid="stamp-slots">
      {Array.from({ length: n }).map((_, i) => {
        const on = i < filled, last = i === n - 1;
        return (
          <div key={i} data-stamp={on ? "on" : "off"} style={{ aspectRatio: "1 / 1" }} className={`rounded-full flex items-center justify-center text-[10px] font-bold ${on ? "bg-white text-indigo-900 shadow" : "border-2 border-dashed border-white/50 text-white/70"}`}>
            {on ? <Check size={22} strokeWidth={3} /> : last ? <span className="flex flex-col items-center leading-none"><Gift size={18} /><span className="mt-0.5">FREE</span></span> : i + 1}
          </div>
        );
      })}
    </div>
  );
}

export default function StampCard() {
  const q = new URLSearchParams(window.location.search);
  const token = q.get("t") || "";
  const urlCode = q.get("c") || "";
  const [code, setCode] = useState(() => { try { return urlCode || localStorage.getItem(LS) || ""; } catch { return urlCode; } });
  const [data, setData] = useState(null);      // { card, info, visits }
  const [msg, setMsg] = useState(null);        // { kind: "ok"|"info"|"err"|"reward", text }
  const [busy, setBusy] = useState(true);
  const [form, setForm] = useState({ name: "", phone: "" });
  const [pushOn, setPushOn] = useState(false);
  const [rf, setRf] = useState(null);           // referral code + stats
  const [copied, setCopied] = useState(false);
  const [installEvt, setInstallEvt] = useState(null);
  const ran = useRef(false);

  const remember = (c) => {
    try { localStorage.setItem(LS, c); } catch { /* private mode */ }
    setCode(c);
    try { window.history.replaceState({}, "", `/card?c=${c}`); } catch { /* ignore */ }
  };
  const load = async (c) => {
    const { data: r } = await supabase.rpc("stamp_card", { p_code: c });
    if (r?.ok) { setData(r); try { localStorage.setItem(LS, c); } catch { /* ignore */ } return r; }
    if (r?.unknown) { try { localStorage.removeItem(LS); } catch { /* ignore */ } setCode(""); }
    return null;
  };

  // per-customer manifest so Android installs the card with its own link; service worker for reminders
  useEffect(() => {
    document.title = "T&P Rewards";
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const onPrompt = (e) => { e.preventDefault(); setInstallEvt(e); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);
  useEffect(() => {
    let l = document.querySelector('link[rel="manifest"]');
    if (!l) { l = document.createElement("link"); l.rel = "manifest"; document.head.appendChild(l); }
    l.href = `/api/stamp-manifest${code ? `?c=${encodeURIComponent(code)}` : ""}`;
    const t = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (t) t.content = "T&P Rewards";
  }, [code]);

  const scan = async (c) => {
    const { data: r, error } = await supabase.rpc("stamp_scan", { p_token: token, p_code: c });
    if (error) { setMsg({ kind: "err", text: "Something went wrong. Please try again." }); return; }
    if (!r?.ok) { setMsg({ kind: "err", text: r?.error || "Could not add the stamp." }); if (r?.unknown) { try { localStorage.removeItem(LS); } catch { /* ignore */ } setCode(""); } return; }
    if (r.already) setMsg({ kind: "info", text: "You have already collected today's stamp. See you on your next visit!" });
    else if (r.reward_earned) setMsg({ kind: "reward", text: "Congratulations! Your card is complete — you have earned a FREE dress. Show this screen at the counter." });
    else setMsg({ kind: "ok", text: r.away_days >= 60 ? "Welcome back! Your stamp has been added." : "Stamp added. Thank you for visiting!" });
  };

  useEffect(() => {
    if (ran.current) return; ran.current = true;
    (async () => {
      if (code) {
        const ok = await load(code);
        if (ok && token) { await scan(code); await load(code); }
        else if (ok && !token) setMsg({ kind: "info", text: "Scan the QR code on the table at our shop to collect a stamp." });
      }
      setBusy(false);
    })();
  }, []); // eslint-disable-line

  useEffect(() => { if (code && data?.card) supabase.rpc("stamp_referral", { p_code: code }).then(({ data: r }) => setRf(r?.ok ? r : null)); }, [code, data?.card?.stamps, data?.card?.total_visits]); // eslint-disable-line
  useEffect(() => { (async () => { try { const reg = await navigator.serviceWorker?.ready; setPushOn(!!(reg && (await reg.pushManager.getSubscription()))); } catch { /* ignore */ } })(); }, [data]);

  const login = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { data: r, error } = await supabase.rpc("stamp_login", { p_phone: form.phone });
    if (error || !r?.ok) { setBusy(false); return setMsg({ kind: "err", text: r?.error || "Something went wrong. Please try again." }); }
    remember(r.code); await load(r.code); setBusy(false);
  };
  const join = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { data: r, error } = await supabase.rpc("stamp_join", { p_token: token, p_name: form.name, p_phone: form.phone });
    if (error || !r?.ok) { setBusy(false); return setMsg({ kind: "err", text: r?.error || "Something went wrong. Please try again." }); }
    const c = r.card.code; remember(c);
    await scan(c); await load(c); setBusy(false);
  };

  const enableReminders = async () => {
    try {
      if (!("PushManager" in window) || !KEY) throw new Error(isIOS() && !standalone() ? "On iPhone, first add this card to your Home Screen (Share → Add to Home Screen), then open it from there and turn reminders on." : "Reminders are not available on this phone.");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications are blocked. Allow them in your browser settings and try again.");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(KEY) }));
      const j = sub.toJSON();
      await supabase.rpc("stamp_save_push", { p_code: code, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      setPushOn(true); setMsg({ kind: "ok", text: "Done! We will remind you on your lock screen when there is something new." });
    } catch (e) { setMsg({ kind: "err", text: e.message }); }
  };

  const card = data?.card, info = data?.info || { stamps_needed: 5, reward_text: "a FREE dress" };
  const need = info.stamps_needed;
  const left = card ? Math.max(0, need - card.stamps) : need;
  const tone = { ok: "bg-emerald-50 text-emerald-800 border-emerald-200", info: "bg-sky-50 text-sky-800 border-sky-200", err: "bg-rose-50 text-rose-800 border-rose-200", reward: "bg-amber-50 text-amber-900 border-amber-300" };

  return (
    <div className="min-h-screen bg-stone-100 text-stone-900 flex flex-col items-center px-4 py-6" data-testid="stamp-page">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-4"><img src="/logo-full-navy.png" alt="T&P Textiles" className="h-14 w-auto" /></div>

        {msg && <div className={`rounded-xl border px-3 py-2.5 text-sm mb-3 flex gap-2 items-start ${tone[msg.kind]}`} data-testid="stamp-msg">{msg.kind === "reward" ? <Sparkles size={18} className="shrink-0 mt-0.5" /> : null}<span>{msg.text}</span></div>}

        {busy && !card && <div className="flex justify-center py-10 text-stone-400"><Loader2 className="animate-spin" /></div>}

        {!busy && !card && !token && (
          <form onSubmit={login} className="bg-white rounded-2xl shadow p-5" data-testid="stamp-login">
            <div className="text-[11px] uppercase tracking-widest text-center text-stone-400">T&P Rewards</div>
            <h1 className="text-xl font-bold text-center" style={{ color: NAVY }}>Customer login</h1>
            <p className="text-sm text-stone-600 text-center mt-1 mb-4">Enter the mobile number you registered with at our shop.</p>
            <label className="block text-xs font-medium text-stone-600 mb-1">Mobile number</label>
            <input required inputMode="numeric" className="w-full border border-stone-300 rounded-lg px-3 py-2.5 mb-4" style={{ fontSize: 16 }} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" placeholder="10-digit number" data-testid="stamp-login-phone" />
            <button disabled={busy} className="w-full rounded-xl py-3 text-white font-semibold disabled:opacity-50" style={{ background: NAVY }} data-testid="stamp-login-go">Login</button>
            <p className="text-[11px] text-stone-500 text-center mt-3">New here? Scan the QR code on the table at our shop to get your card and first stamp.</p>
          </form>
        )}

        {!busy && !card && token && (
          <form onSubmit={join} className="bg-white rounded-2xl shadow p-5" data-testid="stamp-join">
            <h1 className="text-lg font-bold text-center" style={{ color: NAVY }}>Get your stamp card</h1>
            <p className="text-sm text-stone-600 text-center mt-1 mb-4">Collect {need} stamps — one for each visit — and get {info.reward_text}.</p>
            <label className="block text-xs font-medium text-stone-600 mb-1">Your name</label>
            <input required className="w-full border border-stone-300 rounded-lg px-3 py-2.5 mb-3" style={{ fontSize: 16 }} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" data-testid="stamp-name" />
            <label className="block text-xs font-medium text-stone-600 mb-1">Mobile number</label>
            <input required inputMode="numeric" className="w-full border border-stone-300 rounded-lg px-3 py-2.5 mb-4" style={{ fontSize: 16 }} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" placeholder="10-digit number" data-testid="stamp-phone" />
            <button disabled={busy} className="w-full rounded-xl py-3 text-white font-semibold disabled:opacity-50" style={{ background: NAVY }} data-testid="stamp-start">{busy ? "Please wait…" : "Start my card & add first stamp"}</button>
            <p className="text-[11px] text-stone-500 text-center mt-3">Already have a card? Enter the same mobile number and your stamps will come back.</p>
          </form>
        )}

        {card && (
          <>
            <div className="rounded-2xl shadow-lg p-5 text-white" style={{ background: `linear-gradient(145deg, ${NAVY}, #1d2a63)` }} data-testid="stamp-card">
              <div className="flex items-center justify-between mb-4">
                <div><div className="text-[11px] uppercase tracking-widest text-white/70">T&P Rewards</div><div className="text-lg font-bold leading-tight">{card.name}</div></div>
                <img src="/logo-mark-white.png" alt="" className="h-10 w-10 object-contain opacity-90" />
              </div>
              <Slots n={need} filled={card.stamps} />
              <div className="text-center mt-4 text-sm" data-testid="stamp-left">
                {card.stamps === 0 && card.rewards_ready > 0 ? "Start collecting for your next free dress!" : left === 1 ? <b>One more stamp and {info.reward_text} is yours!</b> : <>Collect <b>{left}</b> more stamps to get {info.reward_text}</>}
              </div>
              <div className="flex justify-between text-[11px] text-white/70 mt-3"><span>{card.stamps} of {need} stamps</span><span>{card.total_visits} visit{card.total_visits === 1 ? "" : "s"}{card.last_visit_at ? ` · last ${dmy(card.last_visit_at)}` : ""}</span></div>
            </div>

            {card.rewards_ready > 0 && (
              <div className="mt-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-center" data-testid="stamp-reward">
                <Gift className="mx-auto text-amber-600" />
                <div className="font-bold text-amber-900 mt-1">{card.rewards_ready > 1 ? `${card.rewards_ready} free dresses` : "1 free dress"} ready!</div>
                <div className="text-xs text-amber-800 mt-0.5">Show this screen at the counter. {card.name} · {card.phone}</div>
              </div>
            )}

            {rf && (
              <div className="mt-3 bg-white rounded-2xl shadow p-4 text-center" data-testid="stamp-referral">
                <div className="text-xs font-semibold text-stone-500 uppercase tracking-wide">Refer a friend</div>
                <div className="text-sm text-stone-700 mt-1">Your friend gets <b>{rf.pct}% off</b> their first purchase and you get <b>₹{rf.reward}</b> for each friend who buys.</div>
                <div className="my-3 inline-block rounded-xl border-2 border-dashed px-5 py-2 text-2xl font-extrabold tracking-[0.2em]" style={{ color: NAVY, borderColor: NAVY }} data-testid="stamp-ref-code">{rf.code}</div>
                <div className="flex gap-2 justify-center">
                  <a href={`https://wa.me/?text=${encodeURIComponent(`Visit T&P Textiles and use my referral code ${rf.code} — you get ${rf.pct}% off your first purchase! 🎁`)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-xl bg-emerald-600 text-white px-4 py-2 text-sm font-medium"><MessageCircle size={15} /> Share on WhatsApp</a>
                  <button onClick={() => { navigator.clipboard?.writeText(rf.code); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-2 text-sm"><Copy size={15} /> {copied ? "Copied" : "Copy"}</button>
                </div>
                {(rf.friends > 0 || rf.earned > 0) && <div className="text-xs text-stone-500 mt-3">{rf.friends} friend{rf.friends === 1 ? "" : "s"} referred{rf.available > 0 ? ` · ₹${rf.available} reward ready — ask at the counter` : rf.earned > 0 ? ` · ₹${rf.earned} earned so far` : ""}</div>}
              </div>
            )}

            <div className="mt-3 bg-white rounded-2xl shadow p-4 space-y-3 text-sm">
              <button onClick={enableReminders} disabled={pushOn} className="w-full flex items-center justify-center gap-2 rounded-xl border border-stone-300 py-2.5 font-medium disabled:text-emerald-700 disabled:border-emerald-300 disabled:bg-emerald-50" data-testid="stamp-push">
                {pushOn ? <><Bell size={16} /> Lock-screen reminders are on</> : <><BellOff size={16} /> Remind me on my lock screen</>}
              </button>
              {!standalone() && (installEvt ? (
                <button onClick={async () => { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); setInstallEvt(null); }} className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 font-medium text-white" style={{ background: NAVY }}><Smartphone size={16} /> Add card to my phone</button>
              ) : isIOS() ? (
                <p className="text-xs text-stone-600 flex gap-2 items-start"><Share size={16} className="shrink-0 mt-0.5" /><span>Keep this card on your iPhone: tap <b>Share</b> then <b>Add to Home Screen</b>.</span></p>
              ) : (
                <p className="text-xs text-stone-600 flex gap-2 items-start"><PlusSquare size={16} className="shrink-0 mt-0.5" /><span>Keep this card on your phone: open the browser menu (⋮) and tap <b>Add to Home screen</b>.</span></p>
              ))}
            </div>

            {data?.visits?.length > 0 && (
              <div className="mt-3 bg-white rounded-2xl shadow p-4">
                <div className="text-xs font-semibold text-stone-500 mb-1.5">History</div>
                {data.visits.map((v, i) => (
                  <div key={i} className="flex justify-between text-xs py-1 border-b border-stone-100 last:border-0"><span>{v.kind === "stamp" ? "Stamp collected" : v.kind === "reward" ? "Card complete — free dress earned" : "Free dress collected"}</span><span className="text-stone-500">{dmy(v.at)}</span></div>
                ))}
              </div>
            )}
          </>
        )}
        <p className="text-center text-[11px] text-stone-400 mt-5">T&P Textiles · Chinthavaram</p>
      </div>
    </div>
  );
}
