import { useCallback, useEffect, useMemo, useState } from "react";
import { MessageCircle, Copy, Share2 } from "lucide-react";
import { supabase } from "../../supabaseClient";
import { fetchAll } from "../../lib/fetchAll";
import { Card, StatCard, Btn, Field, inputCls, SearchBox, matchQ } from "../ui";
import { rs, dmy } from "./common";

const STATUS_CLS = { Pending: "bg-sky-100 text-sky-800", Earned: "bg-amber-100 text-amber-800", Redeemed: "bg-emerald-100 text-emerald-800", Cancelled: "bg-stone-200 text-stone-600" };
const STATUS_TXT = { Pending: "Waiting for friend's payment", Earned: "Reward ready", Redeemed: "Reward given", Cancelled: "Cancelled" };
const waText = (name, code, s) => `Hi ${name || ""}! Thank you for shopping at T&P Textiles. Your personal referral code is *${code}*. Share it with your friends — they get ${s.friend_discount_pct}% off their first purchase, and you get ₹${s.reward_amount} for every friend who buys. 🎁`;
const waUrl = (phone, text) => `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;

export default function Referrals({ profile }) {
  const [s, setS] = useState(null);
  const [members, setMembers] = useState([]);
  const [refs, setRefs] = useState([]);
  const [view, setView] = useState("referrals");
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const canEdit = profile?.role === "admin"; // programme settings are configuration: Admin only

  const load = useCallback(async () => {
    try {
      const [{ data: st, error: e1 }, ms, rs_] = await Promise.all([
        supabase.from("referral_settings").select("*").eq("id", 1).maybeSingle(),
        fetchAll(() => supabase.from("referral_members").select("*").order("id", { ascending: false })),
        fetchAll(() => supabase.from("referrals").select("*").order("id", { ascending: false })),
      ]);
      if (e1) throw e1;
      setS(st); setDraft((d) => d || st); setMembers(ms); setRefs(rs_); setErr("");
    } catch (e) { setErr(`${e.message} — run supabase/migration_119.sql in the Supabase SQL editor.`); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const byId = useMemo(() => Object.fromEntries(members.map((m) => [m.id, m])), [members]);
  const stats = useMemo(() => {
    const sum = (st) => refs.filter((r) => r.status === st).reduce((t, r) => t + Number(r.reward_amount || 0), 0);
    return { friends: refs.filter((r) => r.status !== "Cancelled").length, pending: sum("Pending"), earned: sum("Earned"), given: sum("Redeemed") };
  }, [refs]);
  const perMember = useMemo(() => {
    const o = {};
    refs.filter((r) => r.status !== "Cancelled").forEach((r) => { const x = (o[r.referrer_id] ||= { n: 0, earned: 0 }); x.n++; if (["Earned"].includes(r.status)) x.earned += Number(r.reward_amount || 0); });
    return o;
  }, [refs]);

  const give = async (r) => {
    const note = window.prompt(`Give ${rs(r.reward_amount)} to ${byId[r.referrer_id]?.name || "the customer"}.\nHow was it given? (e.g. cash, adjusted on a bill)`, "Cash");
    if (note === null) return;
    const { data, error } = await supabase.rpc("referral_mark_given", { p_referral: r.id, p_note: note });
    if (error || data?.ok === false) return alert(error?.message || data?.error);
    load();
  };
  const save = async () => {
    setSaving(true);
    const { error } = await supabase.from("referral_settings").update({ enabled: draft.enabled, friend_discount_pct: Number(draft.friend_discount_pct) || 0, reward_amount: Number(draft.reward_amount) || 0 }).eq("id", 1);
    setSaving(false);
    if (error) return alert(error.message);
    load();
  };

  if (err) return <p className="text-sm text-rose-600" data-testid="ref-err">{err}</p>;
  if (!s) return <p className="text-sm text-stone-500">Loading…</p>;

  const shownRefs = refs.filter((r) => matchQ(q, r.friend_name, r.friend_phone, r.code, r.invoice_number, byId[r.referrer_id]?.name, byId[r.referrer_id]?.phone));
  const shownMembers = members.filter((m) => matchQ(q, m.name, m.phone, m.code));

  return (
    <div className="space-y-4" data-testid="referrals">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCard label="Customers with a code" value={members.length} />
        <StatCard label="Friends referred" value={stats.friends} />
        <StatCard label="Waiting for payment" value={rs(stats.pending)} sub="friend's bill not paid yet" />
        <StatCard label="Rewards to give" value={rs(stats.earned)} tone={stats.earned ? "warn" : undefined} />
        <StatCard label="Rewards given" value={rs(stats.given)} tone="good" />
      </div>

      <Card className="p-4">
        <div className="font-semibold mb-1 flex items-center gap-2"><Share2 size={16} /> How referrals work</div>
        <ul className="text-sm text-stone-600 list-disc pl-5 space-y-1">
          <li>Every customer who visits gets a personal code (it is on their stamp card too). Send it to them from the <b>Customer codes</b> list.</li>
          <li>The friend tells the code at the till — in <b>New sale</b> enter their mobile and the code. They get <b>{s.friend_discount_pct}% off</b> their first purchase.</li>
          <li>When the friend's bill is <b>paid</b>, the customer who referred them earns <b>{rs(s.reward_amount)}</b>. They can use it as a discount on their next bill in New sale, or you can hand it over here.</li>
          <li>One use per friend, only on a first purchase, and never on your own code.</li>
        </ul>
      </Card>

      {canEdit && draft && (
        <Card className="p-4">
          <div className="font-semibold mb-2">Offer settings</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-3 items-end">
            <Field label="Friend's discount %"><input type="number" min="0" max="100" className={inputCls} value={draft.friend_discount_pct} onChange={(e) => setDraft({ ...draft, friend_discount_pct: e.target.value })} data-testid="ref-pct" /></Field>
            <Field label="Reward for the referrer (₹)"><input type="number" min="0" className={inputCls} value={draft.reward_amount} onChange={(e) => setDraft({ ...draft, reward_amount: e.target.value })} /></Field>
            <Field label="Referral offer is"><select className={inputCls} value={draft.enabled ? "on" : "off"} onChange={(e) => setDraft({ ...draft, enabled: e.target.value === "on" })}><option value="on">Running</option><option value="off">Paused</option></select></Field>
            <div className="mb-3"><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></div>
          </div>
          <p className="text-[11px] text-stone-500">New settings apply to bills made from now on; rewards already earned keep their amount.</p>
        </Card>
      )}

      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div className="flex gap-1">
            {[["referrals", `Referrals (${refs.length})`], ["codes", `Customer codes (${members.length})`]].map(([id, label]) => (
              <button key={id} onClick={() => setView(id)} data-testid={`ref-tab-${id}`} className={`px-3 py-1.5 rounded-lg text-sm border ${view === id ? "text-white border-transparent" : "border-stone-300 text-stone-600"}`} style={view === id ? { background: "#2f3f87" } : {}}>{label}</button>
            ))}
          </div>
          <SearchBox value={q} onChange={setQ} placeholder="Search name, mobile or code" />
        </div>

        {view === "referrals" && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]" data-testid="ref-table">
              <thead><tr className="text-left text-white" style={{ background: "#2f3f87" }}>{["Date", "Referred by", "Friend", "Bill", "Friend gets", "Reward", "Status", ""].map((h) => <th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>
                {shownRefs.map((r) => { const m = byId[r.referrer_id] || {}; return (
                  <tr key={r.id} className="border-b border-stone-100 align-top">
                    <td className="px-2 py-2 text-xs whitespace-nowrap">{dmy(r.created_at.slice(0, 10))}</td>
                    <td className="px-2 py-2"><div className="font-medium">{m.name || "—"}</div><div className="text-xs text-stone-500 font-mono">{m.phone} · {r.code}</div></td>
                    <td className="px-2 py-2"><div>{r.friend_name || "—"}</div><div className="text-xs text-stone-500 font-mono">{r.friend_phone}</div></td>
                    <td className="px-2 py-2 text-xs font-mono">{r.invoice_number || "—"}</td>
                    <td className="px-2 py-2">{r.discount_pct}% off</td>
                    <td className="px-2 py-2 font-mono">{rs(r.reward_amount)}</td>
                    <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status]}`}>{STATUS_TXT[r.status]}</span>{r.status === "Redeemed" && <div className="text-[11px] text-stone-500 mt-0.5">{r.redeemed_invoice ? `Used on ${r.redeemed_invoice}` : r.redeemed_note} · {dmy(r.redeemed_at.slice(0, 10))}</div>}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">{r.status === "Earned" && <Btn onClick={() => give(r)} data-testid={`ref-give-${r.id}`}>Give {rs(r.reward_amount)}</Btn>}</td>
                  </tr>); })}
                {!shownRefs.length && <tr><td colSpan={8} className="px-2 py-6 text-center text-stone-400">No referrals yet. Tell customers about their code.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {view === "codes" && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]" data-testid="ref-codes">
              <thead><tr className="text-left text-white" style={{ background: "#2f3f87" }}>{["Customer", "Mobile", "Referral code", "Friends", "Reward ready", ""].map((h) => <th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>
                {shownMembers.map((m) => { const x = perMember[m.id] || { n: 0, earned: 0 }; return (
                  <tr key={m.id} className="border-b border-stone-100">
                    <td className="px-2 py-2 font-medium">{m.name || "—"}</td>
                    <td className="px-2 py-2 font-mono text-xs">{m.phone}</td>
                    <td className="px-2 py-2"><span className="font-mono font-bold tracking-wider" style={{ color: "#2f3f87" }}>{m.code}</span></td>
                    <td className="px-2 py-2">{x.n}</td>
                    <td className="px-2 py-2 font-mono">{x.earned ? rs(x.earned) : "—"}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <a href={waUrl(m.phone, waText(m.name, m.code, s))} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs rounded border border-emerald-300 text-emerald-700 px-2 py-1 hover:bg-emerald-50" data-testid={`ref-wa-${m.id}`}><MessageCircle size={13} /> WhatsApp</a>{" "}
                      <button title="Copy code" onClick={() => navigator.clipboard?.writeText(m.code)} className="p-1.5 rounded border border-stone-300 text-stone-600 hover:bg-stone-50 align-middle"><Copy size={13} /></button>
                    </td>
                  </tr>); })}
                {!shownMembers.length && <tr><td colSpan={6} className="px-2 py-6 text-center text-stone-400">No customers yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
