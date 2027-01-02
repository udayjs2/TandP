import { FileText, Download, ExternalLink, FolderOpen, Scale, ShieldCheck, CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, inputCls } from "./ui";
import { supabase } from "../supabaseClient";
import { computeGratuity } from "../lib/gratuity";

// Policy documents folder (HR & Workforce). PDFs are static files in /public/policies.
const DOCS = [
  { file: "TP-Policy-Handbook.pdf", title: "T&P Code of Conduct and Policy Handbook", pages: 32, tag: "Complete handbook", icon: FolderOpen,
    desc: "Core principles, Code of Conduct, Prevention of Sexual Harassment, Leave Policy, Gratuity Policy, Employee Rules and the acknowledgement sheet, in one document." },
  { file: "TP-Code-of-Conduct.pdf", title: "T&P Code of Conduct", pages: 14, tag: "Conduct", icon: Scale,
    desc: "Core principles, equal opportunity, diversity & inclusion, dress code, human rights, child and forced labour, freedom of association, health, safety & security, privacy, anti-bribery, gifts & hospitality, anti-money laundering, anti-slavery, conflicts of interest, raising concerns." },
  { file: "TP-POSH-Policy.pdf", title: "Policy for Prevention of Sexual Harassment", pages: 5, tag: "POSH", icon: ShieldCheck,
    desc: "What counts as sexual harassment, the Internal Committee, how to complain, inquiry and action, confidentiality and non-retaliation." },
  { file: "TP-Leave-Policy.pdf", title: "T&P Leave Policy", pages: 6, tag: "Leave", icon: CalendarDays,
    desc: "Casual, earned, flexi, sick and maternity leave, leave without pay, medical certificate rule and special cases." },
];

const GRAT = { file: "TP-Gratuity-Policy.pdf", title: "T&P Gratuity Policy", pages: 4, tag: "Gratuity", icon: Scale,
  desc: "Who is eligible (5 years of service), how gratuity is calculated, the Rs 20 lakh cap, nomination, payment time and worked examples." };
const RULES_DOC = { file: "TP-Employee-Rules.pdf", title: "Employee Rules, Discipline and Grievance", pages: 10, tag: "Shop-floor rules", icon: ShieldCheck,
  desc: "Employee do's and don'ts, attendance, department responsibilities, machine safety, quality, confidentiality, mobile phones, 4-level disciplinary process, grievance handling, management responsibilities and recognition." };
DOCS.splice(2, 0, RULES_DOC);
DOCS.splice(4, 0, GRAT);

const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");

function GratuityCalculator({ profile }) {
  const [emps, setEmps] = useState([]);
  const [f, setF] = useState({ join: "", end: new Date().toISOString().slice(0, 10), wages: "", reason: "exit" });
  const hr = profile && ["admin", "hr"].includes(profile.role);
  useEffect(() => { if (!hr) return; (async () => { try { const { data } = await supabase.from("employees").select("id,name,join_date,base_salary,status").order("name"); setEmps(data || []); } catch { /* optional */ } })(); }, [hr]);
  const r = f.join && f.wages ? computeGratuity(f) : null;
  return (
    <Card className="p-4" data-testid="gratuity-calc">
      <div className="font-semibold text-stone-900">Gratuity calculator</div>
      <p className="text-xs text-stone-500 mb-3">Gratuity = last drawn monthly wages × 15 ÷ 26 × completed years of service (a part-year of more than 6 months counts as a full year). Payable after 5 years of service (no minimum on death or disablement). Maximum ₹20,00,000.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {hr && (
          <label className="text-sm sm:col-span-2 lg:col-span-4">Pick an employee (optional)
            <select className={inputCls} aria-label="Employee" defaultValue="" onChange={(e) => { const x = emps.find((m) => m.id === e.target.value); if (x) setF((o) => ({ ...o, join: x.join_date || "", wages: x.base_salary || "" })); }}>
              <option value="">— enter details below —</option>
              {emps.map((m) => <option key={m.id} value={m.id}>{m.name}{m.join_date ? ` · joined ${m.join_date}` : ""}</option>)}
            </select>
          </label>
        )}
        <label className="text-sm">Date of joining<input type="date" className={inputCls} aria-label="Date of joining" value={f.join} onChange={(e) => setF({ ...f, join: e.target.value })} /></label>
        <label className="text-sm">Last working day<input type="date" className={inputCls} aria-label="Last working day" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        <label className="text-sm">Last drawn monthly wages (basic + DA) ₹<input type="number" min="0" className={inputCls} aria-label="Last drawn monthly wages" value={f.wages} onChange={(e) => setF({ ...f, wages: e.target.value })} /></label>
        <label className="text-sm">Reason for leaving
          <select className={inputCls} aria-label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
            <option value="exit">Resignation / retirement / termination</option>
            <option value="death">Death</option>
            <option value="disability">Disablement</option>
          </select>
        </label>
      </div>
      {r && (r.error ? <p className="text-sm text-rose-700 mt-3">{r.error}</p> : (
        <div className="mt-3 rounded-lg bg-[#eef0f8] p-3 text-sm space-y-1" data-testid="gratuity-result">
          <div>Service: <b>{r.years} years {r.months} months {r.days} days</b> → counted as <b>{r.counted} years</b></div>
          {r.eligible ? (
            <>
              <div>{inr(f.wages)} ÷ 26 × 15 = {inr(r.perYear)} per year × {r.counted} = {inr(r.raw)}</div>
              <div className="text-lg font-semibold text-[#2f3f87]">Gratuity payable: {inr(r.amount)}{r.capped ? " (capped at ₹20 lakh)" : ""}</div>
            </>
          ) : (
            <div className="text-amber-800">Not yet eligible: 5 years of service are needed (completes on <b>{r.eligibleOn}</b>). Gratuity is payable earlier only on death or disablement.</div>
          )}
        </div>
      ))}
      <p className="text-xs text-stone-500 mt-2">A guide only. Use the wages as defined under the Code on Social Security, 2020; confirm the final figure with your accountant.</p>
    </Card>
  );
}

