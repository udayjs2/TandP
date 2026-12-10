import { useEffect, useRef, useState } from "react";
import { Printer, ScanLine, Check, X, Truck, Trash2 } from "lucide-react";
import { supabase } from "../supabaseClient";
import { qrSvg } from "../lib/qr";
import PrintSheet from "./PrintSheet";
import { Btn, inputCls, Modal } from "./ui";

// ---- bundle QR: the tag kept on a cut bundle. The QR holds a link to the app + order, count and sizes, so the production
// manager can scan it, check the bundle against the cutting entry and approve; afterwards the bundle is handed to a team lead.
export const bundleCode = (e) => String(e?.id || "").slice(0, 8).toUpperCase();
export const totalOf = (sizes) => Object.values(sizes || {}).reduce((t, v) => t + (Number(v) || 0), 0);
const sizesCompact = (sizes) => Object.entries(sizes || {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k}:${v}`).join(",");
export const bundleUrl = (e, orderNo) => `${typeof window !== "undefined" ? window.location.origin : ""}/?b=${bundleCode(e)}&o=${String(orderNo || "").replace(/[^A-Za-z0-9-]/g, "")}&q=${totalOf(e.sizes)}&s=${sizesCompact(e.sizes)}`;

// text read from a QR (link, or just the 8-character code typed in) -> what it says
export function parseBundleText(text) {
  const t = String(text || "").trim();
  const m = /[?&]b=([0-9a-f]{8})/i.exec(t);
  const code = (m ? m[1] : /^[0-9a-f]{8}$/i.test(t) ? t : /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(t) ? t.slice(0, 8) : "").toUpperCase();
  if (!code) return null;
  const get = (k) => { const r = new RegExp(`[?&]${k}=([^&]*)`).exec(t); return r ? decodeURIComponent(r[1]) : null; };
  return { code, order: get("o"), qty: get("q") == null ? null : Number(get("q")), sizes: get("s") };
}

// ---------------------------------------------------------------- printable tag
export function BundleTag({ entry, orderNo, customer, sizeLabel, onClose }) {
  const [copies, setCopies] = useState(1);
  const sizes = Object.entries(entry.sizes || {}).filter(([, v]) => Number(v) > 0);
  const tag = (i) => (
    <div key={i} className="avoid-break border-2 border-stone-800 rounded-md p-3 text-stone-900" style={{ width: "92mm", breakInside: "avoid" }} data-bundle-tag>
      <div className="flex items-center justify-between border-b border-stone-400 pb-1 mb-2">
        <b className="text-[11px] tracking-wide">T&amp;P TEXTILES — CUTTING BUNDLE</b>
        <span className="font-mono text-xs font-bold">#{bundleCode(entry)}</span>
      </div>
      <div className="flex gap-3">
        <div className="shrink-0" dangerouslySetInnerHTML={{ __html: qrSvg(bundleUrl(entry, orderNo), { size: 118, margin: 1 }) }} data-bundle-qr />
        <div className="text-xs leading-snug min-w-0">
          <div className="text-lg font-bold leading-tight">{orderNo || "—"}</div>
          <div className="truncate">{customer || ""}</div>
          <div className="font-semibold mt-1">{entry.item_description}</div>
          <div className="text-stone-600">Cut on {entry.cut_date}{entry.submitted_by ? ` · ${entry.submitted_by}` : ""}</div>
          <div className="mt-1 text-base font-bold">Total {totalOf(entry.sizes)} pcs</div>
        </div>
      </div>
      <table className="w-full text-xs mt-2 border-collapse">
        <thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1 text-left">Size</th><th className="border border-stone-400 px-1 text-right">Pieces</th><th className="border border-stone-400 px-1 text-left w-20">Counted ✓</th></tr></thead>
        <tbody>{sizes.map(([k, v]) => <tr key={k}><td className="border border-stone-400 px-1">{sizeLabel ? sizeLabel(k) : k}</td><td className="border border-stone-400 px-1 text-right font-mono">{v}</td><td className="border border-stone-400 px-1">&nbsp;</td></tr>)}</tbody>
      </table>
      <div className="grid grid-cols-2 gap-4 text-[10px] text-center mt-5"><div className="border-t border-stone-700 pt-0.5">Cutting master</div><div className="border-t border-stone-700 pt-0.5">Production manager</div></div>
      <div className="text-[9px] text-stone-500 mt-1">Scan this QR in the T&amp;P app (Cutting → Scan bundle) to verify and approve.</div>
    </div>
  );
  return (
    <PrintSheet>
      <div className="no-print sticky top-0 z-10 bg-stone-100 border-b border-stone-300 px-4 py-2 flex items-center gap-2 flex-wrap">
        <Btn onClick={() => window.print()}><Printer size={14} /> Print tag</Btn>
        <label className="text-xs text-stone-600 flex items-center gap-1">Copies <select className="border border-stone-300 rounded px-1 py-0.5 text-sm" value={copies} onChange={(e) => setCopies(Number(e.target.value))}>{[1, 2, 4, 6].map((n) => <option key={n}>{n}</option>)}</select></label>
        <span className="text-sm text-stone-600 px-2">Bundle tag — {orderNo} · {entry.item_description}</span>
        <span className="flex-1" />
        <Btn variant="ghost" onClick={onClose}>Close</Btn>
      </div>
      <div className="p-4 flex flex-wrap gap-4">{Array.from({ length: copies }).map((_, i) => tag(i))}</div>
    </PrintSheet>
  );
}

// ---------------------------------------------------------------- hand-over to a team lead
export function HandoverPanel({ entry, rows, teamLeads, profile, canAdd, onChanged }) {
  const total = totalOf(entry.sizes), given = rows.reduce((t, r) => t + (Number(r.qty) || 0), 0), left = Math.max(0, total - given);
  const [lead, setLead] = useState(""), [other, setOther] = useState(""), [qty, setQty] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const canRemove = ["admin", "hr", "gm", "pm"].includes(profile?.role);
  const add = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("cutting_handover_add", { p_entry: entry.id, p_team_lead: lead && lead !== "other" ? lead : null, p_name: lead === "other" ? other : null, p_qty: Number(qty) || 0, p_note: note || null });
    setBusy(false);
    if (error || data?.ok === false) return alert(error?.message ? `${error.message} (run migration_90.sql)` : data.error);
    setQty(""); setNote(""); onChanged?.();
  };
  const remove = async (r) => {
    if (!window.confirm(`Remove the hand-over of ${r.qty} pcs to ${r.team_lead_name}?`)) return;
    const { data, error } = await supabase.rpc("cutting_handover_remove", { p_id: r.id });
    if (error || data?.ok === false) return alert(error?.message || data.error);
    onChanged?.();
  };
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 p-3" data-testid="handover-panel">
      <div className="flex items-center gap-2 text-sm font-semibold mb-2"><Truck size={14} /> Hand over to stitching team lead
        <span className="ml-auto text-xs font-normal text-stone-600">Handed over <b className="font-mono">{given}</b> of <b className="font-mono">{total}</b> · <b className={left ? "text-amber-700" : "text-emerald-700"}>{left ? `${left} still with cutting` : "all handed over"}</b></span></div>
      {rows.length > 0 && (
        <table className="w-full text-xs mb-2"><tbody>
          {rows.map((r) => <tr key={r.id} className="border-b border-stone-200"><td className="py-1 font-medium">{r.team_lead_name}</td><td className="py-1 text-right font-mono">{r.qty} pcs</td><td className="py-1 text-stone-500 pl-2">{new Date(r.handed_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}{r.handed_by ? ` · by ${r.handed_by}` : ""}{r.note ? ` · ${r.note}` : ""}</td><td className="w-6">{canRemove && <button className="text-stone-400 hover:text-rose-600" onClick={() => remove(r)} aria-label="Remove hand-over"><Trash2 size={12} /></button>}</td></tr>)}
        </tbody></table>
      )}
      {canAdd && left > 0 && (
        <div className="flex flex-wrap gap-2 items-end">
          <label className="text-xs text-stone-600">Team leader
            <select className={inputCls} value={lead} onChange={(e) => setLead(e.target.value)} data-testid="handover-lead"><option value="">— select —</option>{teamLeads.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="other">Other (type name)…</option></select></label>
          {lead === "other" && <label className="text-xs text-stone-600">Name<input className={inputCls} value={other} onChange={(e) => setOther(e.target.value)} placeholder="Team leader name" /></label>}
          <label className="text-xs text-stone-600">Count<input className={inputCls + " w-24"} type="number" min="1" max={left} value={qty} onChange={(e) => setQty(e.target.value)} placeholder={`max ${left}`} data-testid="handover-qty" /></label>
          <label className="text-xs text-stone-600 flex-1 min-w-[8rem]">Note<input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="optional" /></label>
          <span data-testid="handover-add"><Btn disabled={busy || !qty || !lead || (lead === "other" && !other.trim())} onClick={add}>Hand over</Btn></span>
          <button type="button" className="text-xs text-indigo-700 underline" onClick={() => setQty(String(left))}>all {left}</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- scan / verify / approve
export function BundleScan({ entries, orderOf, sizeLabel, profile, canApprove, handovers, teamLeads, initial, onApprove, onReject, onChanged, onClose }) {
  const [info, setInfo] = useState(initial || null);        // what the scanned QR said
  const [entryId, setEntryId] = useState(null);
  const [manual, setManual] = useState("");
  const [err, setErr] = useState("");
  const [cam, setCam] = useState(false);
  const videoRef = useRef(null);
  const find = (parsed) => {
    const e = entries.find((x) => bundleCode(x) === parsed.code);
    if (!e) { setErr(`No cutting entry found for bundle ${parsed.code}. (Is it already deleted?)`); return; }
    setErr(""); setInfo(parsed); setEntryId(e.id); setCam(false);
  };
  useEffect(() => { if (initial) find(initial); /* eslint-disable-next-line */ }, []);
  // camera scanning (Chrome / Android). Elsewhere: use the phone camera app — the QR opens this screen — or type the code.
  useEffect(() => {
    if (!cam) return undefined;
    let stop = false, stream = null, timer = null;
    (async () => {
      try {
        if (!("BarcodeDetector" in window)) { setErr("This browser can't scan inside the app. Scan the tag with the phone's camera app (the link opens here), or type the bundle code."); setCam(false); return; }
        const det = new window.BarcodeDetector({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
        const tick = async () => {
          if (stop) return;
          try { const r = await det.detect(videoRef.current); if (r[0]) { const p = parseBundleText(r[0].rawValue); if (p) { find(p); return; } } } catch { /* keep trying */ }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch (e) { setErr("Couldn't open the camera: " + (e.message || e)); setCam(false); }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line
  }, [cam]);

  const entry = entries.find((e) => e.id === entryId);
  return (
    <Modal title={entry ? `Verify bundle #${bundleCode(entry)}` : "Scan bundle QR"} onClose={onClose}>
      <div className="p-4 space-y-3" data-testid="bundle-scan">
        {!entry && <>
          <p className="text-xs text-stone-500">Scan the QR on the bundle tag, or type the 8-character bundle code printed on it.</p>
          {cam && <video ref={videoRef} className="w-full rounded-lg bg-black aspect-video" playsInline muted />}
          <div className="flex gap-2 flex-wrap"><Btn onClick={() => { setErr(""); setCam(!cam); }}><ScanLine size={14} /> {cam ? "Stop camera" : "Scan with camera"}</Btn></div>
          <div className="flex gap-2"><input className={inputCls} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Bundle code, e.g. 3FA81C2D" data-testid="bundle-code-input" />
            <span data-testid="bundle-code-go"><Btn onClick={() => { const p = parseBundleText(manual); p ? find(p) : setErr("That isn't a bundle code."); }}>Open</Btn></span></div>
          {err && <p className="text-xs text-rose-700">{err}</p>}
        </>}
        {entry && <Verify entry={entry} info={info} order={orderOf(entry.order_id)} sizeLabel={sizeLabel} canApprove={canApprove} profile={profile}
          rows={handovers.filter((h) => h.cutting_entry_id === entry.id)} teamLeads={teamLeads} onApprove={onApprove} onReject={onReject} onChanged={onChanged} onClose={onClose} />}
      </div>
    </Modal>
  );
}

