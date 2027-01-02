import { useCallback, useEffect, useMemo, useState } from "react";
import { Gift, Printer, Copy, RefreshCw, MapPin, X, Plus } from "lucide-react";
import { supabase } from "../../supabaseClient";
import { fetchAll } from "../../lib/fetchAll";
import { Card, StatCard, Btn, Field, inputCls, SearchBox, matchQ } from "../ui";
import PrintSheet from "../PrintSheet";
import { qrSvg } from "../../lib/qr";
import { NAVY, dmy } from "./common";

const daysAgo = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) : null);

// Table-top card that goes next to the cash counter / on each table
function TableCard({ url, s, onClose }) {
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 z-20 flex justify-end gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <Btn variant="ghost" onClick={onClose}><X size={14} /> Close</Btn>
        <Btn onClick={() => window.print()} data-testid="stamp-print-go"><Printer size={14} /> Print</Btn>
      </div>
      <div className="print-page max-w-md mx-auto" data-testid="stamp-table-card">
        <div className="border-4 rounded-3xl p-8 text-center" style={{ borderColor: NAVY }}>
          <img src="/logo-full-navy.png" alt="T&P Textiles" className="h-20 w-auto mx-auto mb-3" />
          <div className="text-2xl font-extrabold" style={{ color: NAVY }}>Scan &amp; collect your stamp</div>
          <div className="text-base mt-1 text-stone-700">Every visit = 1 stamp</div>
          <div className="mx-auto my-5 inline-block rounded-2xl p-3 border-2" style={{ borderColor: NAVY }} dangerouslySetInnerHTML={{ __html: qrSvg(url, { size: 260, margin: 1 }) }} />
          <div className="rounded-2xl py-3 px-4 text-white text-xl font-bold" style={{ background: NAVY }}>{s.stamps_needed} stamps = {s.reward_text.toUpperCase()}</div>
          <div className="text-sm mt-4 text-stone-600">Open your phone camera, point it at the QR code and tap the link.<br />Works on Android and iPhone — no app needed.<br />Already a member? Log in with your mobile number at <b>{window.location.host}/card</b></div>
        </div>
      </div>
    </PrintSheet>
  );
}