const LEAVE = [
  ["Casual leave", "4 days / year", "0.33 day per completed month; lapses 31 December"],
  ["Earned leave", "16 days / year", "Accumulates up to 48 days"],
  ["Flexi holidays", "2 days / year", "No carry forward"],
  ["Sick leave", "4 days / year", "0.33 day per completed month; certificate above 3 days; lapses 31 December"],
  ["Maternity leave", "Up to 3 months paid", "New joiners after 1 year of service"],
  ["Leave without pay", "Up to 180 days", "Owner's prior written approval"],
];

export default function PolicyDocuments({ profile }) {
  const url = (f) => `/policies/${f}`;
  return (
    <div className="space-y-4" data-testid="policy-documents">
      <div className="flex items-center gap-2 text-sm text-stone-600">
        <FolderOpen size={18} className="text-[#2f3f87]" />
        <span className="font-semibold text-stone-800">Policy documents</span>
        <span className="text-stone-500">· version 1.0 · effective 1 Jan 2027</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {DOCS.map((d) => {
          const Icon = d.icon || FileText;
          return (
            <Card key={d.file} className="p-4 flex flex-col gap-2" data-doc={d.file}>
              <div className="flex items-start gap-3">
                <div className="shrink-0 w-10 h-10 rounded-lg bg-[#eef0f8] text-[#2f3f87] flex items-center justify-center"><Icon size={20} /></div>
                <div className="min-w-0">
                  <div className="font-semibold text-stone-900 leading-snug">{d.title}</div>
                  <div className="text-xs text-stone-500">{d.tag} · PDF · {d.pages} pages</div>
                </div>
              </div>
              <p className="text-sm text-stone-600">{d.desc}</p>
              <div className="flex flex-wrap gap-2 mt-auto pt-1">
                <a href={url(d.file)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md bg-[#2f3f87] text-white text-sm px-3 py-1.5 hover:opacity-90"><ExternalLink size={14} /> Open</a>
                <a href={url(d.file)} download={d.file} className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 text-stone-700 text-sm px-3 py-1.5 hover:bg-stone-50"><Download size={14} /> Download</a>
              </div>
            </Card>
          );
        })}
      </div>
      <GratuityCalculator profile={profile} />
      <Card className="p-4">
        <div className="font-semibold text-stone-900 mb-2">Leave at a glance</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-stone-500"><th className="py-1 pr-3">Leave</th><th className="py-1 pr-3">Entitlement</th><th className="py-1">Note</th></tr></thead>
            <tbody>
              {LEAVE.map((r) => (
                <tr key={r[0]} className="border-t border-stone-100"><td className="py-1.5 pr-3 font-medium">{r[0]}</td><td className="py-1.5 pr-3 whitespace-nowrap">{r[1]}</td><td className="py-1.5 text-stone-600">{r[2]}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-stone-500 mt-2">Leave year 1 January – 31 December. The factory does not work on Sundays, so Sundays are not counted as leave. Apply for leave in <b>Leave Requests</b>.</p>
      </Card>
    </div>
  );
}
