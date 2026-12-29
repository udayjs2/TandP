import { useEffect, useState } from "react";
import { Printer, X } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Btn } from "./ui";
import PrintSheet, { PrintFrame, PrintHeader } from "./PrintSheet";
import { GarmentArt, Swatch, swatchesFor, SignedImg } from "./GarmentArt";
import { toPlain, totalOf } from "./SizePlan";
import { patchText, kindOf, KIND_LABEL, variantsOf, styleTitle, otherLabel, otherItemOf, STRIPE_PLACES, isBottom, stripePlace } from "../lib/orderSpec";
import { sortSizes } from "../lib/measurements";
import { garmentNameForPrefix } from "../lib/garments";

export const MODE_TITLE = { job: "PRODUCTION JOB CARD", cutting: "CUTTING SHEET", measure: "SIZE & CUTTING REQUIREMENT" };

// one block per garment: picture(s), colour chips and the spec as a table
export function GarmentBlock({ kind, spec, photos = [], small = false }) {
  if (!spec || spec.enabled === false) return null;
  const rows = kind === "tshirt"
    ? [["T-shirt type", spec.tshirt_type || "—"], ["Collar type", spec.collar_type || "—"], ["Sleeves", spec.sleeve_length === "full" ? "Full sleeve (full hands)" : "Half sleeve"], ["Fabric", `${spec.fabric_type || "—"}${spec.gsm ? `, ${spec.gsm} GSM` : ""}`], ["Fabric colour", spec.multi_color ? [spec.color_upper, spec.block_layout === "three" ? spec.color_mid : null, spec.color_lower].filter(Boolean).join(" / ") + " (colour blocks)" : spec.color], ["Sleeves", spec.sleeve_color || "Same as body"], ["Collar", spec.collar_color || spec.color], ["Cuffs", spec.cuff_color || spec.collar_color || spec.color], ["Placket", spec.placket_color || spec.color], ["Collar tipping", spec.tipping ? `${spec.tipping_color || "colour?"}, ${(spec.collar_tipping_type || spec.tipping_type) === "double" ? "double" : "single"} stripe` : "No"], ["Cuff tipping", spec.tipping ? `${spec.cuff_tipping_color || spec.tipping_color || "colour?"}, ${(spec.cuff_tipping_type || spec.tipping_type) === "double" ? "double" : "single"} stripe` : "No"], ["Stripes", spec.tee_stripes ? `${spec.tee_stripe_count || 1} × ${spec.tee_stripe_color || "colour?"} — ${{ chest: "across chest", sleeves: "on sleeves", both: "chest and sleeves" }[spec.tee_stripe_place || "chest"]}` : "No"]]
    : [["Fabric", `${spec.fabric_type || "—"}${spec.gsm ? `, ${spec.gsm} GSM` : ""}`], ["Fabric colour", spec.color], ["Waist", spec.closure === "elastic" ? "Elastic" : "Zip & button"], ["Patch", spec.patch ? patchText(spec) : "No"], ["Stripes", spec.stripes ? `Yes — ${spec.stripe_color || "colour?"}, ${spec.stripe_count || 1} line(s) each side` : "No"], ["Zero piping", spec.piping ? `Yes — ${spec.piping_color || "colour?"}` : "No"]];
  return (
    <div className="avoid-break border border-stone-400 rounded p-2 flex gap-3 items-start" data-garment-block={kind}>
      <div className="text-center shrink-0">
        <GarmentArt kind={kind} spec={spec} width={small ? 120 : kind === "tshirt" ? 150 : 110} />
        <div className="text-[10px] text-stone-500">Illustration</div>
      </div>
      {photos.length > 0 && <div className="shrink-0 space-y-1">{photos.slice(0, 2).map((p) => <SignedImg key={p} path={p} className="w-28 h-28 object-cover border border-stone-300" />)}<div className="text-[10px] text-stone-500 text-center">Sample photo</div></div>}
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm mb-1">{styleTitle(kind, spec)}</div>
        <table className="w-full text-xs border-collapse">
          <tbody>{rows.map(([k, v]) => <tr key={k}><td className="border border-stone-300 px-1.5 py-0.5 bg-stone-50 w-28">{k}</td><td className="border border-stone-300 px-1.5 py-0.5 font-medium">{v || "—"}</td></tr>)}</tbody>
        </table>
        <div className="flex flex-wrap gap-1 mt-1.5">{swatchesFor(kind, spec).map(([l, n, h]) => <Swatch key={l} label={l} name={n} hex={h} />)}</div>
        {spec.note && <p className="text-xs mt-1.5"><b>Note:</b> {spec.note}</p>}
      </div>
    </div>
  );
}