export default function StampAdmin({ profile }) {
  const [s, setS] = useState(null);
  const [cards, setCards] = useState([]);
  const [visits, setVisits] = useState([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [printing, setPrinting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(null);
  const canEdit = profile?.role === "admin"; // programme settings are configuration: Admin only

  const load = useCallback(async () => {
    try {
      const [{ data: st, error: e1 }, cs, vs] = await Promise.all([
        supabase.from("stamp_settings").select("*").eq("id", 1).maybeSingle(),
        fetchAll(() => supabase.from("stamp_cards").select("*").order("id", { ascending: false })),
        fetchAll(() => supabase.from("stamp_visits").select("card_id, kind, created_at").order("id", { ascending: false })),
      ]);
      if (e1) throw e1;
      setS(st); setDraft((d) => d || st); setCards(cs); setVisits(vs); setErr("");
    } catch (e) { setErr(`${e.message} — run supabase/migration_118.sql in the Supabase SQL editor.`); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const url = s ? `${window.location.origin}/card?t=${s.shop_token}` : "";
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const stats = useMemo(() => ({
    cards: cards.length,
    month: visits.filter((v) => v.kind === "stamp" && new Date(v.created_at) >= monthStart).length,
    ready: cards.reduce((t, c) => t + c.rewards_ready, 0),
    used: cards.reduce((t, c) => t + c.rewards_used, 0),
    away: cards.filter((c) => s && daysAgo(c.last_visit_at) >= s.miss_after_days).length,
  }), [cards, visits, s]); // eslint-disable-line
  const shown = useMemo(() => cards.filter((c) => matchQ(q, c.name, c.phone)), [cards, q]);

  const act = async (fn, args, okMsg) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    if (okMsg) alert(okMsg);
    load();
  };
  const save = async () => {
    setSaving(true);
    const n = (x) => (x === "" || x == null ? null : Number(x));
    const { error } = await supabase.from("stamp_settings").update({
      enabled: draft.enabled, stamps_needed: Number(draft.stamps_needed) || 5, reward_text: draft.reward_text || "a FREE dress", miss_after_days: Number(draft.miss_after_days) || 90,
      miss_title: draft.miss_title, miss_body: draft.miss_body, near_meters: Number(draft.near_meters) || 100, shop_lat: n(draft.shop_lat), shop_lng: n(draft.shop_lng),
    }).eq("id", 1);
    setSaving(false);
    if (error) return alert(error.message);
    load();
  };
  const resetQr = async () => {
    if (!window.confirm("Make a NEW QR code? The QR codes already printed and placed on tables will stop working until you print the new one.")) return;
    const { error } = await supabase.rpc("stamp_reset_token");
    if (error) return alert(error.message);
    load();
  };
  const here = () => navigator.geolocation?.getCurrentPosition((p) => setDraft((d) => ({ ...d, shop_lat: p.coords.latitude.toFixed(6), shop_lng: p.coords.longitude.toFixed(6) })), () => alert("Could not read the location. Allow location access and try again."), { enableHighAccuracy: true });

  if (err) return <p className="text-sm text-rose-600" data-testid="stamp-err">{err}</p>;
  if (!s) return <p className="text-sm text-stone-500">Loading…</p>;

  return (
    <div className="space-y-4" data-testid="stamp-admin">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCard label="Customers with a card" value={stats.cards} />
        <StatCard label="Stamps this month" value={stats.month} />
        <StatCard label="Free dresses waiting" value={stats.ready} tone={stats.ready ? "warn" : undefined} />
        <StatCard label="Free dresses given" value={stats.used} tone="good" />
        <StatCard label={`Away ${s.miss_after_days}+ days`} value={stats.away} sub="get the 'We miss you' reminder" />
      </div>

      <div className="grid md:grid-cols-[auto_1fr] gap-4">
        <Card className="p-4 flex flex-col items-center text-center">
          <div className="rounded-xl border border-stone-200 p-2" dangerouslySetInnerHTML={{ __html: qrSvg(url, { size: 190, margin: 1 }) }} data-testid="stamp-qr" />
          <div className="text-xs text-stone-500 mt-2 max-w-[220px] break-all">{url}</div>
          <div className="flex gap-2 mt-3 flex-wrap justify-center">
            <Btn onClick={() => setPrinting(true)} data-testid="stamp-print"><Printer size={14} /> Print table card</Btn>
            <Btn variant="ghost" onClick={() => { navigator.clipboard?.writeText(url); }}><Copy size={14} /> Copy link</Btn>
          </div>
          <div className="mt-3 pt-3 border-t border-stone-200 w-full text-xs text-stone-600" data-testid="stamp-login-link">Customer login page (mobile number only):<div className="font-mono break-all mt-0.5">{window.location.origin}/card</div><button className="mt-1 underline text-indigo-700" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/card`)}>Copy login link</button></div>
        </Card>

        <Card className="p-4">
          <div className="font-semibold mb-1 flex items-center gap-2"><Gift size={16} /> How the stamp card works</div>
          <ul className="text-sm text-stone-600 list-disc pl-5 space-y-1">
            <li>Customer scans the QR on the table with the phone camera (Android or iPhone), enters name + mobile once, and the card opens on their phone.</li>
            <li>Every scan adds <b>1 stamp</b> — at most once per customer per day.</li>
            <li>At <b>{s.stamps_needed} stamps</b> the card is complete and shows "{s.reward_text}". Hand it over below with <b>Give free dress</b>.</li>
            <li>If the customer allowed reminders and has not visited for <b>{s.miss_after_days} days</b>, the lock screen shows: "{s.miss_title} {s.miss_body}"</li>
          </ul>
        </Card>
      </div>

      {canEdit && draft && (
        <Card className="p-4">
          <div className="font-semibold mb-2">Settings</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-3">
            <Field label="Stamps for a reward"><input type="number" min="2" max="20" className={inputCls} value={draft.stamps_needed} onChange={(e) => setDraft({ ...draft, stamps_needed: e.target.value })} /></Field>
            <Field label="Reward"><input className={inputCls} value={draft.reward_text} onChange={(e) => setDraft({ ...draft, reward_text: e.target.value })} /></Field>
            <Field label="'We miss you' after (days)"><input type="number" min="7" className={inputCls} value={draft.miss_after_days} onChange={(e) => setDraft({ ...draft, miss_after_days: e.target.value })} /></Field>
            <Field label="Stamp card is"><select className={inputCls} value={draft.enabled ? "on" : "off"} onChange={(e) => setDraft({ ...draft, enabled: e.target.value === "on" })}><option value="on">Running</option><option value="off">Paused</option></select></Field>
            <Field label="Reminder title"><input className={inputCls} value={draft.miss_title} onChange={(e) => setDraft({ ...draft, miss_title: e.target.value })} /></Field>
            <div className="col-span-2 md:col-span-3"><Field label="Reminder message"><input className={inputCls} value={draft.miss_body} onChange={(e) => setDraft({ ...draft, miss_body: e.target.value })} /></Field></div>
            <Field label="Shop latitude"><input className={inputCls} value={draft.shop_lat ?? ""} onChange={(e) => setDraft({ ...draft, shop_lat: e.target.value })} /></Field>
            <Field label="Shop longitude"><input className={inputCls} value={draft.shop_lng ?? ""} onChange={(e) => setDraft({ ...draft, shop_lng: e.target.value })} /></Field>
            <Field label="Near-shop distance (m)"><input type="number" className={inputCls} value={draft.near_meters} onChange={(e) => setDraft({ ...draft, near_meters: e.target.value })} /></Field>
            <div className="flex items-end mb-3"><Btn variant="ghost" onClick={here}><MapPin size={14} /> Use my location</Btn></div>
          </div>
          <p className="text-[11px] text-stone-500 mb-2">The shop location is saved for the phone-wallet card (lock-screen message when a customer passes within {draft.near_meters || 100} m). It does not change anything until that is set up.</p>
          <div className="flex gap-2"><Btn onClick={save} disabled={saving} data-testid="stamp-save">{saving ? "Saving…" : "Save settings"}</Btn><Btn variant="ghost" onClick={resetQr}><RefreshCw size={14} /> New QR code</Btn></div>
        </Card>
      )}

      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 mb-2 flex-wrap"><div className="font-semibold">Customers</div><SearchBox value={q} onChange={setQ} placeholder="Search name or mobile" /></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]" data-testid="stamp-table">
            <thead><tr className="text-left text-white" style={{ background: "#2f3f87" }}>{["Customer", "Mobile", "Stamps", "Free dress", "Visits", "Last visit", ""].map((h) => <th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {shown.map((c) => {
                const away = daysAgo(c.last_visit_at);
                return (
                  <tr key={c.id} className="border-b border-stone-100">
                    <td className="px-2 py-2 font-medium">{c.name}</td>
                    <td className="px-2 py-2 font-mono text-xs">{c.phone}</td>
                    <td className="px-2 py-2">{c.stamps} / {s.stamps_needed}</td>
                    <td className="px-2 py-2">{c.rewards_ready > 0 ? <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-xs font-semibold">{c.rewards_ready} ready</span> : <span className="text-stone-400">—</span>}{c.rewards_used > 0 && <span className="text-[11px] text-stone-500 ml-1">({c.rewards_used} given)</span>}</td>
                    <td className="px-2 py-2">{c.total_visits}</td>
                    <td className="px-2 py-2 text-xs">{c.last_visit_at ? dmy(c.last_visit_at.slice(0, 10)) : "—"}{away >= s.miss_after_days && <span className="ml-1 text-rose-600">· {away} d ago</span>}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-right">
                      {c.rewards_ready > 0 && <Btn onClick={() => act("stamp_redeem", { p_card: c.id }, null)} data-testid={`redeem-${c.id}`}>Give free dress</Btn>}{" "}
                      <button title="Add a stamp by hand" onClick={() => window.confirm(`Add a stamp for ${c.name}?`) && act("stamp_staff_add", { p_card: c.id })} className="p-1.5 rounded border border-stone-300 text-stone-600 hover:bg-stone-50 align-middle" data-testid={`add-${c.id}`}><Plus size={14} /></button>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={7} className="px-2 py-6 text-center text-stone-400">No customers yet. Print the table card and place it in the shop.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {printing && <TableCard url={url} s={s} onClose={() => setPrinting(false)} />}
    </div>
  );
}
