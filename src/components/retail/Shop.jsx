import { useEffect, useMemo, useState } from "react";
import { Search, Plus, Printer, ChevronRight, LayoutGrid, Baby, Sparkles } from "lucide-react";
import { supabase } from "../../supabaseClient";
import { Card, Btn, inputCls } from "../ui";
import LabelPrintModal from "../LabelPrintModal";
import { useKids, DressModal, DownloadButtons, KIDS_MANAGERS, SECTIONS, priceOf } from "../Kids";
import { NAVY, rs } from "./common";

// The T&P storefront inside Retail: Women / Kids tabs, category circles, banner carousel, product grid (navy theme).
const TABS = [["all", "ALL"], ["women", "WOMEN"], ["kids", "KIDS"]];
const SOFT = "#eef0fa"; // pale navy tint under the header

export default function Shop({ profile, section = "kids", onSection }) {
  const canEdit = KIDS_MANAGERS.includes(profile?.role);
  const { items: all, err, loaded, reload } = useKids("all");
  const [sec, setSec] = useState(section);
  useEffect(() => { setSec(section); }, [section]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [view, setView] = useState(""); // "", new, budget, low
  const [openId, setOpenId] = useState(null);
  const [labels, setLabels] = useState(null);
  const [slide, setSlide] = useState(0);

  const inSec = useMemo(() => all.filter((d) => (d.active !== false || canEdit) && (sec === "all" || (d.section || "kids") === sec)), [all, sec, canEdit]);
  const cats = useMemo(() => {
    const m = new Map();
    inSec.forEach((d) => { const c = d.category || ""; if (c && !m.has(c)) m.set(c, d.cover); else if (c && !m.get(c) && d.cover) m.set(c, d.cover); });
    return [...m.entries()];
  }, [inSec]);
  const prices = inSec.map((d) => Number(d.price) || 0).filter((x) => x > 0).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)] : 0;
  const latest = useMemo(() => inSec.slice().sort((a, b) => (b.dress_no || 0) - (a.dress_no || 0)).slice(0, 3), [inSec]);
  const lowStock = inSec.filter((d) => d.total > 0 && d.total <= 5);

  const shown = inSec.filter((d) => (!cat || d.category === cat))
    .filter((d) => (view === "new" ? latest.some((x) => x.id === d.id) : view === "budget" ? d.price > 0 && d.price <= median : view === "low" ? d.total > 0 && d.total <= 5 : true))
    .filter((d) => !q.trim() || `${d.name} ${d.category || ""} ${d.sizes.map((s) => s.barcode).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const open = all.find((d) => d.id === openId);
  const pieces = inSec.reduce((t, d) => t + d.total, 0);

  const title = sec === "women" ? "T&P Women" : sec === "kids" ? "T&P Kids" : "T&P Fashion";
  const slides = [
    { key: "new", kicker: "NEW ARRIVALS", head: "Fresh from our factory", sub: `${latest.length ? "Latest styles" : "Styles coming soon"} · made by T&P`, imgs: latest.map((d) => d.cover).filter(Boolean), btn: "Shop now" },
    { key: "budget", kicker: "VALUE PICKS", head: median ? `Styles under ${rs(median)}` : "Great prices", sub: "Factory-direct pricing", imgs: inSec.filter((d) => d.price > 0 && d.price <= median).map((d) => d.cover).filter(Boolean).slice(0, 3), btn: "Shop now" },
    { key: "low", kicker: "HURRY", head: lowStock.length ? `Only a few left in ${lowStock.length} styles` : "Everything in stock", sub: "Grab them before they sell out", imgs: lowStock.map((d) => d.cover).filter(Boolean).slice(0, 3), btn: lowStock.length ? "See them" : "Browse all" },
  ];
  useEffect(() => { const t = setInterval(() => setSlide((n) => (n + 1) % slides.length), 4500); return () => clearInterval(t); }, [slides.length]);
  const sl = slides[slide % slides.length];

  const switchTab = (k) => { setCat(""); setView(""); setSec(k); if (k !== "all") onSection?.(k); };

  const addDress = async () => {
    if (sec === "all") return alert("Open the WOMEN or KIDS tab first, then add the dress there.");
    const name = prompt(`Name of the new ${SECTIONS[sec].label} dress`);
    if (!name || !name.trim()) return;
    const { data, error } = await supabase.from("kids_dresses").insert({ name: name.trim(), section: sec, sort_order: all.length + 1 }).select().single();
    if (error) return alert(`${error.message} (run migration_104.sql if the 'section' column is missing)`);
    const rows = SECTIONS[sec].sizes.slice(0, 6).map((s, i) => ({ dress_id: data.id, size: s, qty: 0, sort_order: i + 1 }));
    const r = await supabase.from("kids_dress_sizes").insert(rows);
    if (r.error) alert(r.error.message);
    await reload();
    setOpenId(data.id);
  };
  const printAll = () => setLabels(inSec.flatMap((d) => d.sizes.filter((s) => s.barcode).map((s) => ({ code: s.barcode, title: `${d.name} · ${s.size}`, sub: rs(priceOf(d, s)), copies: Math.max(0, Number(s.qty) || 0) || 1 }))));

  return (
    <div className="rounded-2xl overflow-hidden border border-stone-200 bg-white shadow-sm" data-testid="shop">
      {/* header: tinted gradient, search, tabs */}
      <div style={{ background: `linear-gradient(180deg, ${NAVY} 0%, #5666b5 60%, ${SOFT} 100%)` }} className="px-3 pt-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input className="w-full rounded-xl border-2 border-white/70 bg-white pl-10 pr-3 py-2.5 text-sm outline-none focus:border-white" placeholder={sec === "women" ? '"Kurta sets"' : sec === "kids" ? '"Frocks"' : '"Dresses"'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the shop" data-testid="shop-search" />
          </div>
          <div className="text-white text-right leading-tight px-2"><div className="font-mono font-semibold" data-testid="shop-pieces">{pieces}</div><div className="text-[10px] uppercase tracking-wide text-white/80">in stock</div></div>
        </div>
        <div className="flex items-end mt-3 gap-1">
          {TABS.map(([k, t]) => (
            <button key={k} onClick={() => switchTab(k)} data-testid={`shop-tab-${k}`}
              className={`px-5 py-2.5 text-[13px] font-bold tracking-[0.18em] rounded-t-2xl transition ${sec === k ? "bg-white" : "text-white/90 hover:text-white"}`}
              style={sec === k ? { color: NAVY } : undefined}>{t}</button>
          ))}
          <div className="flex-1" />
          <div className="mb-1.5 mr-1 w-8 h-8 rounded-lg grid place-items-center text-white" style={{ background: "#14204a" }}><LayoutGrid size={16} /></div>
        </div>
      </div>

      <div className="bg-white">
        {/* category circles */}
        <div className="flex gap-4 overflow-x-auto px-4 py-4" data-testid="shop-cats">
          {[["", all.find((d) => sec === "all" || (d.section || "kids") === sec)?.cover, "All"], ...cats.map(([c, img]) => [c, img, c])].map(([c, img, label]) => (
            <button key={c || "all"} onClick={() => { setCat(c); setView(""); }} className="flex-shrink-0 w-[76px] text-center">
              <div className={`w-[68px] h-[68px] mx-auto rounded-2xl overflow-hidden grid place-items-center ${cat === c ? "ring-2 ring-offset-2" : ""}`} style={{ background: cat === c ? "#14204a" : SOFT, ...(cat === c ? { "--tw-ring-color": NAVY } : {}) }}>
                {img ? <img src={img} alt="" className="w-full h-full object-cover" /> : (sec === "women" ? <Sparkles size={26} style={{ color: NAVY }} /> : <Baby size={26} style={{ color: NAVY }} />)}
              </div>
              <div className={`text-[12px] mt-1.5 leading-tight line-clamp-2 ${cat === c ? "font-bold" : "text-stone-700"}`} style={cat === c ? { color: NAVY } : undefined}>{label}</div>
            </button>
          ))}
        </div>

        {/* banner carousel */}
        <div className="px-4">
          <div className="relative rounded-2xl overflow-hidden text-white min-h-[210px] flex" style={{ background: `linear-gradient(120deg, #14204a, ${NAVY} 55%, #6a7bd0)`, boxShadow: "0 0 0 2px #c9d0f2 inset" }} data-testid="shop-banner">
            <div className="flex-1 p-5 flex flex-col justify-center">
              <span className="self-start text-[10px] font-bold tracking-[0.25em] bg-white/15 rounded px-2 py-1 mb-3">{title.toUpperCase()} · {sl.kicker}</span>
              <div className="text-2xl md:text-3xl font-extrabold leading-tight">{sl.head}</div>
              <div className="text-sm text-white/80 mt-1">{sl.sub}</div>
              <button onClick={() => { setCat(""); setView(sl.key === "low" && !lowStock.length ? "" : sl.key); }} className="self-start mt-4 inline-flex items-center gap-1 rounded-lg bg-white text-sm font-semibold px-4 py-1.5" style={{ color: NAVY }}>{sl.btn} <ChevronRight size={14} /></button>
            </div>
            <div className="flex gap-2 p-3 items-end">
              {sl.imgs.slice(0, 3).map((u, i) => <img key={u + i} src={u} alt="" className="h-[180px] w-[110px] object-cover rounded-xl border-2 border-white/60" style={{ transform: `translateY(${i % 2 ? -6 : 6}px)` }} />)}
            </div>
          </div>
          <div className="flex justify-center gap-2 py-3">
            {slides.map((x, i) => <button key={x.key} aria-label={`Banner ${i + 1}`} onClick={() => setSlide(i)} className="h-2 rounded-full transition-all" style={{ width: i === slide ? 18 : 8, background: i === slide ? NAVY : "#d4d8ee" }} />)}
          </div>
        </div>

        {/* active filter + manager tools */}
        <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
          <div className="text-sm font-semibold" style={{ color: NAVY }}>{cat || (view ? ({ new: "New arrivals", budget: "Value picks", low: "Few left" })[view] : "All styles")} <span className="text-stone-400 font-normal">· {shown.length}</span></div>
          {(cat || view) && <button className="text-xs underline text-stone-500" onClick={() => { setCat(""); setView(""); }}>clear</button>}
          <div className="flex-1" />
          <DownloadButtons items={shown} title={title} />
          {canEdit && <Btn variant="ghost" onClick={printAll}><Printer size={14} /> Labels</Btn>}
          {canEdit && <span data-testid="kids-add"><Btn onClick={addDress}><Plus size={14} /> Add dress</Btn></span>}
        </div>
        {err && <p className="text-sm text-rose-600 px-4">{err}</p>}

        {/* product grid */}
        <div className="px-4 pb-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3" style={{ background: SOFT, paddingTop: 16 }}>
          {shown.map((d) => (
            <button key={d.id} onClick={() => setOpenId(d.id)} data-testid="kids-card" className={`text-left bg-white rounded-xl overflow-hidden shadow-sm hover:shadow-md transition ${d.active === false ? "opacity-60" : ""}`}>
              <div className="aspect-[3/4] bg-stone-100 relative">
                {d.cover ? <img src={d.cover} alt={d.name} loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full grid place-items-center text-stone-300">{(d.section || "kids") === "women" ? <Sparkles size={40} /> : <Baby size={40} />}</div>}
                {d.total === 0 && <span className="absolute top-2 left-2 text-[10px] font-semibold bg-rose-600 text-white rounded px-1.5 py-0.5">SOLD OUT</span>}
                {d.total > 0 && d.total <= 5 && <span className="absolute bottom-2 left-2 text-[10px] font-semibold rounded px-1.5 py-0.5 bg-white/95" style={{ color: "#b45309" }}>Only {d.total} left</span>}
                {d.active === false && <span className="absolute top-2 right-2 text-[10px] font-semibold bg-stone-700 text-white rounded px-1.5 py-0.5">HIDDEN</span>}
              </div>
              <div className="p-2.5">
                <div className="text-[11px] uppercase tracking-wide text-stone-400">{d.category || (SECTIONS[d.section || "kids"].label)}</div>
                <div className="text-sm font-semibold leading-tight line-clamp-2 mt-0.5">{d.name}</div>
                <div className="font-mono text-sm mt-1 font-semibold" style={{ color: NAVY }}>{d.price > 0 ? rs(d.price) : <span className="text-amber-700 text-xs font-sans">price not set</span>}</div>
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {d.sizes.map((s) => <span key={s.id} className={`text-[10px] rounded px-1.5 py-0.5 border ${Number(s.qty) > 0 ? "border-indigo-200 bg-indigo-50 text-indigo-900" : "border-stone-200 text-stone-300 line-through"}`}>{s.size}</span>)}
                </div>
              </div>
            </button>
          ))}
          {loaded && shown.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm col-span-full">{inSec.length === 0 ? (canEdit ? `No ${title} styles yet — use "Add dress" to start.` : "No styles yet.") : "Nothing matches."}</Card>}
        </div>
      </div>

      {open && <DressModal dress={open} canEdit={canEdit} reload={reload} onClose={() => setOpenId(null)} onLabels={setLabels} onDeleted={() => setOpenId(null)} />}
      {labels && <LabelPrintModal lines={labels} onClose={() => setLabels(null)} />}
    </div>
  );
}
