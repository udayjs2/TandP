import { useCallback, useEffect, useMemo, useState } from "react";
import { Baby, Plus, Trash2, Printer, ImagePlus, Star, X, Search, Barcode, Download } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, WideModal, Field, inputCls, Btn } from "./ui";
import LabelPrintModal from "./LabelPrintModal";
import BarcodeView from "./BarcodeView";
import { NAVY, rs } from "./retail/common";
import { exportKidsPdf, exportKidsXlsx } from "../lib/kidsExport";

const BUCKET = "kids";
// roles that may change the catalogue (everyone else with access just looks)
export const KIDS_MANAGERS = ["admin", "finance", "gm", "pm", "hr", "sales_manager"];
const SIZE_SUGGEST = ["1-2Y", "2-3Y", "3-4Y", "4-5Y", "5-6Y", "6-7Y", "7-8Y", "8-9Y", "9-10Y", "10-11Y", "11-12Y"];

// ---------- data ----------
export function useKids() {
  const [dresses, setDresses] = useState([]);
  const [images, setImages] = useState([]);
  const [sizes, setSizes] = useState([]);
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const [d, i, s] = await Promise.all([
      supabase.from("kids_dresses").select("*").order("sort_order").order("dress_no"),
      supabase.from("kids_dress_images").select("*").order("sort_order").order("created_at"),
      supabase.from("kids_dress_sizes").select("*").order("sort_order").order("size_no"),
    ]);
    const e = d.error || i.error || s.error;
    setErr(e ? e.message + " (run migration_100.sql if the tables are missing)" : "");
    setDresses(d.data || []); setImages(i.data || []); setSizes(s.data || []); setLoaded(true);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel("kids-changes");
    ["kids_dresses", "kids_dress_images", "kids_dress_sizes"].forEach((t) => ch.on("postgres_changes", { event: "*", schema: "public", table: t }, load));
    ch.subscribe();
    return () => supabase.removeChannel(ch);
  }, [load]);
  const items = useMemo(() => dresses.map((d) => {
    const imgs = images.filter((x) => x.dress_id === d.id);
    const sz = sizes.filter((x) => x.dress_id === d.id);
    return { ...d, imgs, sizes: sz, cover: imgs[0]?.url || null, total: sz.reduce((t, x) => t + (Number(x.qty) || 0), 0) };
  }), [dresses, images, sizes]);
  return { items, err, loaded, reload: load };
}

const priceOf = (d, s) => Number(s?.price ?? d.price) || 0;

// downscale a photo before uploading so storage and the page stay light
async function shrink(file, max = 1100) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob || file;
  } catch { return file; }
}

// PDF / Excel download of the stock (photo, name, sizes, counts, prices)
function DownloadButtons({ items }) {
  const [busy, setBusy] = useState("");
  const run = async (kind) => {
    if (!items.length) return alert("Nothing to download yet.");
    setBusy(kind);
    try { await (kind === "pdf" ? exportKidsPdf(items) : exportKidsXlsx(items)); }
    catch (e) { alert(`Couldn't create the ${kind === "pdf" ? "PDF" : "Excel"} file: ${e.message}`); }
    setBusy("");
  };
  return (
    <div className="flex gap-2" data-testid="kids-downloads">
      <Btn variant="ghost" onClick={() => run("pdf")} disabled={!!busy}><Download size={14} /> {busy === "pdf" ? "Preparing…" : "PDF"}</Btn>
      <Btn variant="ghost" onClick={() => run("xlsx")} disabled={!!busy}><Download size={14} /> {busy === "xlsx" ? "Preparing…" : "Excel"}</Btn>
    </div>
  );
}