// other garments (shorts, skirt, shirt, coat, chudidhar, safari, custom)
export function OtherBlock({ other, photos = [] }) {
  if (!other || other.enabled === false) return null;
  const rows = [["Quantity", other.qty ? `${other.qty} pcs` : "—"], ["Fabric", `${other.fabric_type || "—"}${other.gsm ? `, ${other.gsm} GSM` : ""}`], ["Fabric colour", other.color], ["Contrast colour", other.trim_color], ["Patch", other.patch && isBottom(other) ? patchText(other) : ""], ["Fabric per piece", other.m_per_piece ? `${other.m_per_piece} m` : ""], ["Stripes", other.stripes ? `${other.stripe_count || 1} × ${other.stripe_color || "colour?"} — ${STRIPE_PLACES[isBottom(other) ? "bottom" : "top"].find(([v]) => v === stripePlace(other))?.[1]}` : ""]].filter(([, v]) => v);
  return (
    <div className="avoid-break border border-stone-400 rounded p-2 flex gap-3 items-start" data-garment-block="other">
      <div className="text-center shrink-0"><GarmentArt kind="other" spec={other} width={120} /><div className="text-[10px] text-stone-500">Illustration</div></div>
      {photos.length > 0 && <div className="shrink-0 space-y-1">{photos.slice(0, 2).map((p) => <SignedImg key={p} path={p} className="w-28 h-28 object-cover border border-stone-300" />)}<div className="text-[10px] text-stone-500 text-center">Sample photo</div></div>}
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm mb-1">{otherLabel(other)}</div>
        <table className="w-full text-xs border-collapse"><tbody>{rows.map(([k, v]) => <tr key={k}><td className="border border-stone-300 px-1.5 py-0.5 bg-stone-50 w-28">{k}</td><td className="border border-stone-300 px-1.5 py-0.5 font-medium">{v}</td></tr>)}</tbody></table>
        <div className="flex flex-wrap gap-1 mt-1.5"><Swatch label="Fabric" name={other.color} hex={other.color_hex} />{other.trim_color && <Swatch label="Contrast" name={other.trim_color} hex={other.trim_color_hex} />}{other.stripes && <Swatch label="Stripes" name={other.stripe_color} hex={other.stripe_color_hex} />}</div>
        {other.note && <p className="text-xs mt-1.5"><b>Note:</b> {other.note}</p>}
      </div>
    </div>
  );
}

