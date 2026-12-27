import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Save, Printer, X, Calculator, Pencil } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { fmtMoney } from "../lib/helpers";
import { garmentsOf, baseGarment, FINISHES, estimateLine, buildHistory } from "../lib/estimate";
import { itemsFromEstimate } from "../lib/rateCard";
import EstimateLook from "./EstimateLook";
import { AskDocKind, SetPrices, cleanTiers } from "./Quotations";
import { GarmentArt, Swatch } from "./GarmentArt";
import { LOOK_BLANK, lookOf, lookSnapshot, lookChips } from "../lib/estimateLook";

// CRM & Sales → Price Estimate: pick garment, fabric, plain / design / sublimation and quantity → price per dress.
const blank = () => ({ garment: "tshirt", fsrc: "inventory", fabricKey: "", finish: "plain", qty: "", fabricQty: "", perUnit: "", final: "", ...LOOK_BLANK, tiers: [] });
const LBL = { fabric: "Fabric", stitching: "Stitching", printing: "Printing", elastic: "Elastic", drawcord: "Drawcord", collar_cuff: "Collar & cuff", accessories: "Accessories", electricity: "Power bill", transport: "Transport", finish: "Design / sublimation extra" };

export default function PriceEstimate({ profile }) {
  const [data, setData] = useState(null);
  const [hist, setHist] = useState(null);
  const [err, setErr] = useState("");
  const [customer, setCustomer] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState([blank()]);
  const [saved, setSaved] = useState([]);
  const [print, setPrint] = useState(null);
  const [biz, setBiz] = useState({});
  const [msg, setMsg] = useState("");
  const [editId, setEditId] = useState(null);

  const loadSaved = async () => { const { data: r } = await supabase.from("price_estimates").select("*").order("created_at", { ascending: false }).limit(30); setSaved(r || []); };
  const loadData = async () => { const { data: d, error } = await supabase.rpc("estimate_data"); if (error) setErr(`${error.message} (run migration_107.sql – migration_110.sql)`); else { setErr(""); setData(d); } };
  useEffect(() => {
    (async () => {
      await loadData();
      const { data: hr } = await supabase.rpc("estimate_history"); setHist(buildHistory(hr || []));
      const { data: b } = await supabase.from("settings").select("*").eq("id", 1).maybeSingle(); setBiz(b || {});
    })();
    loadSaved();
  }, []);

  const fabrics = data?.fabrics || [];
  const calc = useMemo(() => lines.map((l) => {
    const fab = fabrics.find((f) => f.key === l.fabricKey);
    const e = estimateLine(data?.settings, fab, l, hist);
    const price = l.final !== "" && Number(l.final) > 0 ? Number(l.final) : e.quote;
    const qty = Number(l.qty) || 0;
    return { ...e, fab, price, qty, total: price * qty, below: price < e.minimum };
  }), [lines, fabrics, data, hist]);
  const grand = calc.reduce((t, c) => t + c.total, 0);
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const s = data?.settings || {};
  const GARMENTS = garmentsOf(s);
  const isMaterial = (f) => f?.source === "swatch";
  const srcOf = (l) => (l.fabricKey ? (String(l.fabricKey).startsWith("sw-") ? "material" : "inventory") : l.fsrc || "inventory");

  const addSwatchColor = async (fab, name) => {
    if (!fab?.sw_id || !name) return;
    const colors = [...new Set([...(fab.colors || []), name])];
    const { error } = await supabase.from("estimate_fabrics").update({ colors, updated_at: new Date().toISOString() }).eq("id", fab.sw_id);
    setMsg(error ? error.message : `${name} added to ${fab.label}.`); if (!error) loadData();
  };
  const lineNo = (i) => `Line ${i + 1}`;
  const save = async () => {
    setMsg("");
    // a line with nothing filled in is ignored; a half-filled line stops the save so nothing is dropped silently
    const used = lines.map((l, i) => ({ l, c: calc[i], i })).filter(({ l }) => l.fabricKey || Number(l.qty) > 0);
    const bad = used.find(({ l, c }) => !l.fabricKey || !(c.qty > 0));
    if (!used.length) return setMsg("Add at least one line with a fabric and a quantity.");
    if (bad) return setMsg(`${lineNo(bad.i)} is incomplete — choose the fabric and enter the quantity, or remove that line.`);
    const payload = { customer: customer.trim() || null, note: note.trim() || null, created_by_name: profile?.name || null,
      lines: used.map(({ l, c }) => ({ garment: l.garment, finish: l.finish, fabric: c.fab.label, color: l.color || null, look: lookSnapshot(baseGarment(s, l.garment), l), tiers: cleanTiers(l.tiers), unit: c.unit, rate: c.rate, fabric_per_piece: c.perPiece, parts: c.parts, cost: c.cost, minimum: c.minimum, quote: c.quote, price: c.price, qty: c.qty, total: c.total,
        input: { garment: l.garment, fsrc: srcOf(l), fabricKey: l.fabricKey, ...lookOf(l), finish: l.finish, qty: l.qty, fabricQty: l.fabricQty, perUnit: l.perUnit, final: l.final, tiers: l.tiers || [] } })),
      totals: { total: used.reduce((t, { c }) => t + c.total, 0), pieces: used.reduce((t, { c }) => t + c.qty, 0), items: used.length } };
    const { data: savedRow, error } = editId ? await supabase.from("price_estimates").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", editId).select("id").single() : await supabase.from("price_estimates").insert(payload).select("id").single();
    if (error) return setMsg(error.message);
    // the saved prices become this customer's own rate card (used by the quotation and the order agreement; editable under Rate Card)
    let rcNote = "";
    const estId = editId || savedRow?.id;
    if (payload.customer && estId) {
      const items = itemsFromEstimate(payload.lines, gname, fname);
      if (items.length) {
        const { error: re } = await supabase.rpc("save_estimate_rate_card", { p_estimate: estId, p_customer: payload.customer, p_items: items });
        rcNote = re ? ` Couldn't update the customer rate card (${re.message}).` : ` ${payload.customer}'s rate card was updated (CRM & Sales → Rate Card).`;
      }
    } else if (!payload.customer) rcNote = " Enter a customer name to also make that customer's rate card.";
    setMsg(`${editId ? "Estimate updated" : "Estimate saved"} with ${used.length} item${used.length > 1 ? "s" : ""} — total ${fmtMoney(payload.totals.total)}.${rcNote}`);
    setEditId(null); setCustomer(""); setNote(""); setLines([blank()]); loadSaved();
  };
  const startEdit = (e) => {
    const ls = (e.lines || []).map((l) => {
      if (l.input) return { ...blank(), ...l.input };
      const f = fabrics.find((x) => x.label === l.fabric);
      return { ...blank(), garment: l.garment, finish: l.finish, qty: String(l.qty || ""), fabricKey: f?.key || "", final: String(l.price || "") };
    });
    setEditId(e.id); setCustomer(e.customer || ""); setNote(e.note || ""); setLines(ls.length ? ls : [blank()]); setMsg(`Editing the estimate for ${e.customer || "—"} — change it and press Update.`);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };
  const cancelEdit = () => { setEditId(null); setCustomer(""); setNote(""); setLines([blank()]); setMsg(""); };
  const delSaved = async (e) => {
    if (!confirm(`Delete the estimate for ${e.customer || "—"} (${fmtMoney(e.totals?.total)})?`)) return;
    const { error } = await supabase.from("price_estimates").delete().eq("id", e.id);
    setMsg(error ? error.message : "Estimate deleted."); if (!error) { if (editId === e.id) cancelEdit(); loadSaved(); }
  };
  const gname = (g) => (GARMENTS.find((x) => x[0] === g) || [])[1] || g;
  const fname = (f) => (FINISHES.find((x) => x[0] === f) || [])[1] || f;
  const printCurrent = () => {
    const rows = lines.map((l, i) => ({ l, c: calc[i] })).filter(({ l, c }) => l.fabricKey && c.qty > 0);
    if (!rows.length) return alert("Add at least one line with a fabric and a quantity.");
    setPrint({ customer, note, date: new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-"), kind: null, lines: rows.map(({ l, c }) => ({ garment: l.garment, finish: l.finish, fabric: c.fab.label + (l.color ? ` — ${l.color}` : ""), look: lookSnapshot(baseGarment(s, l.garment), l), tiers: cleanTiers(l.tiers), price: c.price, qty: c.qty, total: c.total })), total: grand });
  };

  return (
    <div className="space-y-4" data-testid="price-estimate">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <Card className="p-4">
        <div className="grid sm:grid-cols-2 gap-x-4">
          <Field label="Customer / enquiry"><input className={inputCls} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Customer name" /></Field>
          <Field label="Note"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></Field>
        </div>
        <div className="space-y-3">
          {lines.map((l, i) => {
            const c = calc[i];
            return (
              <div key={i} className="border border-stone-200 rounded-xl p-3 space-y-2" data-testid="est-line">
                <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-x-3">
                  <Field label="Garment"><select className={inputCls} value={l.garment} onChange={(e) => set(i, { garment: e.target.value, fabricQty: "" })} aria-label="Garment">{GARMENTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
                  <Field label="Fabric from">
                    <div className="flex rounded-lg border border-stone-300 overflow-hidden text-xs mb-1" role="group" aria-label="Fabric source">
                      {[["inventory", "Inventory"], ["material", "Material"]].map(([v, t]) => (
                        <button key={v} type="button" data-testid={`est-src-${v}`} onClick={() => set(i, { fsrc: v, ...(srcOf(l) !== v ? { fabricKey: "" } : {}) })}
                          className={`flex-1 px-2 py-1.5 ${srcOf(l) === v ? "bg-indigo-900 text-white" : "bg-white text-stone-600"}`}>{t}</button>
                      ))}
                    </div>
                    <select className={inputCls} value={l.fabricKey} onChange={(e) => set(i, { fabricKey: e.target.value })} aria-label="Fabric type">
                      <option value="">{srcOf(l) === "material" ? "Select a material…" : "Select from inventory…"}</option>
                      {fabrics.filter((f) => (srcOf(l) === "material") === isMaterial(f)).map((f) => <option key={f.key} value={f.key}>{f.label}{f.piece_cost?.[l.garment] > 0 ? ` — ${fmtMoney(f.piece_cost[l.garment])}/piece` : f.rate > 0 ? ` — ${fmtMoney(f.rate)}/${f.unit}` : f.piece_cost ? "" : " — no rate"}</option>)}
                    </select>
                  </Field>
                  <Field label="Finish"><select className={inputCls} value={l.finish} onChange={(e) => set(i, { finish: e.target.value })} aria-label="Finish">{FINISHES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
                  <Field label="Quantity"><input className={inputCls} inputMode="numeric" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" /></Field>
                  <Field label={`Fabric per piece (${c.unit})`}><input className={inputCls} inputMode="decimal" value={l.fabricQty} onChange={(e) => set(i, { fabricQty: e.target.value, perUnit: "" })} placeholder={String(Math.round(c.perPiece * 1000) / 1000 || "")} aria-label="Fabric per piece" /></Field>
                  <Field label={`Pieces per 1 ${c.unit}`}><input className={inputCls} inputMode="decimal" value={l.perUnit} onChange={(e) => set(i, { perUnit: e.target.value, fabricQty: "" })} placeholder={c.perPiece > 0 ? String(Math.round((1 / c.perPiece) * 100) / 100) : ""} aria-label="Pieces per kg" data-testid="est-perunit" /></Field>
                </div>
                <EstimateLook line={{ ...l, garment: baseGarment(s, l.garment) }} set={(patch) => set(i, patch)} idx={i} fabricColors={c.fab?.colors || []}
                  canAddColor={!!c.fab?.sw_id} onAddColor={(name) => addSwatchColor(c.fab, name)} />
                {l.fabricKey && (
                  <div className="grid lg:grid-cols-[1fr_auto] gap-3 items-start">
                    <div className="text-[11px] text-stone-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      {Object.entries(c.parts).filter(([, v]) => v > 0).map(([k, v]) => <span key={k}>{LBL[k]} {fmtMoney(Math.round(v * 100) / 100)}</span>)}
                      <b className="text-stone-700">Cost {fmtMoney(Math.round(c.cost * 100) / 100)}</b>
                      <span className="text-stone-400" data-testid="est-source">{c.source === "fixed cost per piece" ? `fabric ${fmtMoney(c.parts.fabric)} per piece (fixed cost from the swatch-book entry)` : `fabric per piece ${Math.round(c.perPiece * 1000) / 1000} ${c.unit} (${c.source === "past cutting" ? `from past cutting: ${c.past.pieces} pieces cut` : c.source === "default" ? "default from settings — no past cutting of this fabric" : c.source})`}</span>
                      {c.missingRate && <span className="text-rose-600">this fabric has no rate yet</span>}
                    </div>
                    <div className="flex items-end gap-3 flex-wrap">
                      <div className="text-xs"><div className="text-stone-400">Minimum ({s.profit_pct}% profit)</div><div className="font-mono font-semibold" data-testid="est-min">{fmtMoney(c.minimum)}</div></div>
                      <div className="text-xs"><div className="text-stone-400">Quote (+{s.bargain_pct}% for bargaining)</div><div className="font-mono font-semibold text-indigo-900" data-testid="est-quote">{fmtMoney(c.quote)}</div></div>
                      <Field label="Final price / piece"><input className={inputCls + " w-28"} inputMode="decimal" value={l.final} onChange={(e) => set(i, { final: e.target.value })} placeholder={String(c.quote)} aria-label="Final price per piece" /></Field>
                      <div className="text-xs mb-3"><div className="text-stone-400">Line total</div><div className="font-mono font-semibold" data-testid="est-total">{fmtMoney(c.total)}</div></div>
                    </div>
                  </div>
                )}
                {l.fabricKey && ((l.tiers || []).length > 0
                  ? <SetPrices tiers={l.tiers} onChange={(tiers) => set(i, { tiers })} defaultPrice={c.price || ""} />
                  : <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => set(i, { tiers: [{ label: "", price: c.price || "", qty: "" }] })} data-testid="est-use-sets">Quote a price for each set (LKG, UKG… / 1st to 5th…)</button>)}
                {c.below && l.fabricKey && <p className="text-xs text-rose-700">Below the minimum of {fmtMoney(c.minimum)} — less than {s.profit_pct}% profit on this line.</p>}
                {lines.length > 1 && <button className="text-xs text-stone-400 hover:text-rose-600 inline-flex items-center gap-1" onClick={() => setLines(lines.filter((_, k) => k !== i))}><Trash2 size={12} /> Remove line</button>}
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-2 flex-wrap mt-3">
          <Btn variant="ghost" onClick={() => setLines([...lines, blank()])}><Plus size={14} /> Add another garment</Btn>
          <div className="flex-1" />
          <div className="text-sm">Estimate total (excl. GST): <b className="font-mono" data-testid="est-grand">{fmtMoney(grand)}</b></div>
          <Btn variant="ghost" onClick={printCurrent}><Printer size={14} /> Print</Btn>
          {editId && <Btn variant="ghost" onClick={cancelEdit}><X size={14} /> Cancel edit</Btn>}
          <Btn onClick={save}><Save size={14} /> {editId ? "Update estimate" : "Save estimate"}</Btn>
        </div>
        {msg && <p className="text-xs text-indigo-700 mt-1">{msg}</p>}
        <p className="text-[11px] text-stone-400 mt-2">Cost = fabric + stitching + printing + elastic + drawcord + collar &amp; cuff + accessories + power bill + transport for that garment (set in Estimate Rates) + design / sublimation extra. Minimum = cost + {s.profit_pct}% profit. Quote = minimum + {s.bargain_pct}% so there is room to bargain; if the customer pushes, come down towards the minimum, not below it.</p>
      </Card>
      <p className="text-xs text-stone-500">Fabric types, colours and prices are added in <b>CRM &amp; Sales → Material</b>; inventory fabrics come from Inventory.</p>
      <Card className="p-4">
        <div className="font-semibold mb-2 flex items-center gap-1.5"><Calculator size={15} /> Saved estimates</div>
        {saved.length === 0 ? <p className="text-sm text-stone-400">None yet.</p> : (
          <div className="divide-y divide-stone-100">
            {saved.map((e) => (
              <div key={e.id} className="py-3 text-sm" data-testid="saved-estimate">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex-1 min-w-[12rem] font-medium">{e.customer || "—"} <span className="text-xs text-stone-400 font-normal">· {new Date(e.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-")} · {e.created_by_name || ""} · {(e.lines || []).length} item{(e.lines || []).length === 1 ? "" : "s"}</span></div>
                  <div className="font-mono font-semibold" data-testid="saved-total">{fmtMoney(e.totals?.total)}</div>
                  <Btn variant="ghost" onClick={() => startEdit(e)}><Pencil size={13} /> Edit</Btn>
                  <Btn variant="ghost" onClick={() => setPrint({ customer: e.customer, note: e.note, date: new Date(e.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-"), kind: null, lines: (e.lines || []).map((l) => ({ ...l, fabric: l.fabric + (l.color ? ` — ${l.color}` : "") })), total: e.totals?.total })}><Printer size={13} /> Print</Btn>
                  <button className="text-stone-400 hover:text-rose-600" onClick={() => delSaved(e)} aria-label="Delete estimate"><Trash2 size={14} /></button>
                </div>
                <table className="w-full text-xs mt-1.5 text-stone-600">
                  <tbody>{(e.lines || []).map((l, k) => (
                    <tr key={k} className="border-t border-stone-100" data-testid="saved-line"><td className="py-0.5 pr-2">{gname(l.garment)} · {fname(l.finish)}</td><td className="pr-2">{l.fabric}{l.color ? ` — ${l.color}` : ""}</td><td className="text-right pr-2">{l.qty} × {fmtMoney(l.price)}</td><td className="text-right font-mono">{fmtMoney(l.total)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </Card>
      {print && !print.kind && <AskDocKind onPick={(kind) => setPrint({ ...print, kind })} onClose={() => setPrint(null)} />}
      {print && print.kind && (() => {
        const isQuote = print.kind === "quotation";
        const td = "border border-stone-800 px-2 py-1.5 align-top";
        const hasPic = print.lines.some((l) => l.look);
        // invoice figures: set prices that have a quantity add up; otherwise quantity × price per piece
        const inv = (l) => { const t = (l.tiers || []).filter((x) => x.qty); return t.length ? { qty: t.reduce((n, x) => n + x.qty, 0), amount: t.reduce((n, x) => n + x.qty * x.price, 0), sets: true } : { qty: l.qty, amount: l.total, sets: false }; };
        const invTotal = print.lines.reduce((n, l) => n + inv(l).amount, 0);
        const Pic = ({ l }) => l.look ? <div className="text-center" data-testid="print-picture"><div className="inline-block"><GarmentArt kind={l.look.kind} spec={l.look.spec} width={l.look.kind === "tshirt" ? 84 : 66} /></div>
          <div className="flex flex-wrap gap-0.5 justify-center mt-0.5">{lookChips(l.look.kind === "tshirt" ? "tshirt" : "bottom", l.look.look).map(([lab, n, h]) => <Swatch key={lab} label={lab} name={n} hex={h} />)}</div></div> : null;
        return (
          <PrintSheet>
            <div className="no-print sticky top-0 left-0 z-20 flex justify-end gap-2 bg-stone-100 border-b border-stone-200 p-2">
              <Btn variant="ghost" onClick={() => setPrint({ ...print, kind: null })}>Change quotation / invoice</Btn>
              <Btn variant="ghost" onClick={() => setPrint(null)}><X size={14} /> Close preview</Btn>
              <Btn onClick={() => window.print()}><Printer size={14} /> Print</Btn>
            </div>
            <div className="print-page max-w-2xl mx-auto"><div>
              <PrintFrame header={<PrintHeader name={biz.business_name || "T&P Textiles"} address={biz.address} phone={biz.phone} gstin={biz.gstin} />}>
                <h2 className="text-center text-lg font-bold uppercase tracking-wide mb-4" data-testid="est-doc-title">{isQuote ? "Quotation" : "Invoice"}</h2>
                <p className="text-sm mb-3">{print.customer ? <>To: <b>{print.customer}</b> · </> : null}Date: {print.date}</p>
                <table className="w-full text-sm border border-stone-800 border-collapse mb-3" data-testid="est-print-table">
                  <thead><tr>{["#", hasPic ? "Picture" : null, "Description", ...(isQuote ? ["Price"] : ["Qty", "Rate / piece", "Amount"])].filter(Boolean).map((h, k, arr) => <th key={h} className={`border border-stone-800 px-2 py-1.5 bg-stone-50 ${k >= (hasPic ? 3 : 2) ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
                  <tbody>
                    {print.lines.map((l, i) => {
                      const tiers = l.tiers || [];
                      const x = inv(l);
                      return (
                        <tr key={i}><td className={td}>{i + 1}</td>
                          {hasPic && <td className={td}><Pic l={l} /></td>}
                          <td className={td}>{gname(l.garment)} — {fname(l.finish)}<div className="text-[11px] text-stone-500">{l.fabric}</div>
                            {tiers.length > 0 && <ul className="mt-1 text-[12px]" data-testid="est-print-sets">{tiers.map((t, k) => <li key={k}>{t.label} — <b>{fmtMoney(t.price)}</b>{!isQuote && t.qty ? ` × ${t.qty}` : ""}</li>)}</ul>}</td>
                          {isQuote
                            ? <td className={td + " text-right"}>{tiers.length ? <span className="text-[11px] text-stone-500">per set, as listed</span> : <>{fmtMoney(l.price)}<div className="text-[11px] text-stone-500">per piece</div></>}</td>
                            : <><td className={td + " text-right"}>{x.qty}</td><td className={td + " text-right"}>{x.sets ? "set-wise" : fmtMoney(l.price)}</td><td className={td + " text-right"}>{fmtMoney(x.amount)}</td></>}
                        </tr>
                      );
                    })}
                    {!isQuote && <tr><td colSpan={hasPic ? 5 : 4} className="border border-stone-800 px-2 py-1.5 text-right font-bold">Total</td><td className="border border-stone-800 px-2 py-1.5 text-right font-bold" data-testid="est-print-total">{fmtMoney(invTotal)}</td></tr>}
                  </tbody>
                </table>
                <p className="text-[11px] text-stone-500">{isQuote ? "Quotation only — prices are as listed and exclude GST; no total is calculated." : "Prices exclude GST."} {print.note || ""}</p>
              </PrintFrame>
            </div></div>
          </PrintSheet>
        );
      })()}
    </div>
  );
}