// ---------- the T&P Kids "web page" ----------
export default function Kids({ profile }) {
  const canEdit = KIDS_MANAGERS.includes(profile?.role);
  const { items, err, loaded, reload } = useKids();
  const [q, setQ] = useState("");
  const [onlyStock, setOnlyStock] = useState(false);
  const [cat, setCat] = useState("");
  const [openId, setOpenId] = useState(null);
  const [labels, setLabels] = useState(null);
  const open = items.find((d) => d.id === openId);

  const shown = items.filter((d) => d.active !== false || canEdit).filter((d) => (!cat || (cat === "__none" ? !d.category : d.category === cat))).filter((d) => (!onlyStock || d.total > 0)
    && (!q.trim() || `${d.name} ${d.description || ""} ${d.sizes.map((s) => s.barcode).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())));
  const cats = [...new Set(items.map((d) => d.category).filter(Boolean))];
  const pieces = items.reduce((t, d) => t + d.total, 0);
  const value = items.reduce((t, d) => t + d.sizes.reduce((s, z) => s + (Number(z.qty) || 0) * priceOf(d, z), 0), 0);

  const addDress = async () => {
    const name = prompt("Name of the new dress");
    if (!name || !name.trim()) return;
    const { data, error } = await supabase.from("kids_dresses").insert({ name: name.trim(), sort_order: items.length + 1 }).select().single();
    if (error) return alert(error.message);
    const rows = SIZE_SUGGEST.slice(0, 8).map((s, i) => ({ dress_id: data.id, size: s, qty: 0, sort_order: i + 1 }));
    const r = await supabase.from("kids_dress_sizes").insert(rows);
    if (r.error) alert(r.error.message);
    await reload();
    setOpenId(data.id);
  };

  const printAll = () => setLabels(items.flatMap((d) => d.sizes.filter((s) => s.barcode).map((s) => ({ code: s.barcode, title: `${d.name} · ${s.size}`, sub: rs(priceOf(d, s)), copies: Math.max(0, Number(s.qty) || 0) }))).filter((l) => l.copies > 0));

  return (
    <div className="space-y-4" data-testid="kids-page">
      <div className="rounded-2xl text-white px-5 py-6 flex flex-wrap items-center justify-between gap-4" style={{ background: `linear-gradient(135deg, ${NAVY}, #3d54b5)` }}>
        <div>
          <div className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Baby size={26} /> T&amp;P Kids</div>
          <p className="text-sm text-white/80 mt-1">Our own kids' wear — photos, sizes, counts and prices. Scan a label in Retail to sell; the count drops here and in Inventory.</p>
        </div>
        <div className="flex gap-3 text-center">
          <div className="bg-white/10 rounded-xl px-4 py-2"><div className="text-xl font-semibold font-mono" data-testid="kids-dress-count">{items.length}</div><div className="text-[11px] uppercase tracking-wide text-white/70">Dresses</div></div>
          <div className="bg-white/10 rounded-xl px-4 py-2"><div className="text-xl font-semibold font-mono" data-testid="kids-piece-count">{pieces}</div><div className="text-[11px] uppercase tracking-wide text-white/70">In stock</div></div>
          {canEdit && <div className="bg-white/10 rounded-xl px-4 py-2"><div className="text-xl font-semibold font-mono">{rs(value)}</div><div className="text-[11px] uppercase tracking-wide text-white/70">Stock value</div></div>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input className={`${inputCls} pl-9`} placeholder="Search dress or barcode…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search dresses" />
        </div>
        <label className="text-sm flex items-center gap-1.5"><input type="checkbox" checked={onlyStock} onChange={(e) => setOnlyStock(e.target.checked)} /> In stock only</label>
        <div className="flex-1" />
        <DownloadButtons items={shown} />
        {canEdit && <Btn variant="ghost" onClick={printAll}><Printer size={14} /> Print all labels</Btn>}
        {canEdit && <span data-testid="kids-add"><Btn onClick={addDress}><Plus size={14} /> Add dress</Btn></span>}
      </div>
      {cats.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="kids-cats">
          {[["", "All"], ...cats.map((c) => [c, c]), ["__none", "Other"]].map(([v, t]) => (
            <button key={v} onClick={() => setCat(v)} className={`text-xs rounded-full px-3 py-1 border ${cat === v ? "text-white border-transparent" : "bg-white text-stone-600 border-stone-300 hover:bg-stone-50"}`} style={cat === v ? { background: NAVY } : undefined}>{t}</button>
          ))}
        </div>
      )}
      {err && <p className="text-sm text-rose-600">{err}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        {shown.map((d) => (
          <button key={d.id} onClick={() => setOpenId(d.id)} data-testid="kids-card" className={`text-left bg-white border border-stone-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md transition ${d.active === false ? "opacity-60" : ""}`}>
            <div className="aspect-[3/4] bg-stone-100 relative">
              {d.cover ? <img src={d.cover} alt={d.name} loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full grid place-items-center text-stone-300"><Baby size={40} /></div>}
              {d.total === 0 && <span className="absolute top-2 left-2 text-[10px] font-semibold bg-rose-600 text-white rounded px-1.5 py-0.5">OUT OF STOCK</span>}
              {d.active === false && <span className="absolute top-2 right-2 text-[10px] font-semibold bg-stone-700 text-white rounded px-1.5 py-0.5">HIDDEN</span>}
            </div>
            <div className="p-2.5">
              <div className="text-sm font-semibold leading-tight line-clamp-2">{d.name}</div>
              <div className="flex items-baseline justify-between mt-1">
                <span className="font-mono text-sm" style={{ color: NAVY }}>{d.price > 0 ? rs(d.price) : <span className="text-amber-700 text-xs">price not set</span>}</span>
                <span className="text-[11px] text-stone-500">{d.total} left</span>
              </div>
              <div className="flex flex-wrap gap-1 mt-1.5">
                {d.sizes.map((s) => (
                  <span key={s.id} className={`text-[10px] rounded px-1 py-0.5 border ${Number(s.qty) > 0 ? "border-indigo-200 bg-indigo-50 text-indigo-900" : "border-stone-200 text-stone-300 line-through"}`}>{s.size}{Number(s.qty) > 0 ? `·${s.qty}` : ""}</span>
                ))}
              </div>
            </div>
          </button>
        ))}
        {loaded && shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm col-span-full">{items.length === 0 ? "No dresses yet." : "Nothing matches."}</Card>}
      </div>

      {open && <DressModal dress={open} canEdit={canEdit} reload={reload} onClose={() => setOpenId(null)} onLabels={setLabels} onDeleted={() => setOpenId(null)} />}
      {labels && <LabelPrintModal lines={labels} onClose={() => setLabels(null)} />}
    </div>
  );
}

// ---------- one dress: photos, details, sizes / counts / prices / barcodes ----------
function DressModal({ dress: d, canEdit, reload, onClose, onLabels, onDeleted }) {
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState(d.cover);
  useEffect(() => { if (!d.imgs.find((i) => i.url === big)) setBig(d.cover); }, [d.imgs, d.cover]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchDress = async (patch) => { const { error } = await supabase.from("kids_dresses").update(patch).eq("id", d.id); if (error) alert(error.message); reload(); };
  const patchSize = async (id, patch) => { const { error } = await supabase.from("kids_dress_sizes").update(patch).eq("id", id); if (error) alert(error.message); reload(); };

  const upload = async (files) => {
    setBusy(true);
    let n = d.imgs.length;
    for (const f of Array.from(files)) {
      const blob = await shrink(f);
      const path = `${d.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
      const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (up.error) { alert(`Couldn't upload ${f.name}: ${up.error.message}`); continue; }
      const url = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      const ins = await supabase.from("kids_dress_images").insert({ dress_id: d.id, url, storage_path: path, sort_order: ++n });
      if (ins.error) alert(ins.error.message);
    }
    setBusy(false); reload();
  };
  const delImage = async (im) => {
    if (!confirm("Delete this photo?")) return;
    if (im.storage_path) await supabase.storage.from(BUCKET).remove([im.storage_path]);
    const { error } = await supabase.from("kids_dress_images").delete().eq("id", im.id);
    if (error) return alert(error.message);
    reload();
  };
  const makeCover = async (im) => {
    const min = Math.min(0, ...d.imgs.map((x) => x.sort_order)) - 1;
    await supabase.from("kids_dress_images").update({ sort_order: min }).eq("id", im.id);
    reload();
  };
  const addSize = async () => {
    const used = new Set(d.sizes.map((s) => s.size));
    const name = prompt("New size (e.g. 9-10Y)", SIZE_SUGGEST.find((s) => !used.has(s)) || "");
    if (!name || !name.trim()) return;
    const { error } = await supabase.from("kids_dress_sizes").insert({ dress_id: d.id, size: name.trim(), qty: 0, sort_order: d.sizes.length + 1 });
    if (error) return alert(error.code === "23505" ? "That size already exists for this dress." : error.message);
    reload();
  };
  const delSize = async (s) => {
    if (!confirm(`Delete size ${s.size} and its count (${s.qty})? Its barcode stops working.`)) return;
    const { error } = await supabase.from("kids_dress_sizes").delete().eq("id", s.id);
    if (error) return alert(error.message);
    reload();
  };
  const delDress = async () => {
    if (!confirm(`Delete "${d.name}" with all its photos, sizes and counts? This cannot be undone.`)) return;
    const paths = d.imgs.map((i) => i.storage_path).filter(Boolean);
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
    const { error } = await supabase.from("kids_dresses").delete().eq("id", d.id);
    if (error) return alert(error.message);
    await reload(); onDeleted();
  };
  const labelLines = (only) => (only || d.sizes).filter((s) => s.barcode).map((s) => ({ code: s.barcode, title: `${d.name} · ${s.size}`, sub: rs(priceOf(d, s)), copies: Math.max(1, Number(s.qty) || 1) }));

  return (
    <WideModal title={d.name} onClose={onClose} wide="max-w-4xl">
      <div className="grid md:grid-cols-[260px_1fr] gap-5" data-testid="kids-detail">
        <div>
          <div className="aspect-[3/4] rounded-xl overflow-hidden bg-stone-100">
            {big ? <img src={big} alt={d.name} className="w-full h-full object-cover" /> : <div className="w-full h-full grid place-items-center text-stone-300"><Baby size={48} /></div>}
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            {d.imgs.map((im, i) => (
              <div key={im.id} className={`relative w-14 h-[72px] rounded-md overflow-hidden border-2 ${im.url === big ? "border-indigo-600" : "border-transparent"}`}>
                <img src={im.url} alt="" className="w-full h-full object-cover cursor-pointer" onClick={() => setBig(im.url)} />
                {canEdit && (
                  <>
                    <button title="Delete photo" aria-label="Delete photo" data-testid="kids-del-img" onClick={() => delImage(im)} className="absolute top-0 right-0 bg-rose-600 text-white rounded-bl p-0.5"><X size={11} /></button>
                    {i > 0 && <button title="Make cover photo" aria-label="Make cover" onClick={() => makeCover(im)} className="absolute bottom-0 left-0 bg-white/90 text-amber-600 rounded-tr p-0.5"><Star size={11} /></button>}
                  </>
                )}
              </div>
            ))}
            {canEdit && (
              <label className="w-14 h-[72px] rounded-md border-2 border-dashed border-stone-300 grid place-items-center text-stone-400 hover:text-indigo-700 hover:border-indigo-400 cursor-pointer" title="Upload photos">
                <ImagePlus size={20} />
                <input type="file" accept="image/*" multiple className="hidden" aria-label="Upload photos" data-testid="kids-upload" disabled={busy} onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
              </label>
            )}
          </div>
          {busy && <p className="text-xs text-stone-500 mt-1">Uploading…</p>}
        </div>

        <div className="space-y-3">
          {canEdit ? (
            <>
              <Field label="Dress name"><input className={inputCls} defaultValue={d.name} key={`n-${d.id}-${d.name}`} data-testid="kids-name" onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && patchDress({ name: e.target.value.trim() })} /></Field>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Field label="Price ₹ (before GST)"><input type="number" min="0" step="any" className={inputCls} defaultValue={d.price} key={`p-${d.id}-${d.price}`} data-testid="kids-price" onBlur={(e) => Number(e.target.value) !== Number(d.price) && patchDress({ price: Number(e.target.value) || 0 })} /></Field>
                <Field label="GST %"><input type="number" min="0" step="any" className={inputCls} placeholder="Retail default" defaultValue={d.gst_rate ?? ""} key={`g-${d.id}-${d.gst_rate}`} onBlur={(e) => patchDress({ gst_rate: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
                <Field label="Category"><input className={inputCls} list="kids-cats" placeholder="e.g. Party wear" defaultValue={d.category || ""} key={`c-${d.id}-${d.category}`} onBlur={(e) => e.target.value.trim() !== (d.category || "") && patchDress({ category: e.target.value.trim() || null })} /><datalist id="kids-cats"><option value="Party wear" /><option value="Traditional" /><option value="Casual" /></datalist></Field>
                <Field label="Show on page"><select className={inputCls} value={d.active === false ? "no" : "yes"} onChange={(e) => patchDress({ active: e.target.value === "yes" })}><option value="yes">Visible</option><option value="no">Hidden</option></select></Field>
              </div>
              <Field label="Description"><textarea rows={2} className={inputCls} defaultValue={d.description || ""} key={`d-${d.id}-${d.description}`} onBlur={(e) => e.target.value !== (d.description || "") && patchDress({ description: e.target.value || null })} /></Field>
            </>
          ) : (
            <div>
              <div className="text-xl font-semibold" style={{ color: NAVY }}>{d.price > 0 ? rs(d.price) : "Price not set"}</div>
              {d.description && <p className="text-sm text-stone-600 mt-1">{d.description}</p>}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <h4 className="text-sm font-semibold">Sizes, counts &amp; barcodes <span className="text-stone-400 font-normal">· {d.total} in stock</span></h4>
              <div className="flex gap-2">
                {canEdit && <Btn variant="ghost" onClick={() => onLabels(labelLines())}><Printer size={13} /> Print labels</Btn>}
                {canEdit && <span data-testid="kids-add-size"><Btn variant="ghost" onClick={addSize}><Plus size={13} /> Add size</Btn></span>}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase text-stone-500 border-b border-stone-200"><th className="py-1.5">Size</th><th>Count</th><th>Price ₹</th><th>Barcode</th>{canEdit && <th />}</tr></thead>
                <tbody>
                  {d.sizes.map((s) => (
                    <tr key={s.id} className="border-b border-stone-100 align-middle" data-testid="kids-size-row">
                      <td className="py-1.5 pr-2">
                        {canEdit ? <input className={`${inputCls} w-20`} defaultValue={s.size} key={`s-${s.id}-${s.size}`} aria-label="Size name" onBlur={(e) => e.target.value.trim() && e.target.value !== s.size && patchSize(s.id, { size: e.target.value.trim() })} /> : <b>{s.size}</b>}
                      </td>
                      <td className="pr-2">
                        {canEdit ? <input type="number" min="0" className={`${inputCls} w-20`} defaultValue={s.qty} key={`q-${s.id}-${s.qty}`} aria-label={`Count ${s.size}`} data-testid="kids-qty" onBlur={(e) => Number(e.target.value) !== Number(s.qty) && patchSize(s.id, { qty: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /> : <span className={Number(s.qty) > 0 ? "font-mono" : "text-rose-600"}>{Number(s.qty) > 0 ? s.qty : "Out"}</span>}
                      </td>
                      <td className="pr-2">
                        {canEdit ? <input type="number" min="0" step="any" className={`${inputCls} w-24`} placeholder={String(d.price || 0)} defaultValue={s.price ?? ""} key={`sp-${s.id}-${s.price}`} aria-label={`Price ${s.size}`} onBlur={(e) => patchSize(s.id, { price: e.target.value === "" ? null : Number(e.target.value) })} /> : <span className="font-mono">{rs(priceOf(d, s))}</span>}
                      </td>
                      <td><div className="font-mono text-[11px] text-stone-600 flex items-center gap-1"><Barcode size={12} />{s.barcode}</div></td>
                      {canEdit && <td className="text-right whitespace-nowrap">
                        <button title="Print this label" aria-label="Print label" className="text-stone-400 hover:text-indigo-700 p-1" onClick={() => onLabels(labelLines([s]))}><Printer size={14} /></button>
                        <button title="Delete size" aria-label="Delete size" data-testid="kids-del-size" className="text-stone-400 hover:text-rose-700 p-1" onClick={() => delSize(s)}><Trash2 size={14} /></button>
                      </td>}
                    </tr>
                  ))}
                  {d.sizes.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-stone-400 text-xs">No sizes yet — add one.</td></tr>}
                </tbody>
              </table>
            </div>
            {d.sizes[0]?.barcode && <div className="mt-3"><BarcodeView code={d.sizes[0].barcode} height={32} module={1.2} /></div>}
            <p className="text-[11px] text-stone-400 mt-1">Counts change by themselves when a barcode is billed in Retail (and come back if that invoice is cancelled). Leave a size's price empty to use the dress price.</p>
          </div>
          {canEdit && <div className="pt-2 border-t border-stone-100 flex justify-end"><button onClick={delDress} data-testid="kids-del-dress" className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"><Trash2 size={12} /> Delete this dress</button></div>}
        </div>
      </div>
    </WideModal>
  );
}

// ---------- Inventory → T&P Kids: the same stock as a table, plus the movement log ----------
export function KidsStock({ profile }) {
  const canEdit = ["admin", "hr"].includes(profile?.role);
  const { items, err, reload } = useKids();
  const [q, setQ] = useState("");
  const [log, setLog] = useState([]);
  const loadLog = useCallback(async () => {
    const { data } = await supabase.from("kids_stock_log").select("*").order("created_at", { ascending: false }).limit(40);
    setLog(data || []);
  }, []);
  useEffect(() => {
    loadLog();
    const ch = supabase.channel("kids-log").on("postgres_changes", { event: "*", schema: "public", table: "kids_stock_log" }, loadLog).subscribe();
    return () => supabase.removeChannel(ch);
  }, [loadLog]);
  const shown = items.filter((d) => !q.trim() || `${d.name} ${d.category || ""} ${d.sizes.map((x) => `${x.size} ${x.barcode}`).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const total = items.reduce((t, d) => t + d.total, 0);
  const setQty = async (s, v) => {
    const n = Math.max(0, Math.round(Number(v) || 0));
    if (n === Number(s.qty)) return;
    const { error } = await supabase.from("kids_dress_sizes").update({ qty: n }).eq("id", s.id);
    if (error) alert(error.message);
    reload(); loadLog();
  };
  const WHY = { sale: "Sold in Retail", cancel: "Sale cancelled", initial: "Opening stock", edit: "Count changed" };
  return (
    <div className="space-y-4" data-testid="kids-stock">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold flex items-center gap-2"><Baby size={18} /> T&amp;P Kids stock <span className="text-sm font-normal text-stone-500">{total} pieces · {items.length} dresses</span></h2>
        <div className="flex items-center gap-2 flex-wrap"><input className={`${inputCls} max-w-xs`} placeholder="Search dress, size, barcode…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search kids stock" /><DownloadButtons items={shown} /></div>
      </div>
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="grid xl:grid-cols-2 gap-3">
        {shown.map((d) => (
          <Card key={d.id} className="p-3" data-testid="kids-stock-dress">
            <div className="flex items-center gap-3 mb-2">
              {d.cover ? <img src={d.cover} alt="" className="w-10 h-14 object-cover rounded-md" /> : <div className="w-10 h-14 rounded-md bg-stone-100" />}
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm leading-tight">{d.name}</div>
                <div className="text-[11px] text-stone-500">{d.category ? `${d.category} · ` : ""}{d.total} pieces</div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="text-sm w-full border-collapse">
                <tbody>
                  <tr className="text-white" style={{ background: NAVY }}>
                    <th className="text-left font-medium text-xs px-2 py-1 w-14">Size</th>
                    {d.sizes.map((s) => <th key={s.id} className="font-medium text-xs px-2 py-1 text-center whitespace-nowrap">{s.size}</th>)}
                  </tr>
                  <tr className="border-b border-stone-100">
                    <td className="text-xs text-stone-500 px-2 py-1">Count</td>
                    {d.sizes.map((s) => (
                      <td key={s.id} className="px-1 py-1 text-center">
                        {canEdit
                          ? <input type="number" min="0" className="w-14 text-center border border-stone-300 rounded px-1 py-0.5 text-sm" defaultValue={s.qty} key={`${s.id}-${s.qty}`} aria-label={`Count ${d.name} ${s.size}`} onBlur={(e) => setQty(s, e.target.value)} />
                          : <span className={`font-mono ${Number(s.qty) === 0 ? "text-rose-500" : ""}`}>{s.qty}</span>}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="text-xs text-stone-500 px-2 py-1">Price</td>
                    {d.sizes.map((s) => <td key={s.id} className="px-1 py-1 text-center font-mono text-xs">{priceOf(d, s) > 0 ? rs(priceOf(d, s)).replace(/\.00$/, "") : "—"}</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        ))}
        {shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm xl:col-span-2">No T&amp;P Kids stock yet.</Card>}
      </div>
      <Card className="p-3">
        <h3 className="text-sm font-semibold mb-2">Recent stock movements</h3>
        <table className="w-full text-sm">
          <tbody>
            {log.map((l) => (
              <tr key={l.id} className="border-b border-stone-100">
                <td className="py-1 text-xs text-stone-500 whitespace-nowrap">{new Date(l.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                <td className="px-2">{l.dress_name} · {l.size}</td>
                <td className={`px-2 font-mono text-right ${l.change < 0 ? "text-rose-700" : "text-emerald-700"}`}>{l.change > 0 ? "+" : ""}{l.change}</td>
                <td className="px-2 text-xs text-stone-500">{WHY[l.reason] || l.reason} · now {l.balance}</td>
              </tr>
            ))}
            {log.length === 0 && <tr><td className="py-3 text-center text-stone-400 text-xs">No movements yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