// horizontal size table: sizes as columns, rows = Planned / Cut / Balance (any subset)
export function SizeTable({ title, rows }) {
  const sizes = sortSizes([...new Set(rows.flatMap((r) => Object.keys(r.values || {})))]);
  if (!sizes.length) return null;
  return (
    <div className="avoid-break" data-size-table>
      {title && <div className="text-xs font-bold mb-0.5">{title}</div>}
      <table className="w-full text-xs border-collapse">
        <thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1.5 py-1 text-left">Size</th>{sizes.map((s) => <th key={s} className="border border-stone-400 px-1 py-1 text-center font-mono">{s}</th>)}<th className="border border-stone-400 px-1.5 py-1 text-center">Total</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={r.bold ? "font-bold" : ""}>
              <td className="border border-stone-400 px-1.5 py-1">{r.label}</td>
              {sizes.map((s) => <td key={s} className="border border-stone-400 px-1 py-1 text-center font-mono">{r.values[s] ?? ""}</td>)}
              <td className="border border-stone-400 px-1.5 py-1 text-center font-mono font-semibold">{totalOf(r.values)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderPrintModal({ orderId, mode = "job", measure = null, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    (async () => {
      const [{ data: o }, { data: sp }, { data: pl }, { data: en }, { data: us }, { data: fb }, { data: st }] = await Promise.all([
        supabase.from("orders").select("id, order_number, customer_name, due_date, order_date, status, items").eq("id", orderId).single(),
        supabase.from("order_specs").select("*").eq("order_id", orderId).maybeSingle(),
        supabase.from("order_cutting_plans").select("*").eq("order_id", orderId),
        supabase.from("cutting_entries").select("*").eq("order_id", orderId).order("cut_date"),
        supabase.from("fabric_usage").select("cutting_entry_id, fabric_id, kg_used, meters_used, part, restored").eq("order_id", orderId),
        supabase.from("inventory_fabric").select("id, fabric_type, color, weight_gsm"),
        supabase.from("settings").select("*").eq("id", 1).single(),
      ]);
      setD({ o, sp, pl: pl || [], en: (en || []).filter((e) => e.status !== "Rejected"), us: (us || []).filter((u) => !u.restored), fb: fb || [], st: st || {} });
    })();
  }, [orderId]);
  if (!d || !d.o) return null;
  const { o, sp, pl, en, us, fb, st } = d;
  const spec = sp?.spec || {};
  const photos = sp?.photos || {};
  const kindsOnOrder = ["tshirt", "pant"].filter((k) => spec[k] && spec[k].enabled !== false);
  const planFor = (k) => pl.find((p) => kindOf(p.item_description) === k);
  const cutFor = (k) => { const m = {}; en.filter((e) => kindOf(e.item_description) === k).forEach((e) => Object.entries(toPlain(e.sizes)).forEach(([s, v]) => (m[s] = (m[s] || 0) + v))); return m; };
  const fabLabel = (id) => { const f = fb.find((x) => x.id === id); return f ? `${f.fabric_type}${f.color ? ` ${f.color}` : ""}${f.weight_gsm ? ` ${f.weight_gsm}gsm` : ""}` : "fabric"; };

  return (
    <PrintSheet>
      <div className="no-print sticky top-0 flex justify-between items-center gap-2 bg-stone-100 border-b border-stone-200 p-2">
        <span className="text-sm text-stone-600 px-2">{MODE_TITLE[mode]} — {o.order_number}</span>
        <div className="flex gap-2"><Btn variant="ghost" onClick={onClose}><X size={14} /> Close</Btn><Btn onClick={() => window.print()}><Printer size={14} /> Print / Save PDF</Btn></div>
      </div>
      <div id="print-order-sheet" className="print-page max-w-3xl mx-auto p-4 text-[12.5px]" data-print-mode={mode}>
        <PrintFrame header={<PrintHeader name={st.business_name || "T AND P TEXTILES"} address={st.address} phone={st.phone} gstin={st.gstin} />}>
          <h2 className="text-center text-base font-bold tracking-wide mb-2">{MODE_TITLE[mode]}</h2>
          <table className="w-full text-xs border-collapse mb-3">
            <tbody>
              <tr><td className="border border-stone-400 px-2 py-1 bg-stone-50 w-24">Order no.</td><td className="border border-stone-400 px-2 py-1 font-semibold">{o.order_number}</td><td className="border border-stone-400 px-2 py-1 bg-stone-50 w-24">Customer</td><td className="border border-stone-400 px-2 py-1 font-semibold">{o.customer_name}</td></tr>
              <tr><td className="border border-stone-400 px-2 py-1 bg-stone-50">Order date</td><td className="border border-stone-400 px-2 py-1">{o.order_date || "—"}</td><td className="border border-stone-400 px-2 py-1 bg-stone-50">Due date</td><td className="border border-stone-400 px-2 py-1">{o.due_date || "—"}</td></tr>
              <tr><td className="border border-stone-400 px-2 py-1 bg-stone-50">Items</td><td className="border border-stone-400 px-2 py-1" colSpan={3}>{(o.items || []).map((i) => `${i.description} × ${i.quantity}`).join(", ") || "—"}</td></tr>
            </tbody>
          </table>

          {mode === "measure" && measure ? (
            <div className="space-y-3">
              {measure.map((m) => {
                const k = kindOf(m.item);
                return (
                  <div key={m.item} className="space-y-1.5">
                    {k !== "other" && spec[k] && spec[k].enabled !== false ? <GarmentBlock kind={k} spec={spec[k]} photos={photos[k] || []} small /> : k !== "other" ? <div className="flex gap-3 items-center"><GarmentArt kind={k} spec={spec[k] || {}} width={110} /><div className="text-xs text-stone-500">Colours not set on the order spec yet.</div></div> : null}
                    <SizeTable title={`${m.item} — pieces to cut`} rows={[{ label: "Quantity", values: m.counts, bold: true }]} />
                    {m.classRows?.length > 0 && <SizeTable title="Class-wise" rows={m.classRows} />}
                    {m.extra?.length > 0 && <p className="text-xs"><b>Additional items:</b> {m.extra.map((x) => `${x.description} × ${x.quantity}`).join(", ")}</p>}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {kindsOnOrder.map((k) => <GarmentBlock key={k} kind={k} spec={spec[k]} photos={photos[k] || []} />)}
              {variantsOf(spec).map((v) => <GarmentBlock key={v.id} kind={v.kind} spec={v} photos={photos[`v:${v.id}`] || []} />)}
              {(spec.others || []).filter((x) => x && x.enabled !== false).map((x) => <OtherBlock key={x.id} other={x} photos={photos[`other-${x.id}`] || []} />)}
              {kindsOnOrder.length === 0 && !(spec.others || []).some((x) => x && x.enabled !== false) && <p className="text-xs text-amber-700">No order spec entered yet (Orders → Spec).</p>}
              {(() => {
                // every garment on the order: T-shirt, pant, each added garment (shorts, skirt, shirt, coat …) and any other item that has a size plan
                const groups = [];
                const used = new Set();
                ["tshirt", "pant"].forEach((k) => { const pln = planFor(k); groups.push({ key: k, title: variantsOf(spec, k).length ? `${KIND_LABEL[k]} — all styles` : KIND_LABEL[k], plan: pln, cut: cutFor(k) }); variantsOf(spec, k).forEach((v) => { if (v.sizes && Object.keys(v.sizes).length) groups.push({ key: `v-${v.id}`, title: styleTitle(k, v), plan: { sizes: v.sizes }, cut: {} }); }); if (pln) used.add(pln.item_description); en.filter((e) => kindOf(e.item_description) === k).forEach((e) => used.add(e.item_description)); });
                (spec.others || []).filter((x) => x && x.enabled !== false).forEach((x) => {
                  const it = otherItemOf(x, o.items || []); const desc = it?.description || otherLabel(x);
                  const pln = pl.find((r) => r.item_description === desc);
                  const cut = {}; en.filter((e) => e.item_description === desc).forEach((e) => Object.entries(toPlain(e.sizes)).forEach(([sz, v]) => (cut[sz] = (cut[sz] || 0) + v)));
                  groups.push({ key: `o-${x.id}`, title: otherLabel(x), plan: pln, cut }); used.add(desc);
                });
                pl.filter((r) => !used.has(r.item_description)).forEach((r) => {
                  const cut = {}; en.filter((e) => e.item_description === r.item_description).forEach((e) => Object.entries(toPlain(e.sizes)).forEach(([sz, v]) => (cut[sz] = (cut[sz] || 0) + v)));
                  groups.push({ key: `p-${r.id || r.item_description}`, title: r.item_description, plan: r, cut });
                });
                return groups.map(({ key, title, plan, cut }) => {
                  if (!plan && !Object.keys(cut).length) return null;
                  const planned = toPlain(plan?.sizes);
                  const rows = [{ label: "Planned", values: planned }];
                  if (mode === "cutting" || Object.keys(cut).length) {
                    rows.push({ label: "Cut so far", values: cut });
                    const bal = {}; [...new Set([...Object.keys(planned), ...Object.keys(cut)])].forEach((sz) => (bal[sz] = (planned[sz] || 0) - (cut[sz] || 0)));
                    rows.push({ label: "Balance", values: bal, bold: true });
                  }
                  return (
                    <div key={key} className="space-y-1" data-size-group={key}>
                      <SizeTable title={`${title} — size-wise`} rows={rows} />
                      {(plan?.extra || []).length > 0 && <p className="text-xs"><b>Additional items:</b> {plan.extra.map((x) => `${x.description} × ${x.quantity}${x.note ? ` (${x.note})` : ""}`).join(", ")}</p>}
                      {plan?.modified_by && <p className="text-[11px] text-stone-500">Plan adjusted by {plan.modified_by}{plan.modified_at ? ` on ${String(plan.modified_at).slice(0, 10)}` : ""}.</p>}
                    </div>
                  );
                });
              })()}
              {mode === "cutting" && en.length > 0 && (
                <div className="avoid-break">
                  <div className="text-xs font-bold mb-0.5">Cutting entries</div>
                  <table className="w-full text-xs border-collapse">
                    <thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1.5 py-1 text-left">Date</th><th className="border border-stone-400 px-1.5 text-left">Item</th><th className="border border-stone-400 px-1.5 text-left">Sizes cut</th><th className="border border-stone-400 px-1.5 text-left">Fabric used</th><th className="border border-stone-400 px-1.5">Status</th></tr></thead>
                    <tbody>{en.map((e) => (
                      <tr key={e.id}><td className="border border-stone-400 px-1.5 py-1 whitespace-nowrap">{e.cut_date}</td><td className="border border-stone-400 px-1.5">{e.item_description}</td>
                        <td className="border border-stone-400 px-1.5 font-mono">{Object.entries(e.sizes || {}).map(([s, q]) => `${s}:${q}`).join("  ")}</td>
                        <td className="border border-stone-400 px-1.5">{us.filter((u) => u.cutting_entry_id === e.id).map((u) => `${fabLabel(u.fabric_id)} ${Number(u.kg_used) || 0}kg${u.part ? ` (${u.part})` : ""}`).join("; ") || "—"}</td>
                        <td className="border border-stone-400 px-1.5 text-center">{e.status}</td></tr>))}</tbody>
                  </table>
                </div>
              )}
              {(sp?.requirements || []).length > 0 && (
                <div className="avoid-break" data-print-requirements>
                  <div className="text-xs font-bold mb-0.5">Material requirement</div>
                  <table className="w-full text-xs border-collapse">
                    <thead><tr className="bg-stone-100"><th className="border border-stone-400 px-1.5 py-1 text-left">Item</th><th className="border border-stone-400 px-1.5 text-right">Required</th><th className="border border-stone-400 px-1.5 text-right">In stock</th><th className="border border-stone-400 px-1.5 text-right">Short</th></tr></thead>
                    <tbody>{sp.requirements.map((l, i) => <tr key={i}><td className="border border-stone-400 px-1.5 py-0.5">{l.label}</td><td className="border border-stone-400 px-1.5 text-right font-mono">{l.required} {l.unit}</td><td className="border border-stone-400 px-1.5 text-right font-mono">{l.have}</td><td className="border border-stone-400 px-1.5 text-right font-mono">{l.short > 0 ? l.short : "—"}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="avoid-break mt-3 grid grid-cols-3 gap-6 text-xs text-center">
            {(mode === "cutting" ? ["Cutting master", "Production manager", "Team lead (received)"] : mode === "measure" ? ["Prepared by", "Cutting master (received)", "Production manager"] : ["Prepared by", "Production manager", "Team lead"]).map((s) => <div key={s} className="border-t border-stone-700 pt-1">{s}</div>)}
          </div>
        </PrintFrame>
      </div>
    </PrintSheet>
  );
}