function Verify({ entry, info, order, sizeLabel, canApprove, profile, rows, teamLeads, onApprove, onReject, onChanged, onClose }) {
  const sizes = Object.entries(entry.sizes || {}).filter(([, v]) => Number(v) > 0);
  const [counted, setCounted] = useState({});
  const [orderOk, setOrderOk] = useState(false);
  const total = totalOf(entry.sizes);
  const allEntered = sizes.every(([k]) => counted[k] !== undefined && counted[k] !== "");
  const allMatch = allEntered && sizes.every(([k, v]) => Number(counted[k]) === Number(v));
  const countedTotal = sizes.reduce((t, [k]) => t + (Number(counted[k]) || 0), 0);
  // the printed tag vs the entry as it is now
  const tagStale = info && ((info.qty != null && info.qty !== total) || (info.sizes != null && info.sizes !== sizes.map(([k, v]) => `${k}:${v}`).join(",")));
  const sameOrder = !info?.order || !order?.order_number || info.order === String(order.order_number).replace(/[^A-Za-z0-9-]/g, "");
  const pending = entry.status === "Submitted";
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-stone-200 p-3 text-sm">
        <div className="flex items-center justify-between"><b>{order?.order_number || "Order"}</b><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${entry.status === "Approved" ? "bg-emerald-100 text-emerald-800" : entry.status === "Rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>{entry.status}</span></div>
        <div className="text-xs text-stone-500">{order?.customer_name} · {entry.item_description} · cut on {entry.cut_date}{entry.submitted_by ? ` by ${entry.submitted_by}` : ""}</div>
        <div className="mt-1">Total cut: <b className="font-mono text-base">{total}</b> pcs</div>
      </div>
      {!sameOrder && <p className="text-xs rounded bg-rose-50 border border-rose-200 text-rose-800 p-2">The tag says order <b>{info.order}</b> but this entry belongs to <b>{order?.order_number}</b>. Check the bundle.</p>}
      {tagStale && <p className="text-xs rounded bg-amber-50 border border-amber-300 text-amber-900 p-2" data-testid="tag-stale">This tag was printed with {info.qty} pcs, but the entry now says {total} pcs. The count was changed after the tag was printed — re-print the tag.</p>}
      {pending && canApprove && <>
        <div className="text-xs font-medium text-stone-600">Count the pieces in the bundle, size by size</div>
        <table className="w-full text-sm"><thead><tr className="text-xs text-stone-500"><th className="text-left">Size</th><th className="text-right">As cut</th><th className="text-right w-28">Counted</th></tr></thead>
          <tbody>{sizes.map(([k, v]) => { const c = counted[k]; const bad = c !== undefined && c !== "" && Number(c) !== Number(v); return (
            <tr key={k} className="border-t border-stone-100"><td className="py-1">{sizeLabel(k)}</td><td className="py-1 text-right font-mono">{v}</td>
              <td className="py-1 text-right"><input type="number" min="0" className={`${inputCls} w-24 text-right ${bad ? "border-rose-400 bg-rose-50" : ""}`} value={c ?? ""} onChange={(e) => setCounted({ ...counted, [k]: e.target.value })} data-count-size={k} /></td></tr>); })}
            <tr className="border-t border-stone-300 font-semibold"><td>Total</td><td className="text-right font-mono">{total}</td><td className="text-right font-mono">{countedTotal}</td></tr></tbody></table>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={orderOk} onChange={(e) => setOrderOk(e.target.checked)} data-testid="order-ok" /> Order <b>{order?.order_number}</b> and item <b>{entry.item_description}</b> match the bundle.</label>
        {allEntered && !allMatch && <p className="text-xs text-rose-700" data-testid="count-mismatch">Count does not match ({countedTotal} counted vs {total} cut). Recount, or reject and send it back to the cutting master.</p>}
        <div className="flex gap-2 justify-end">
          <Btn variant="ghost" onClick={() => onReject(entry)}><X size={13} /> Reject &amp; send back</Btn>
          <span data-testid="verify-approve"><Btn disabled={!(allMatch && orderOk)} onClick={async () => { await onApprove(entry); }}><Check size={13} /> Count matches — Approve</Btn></span>
        </div>
      </>}
      {pending && !canApprove && <p className="text-xs text-stone-500">Waiting for the production manager to verify this bundle.</p>}
      {entry.status === "Approved" && <HandoverPanel entry={entry} rows={rows} teamLeads={teamLeads} profile={profile} canAdd={["admin", "hr", "gm", "pm", "cutting_master", "cutting"].includes(profile?.role)} onChanged={onChanged} />}
      {entry.status === "Rejected" && <p className="text-xs text-rose-700">Rejected: {entry.reject_reason || "—"}</p>}
      <div className="flex justify-end"><Btn variant="ghost" onClick={onClose}>Close</Btn></div>
    </div>
  );
}
