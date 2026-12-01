import { useEffect, useRef, useState } from "react";
import { Camera, Upload, X } from "lucide-react";
import { supabase } from "../supabaseClient";
import { hexFor, contrastInk } from "../lib/orderSpec";

// Flat-sketch illustrations drawn from the order spec (colours, collar/cuff, tipping, stripes, piping).
const hx = (spec, key, fallback) => spec?.[`${key}_hex`] || hexFor(spec?.[key], fallback);

export function TeeArt({ spec = {}, width = 220 }) {
  const body = hx(spec, "color", "#cfcfcf");
  const collar = spec.collar_color || spec.collar_color_hex ? hx(spec, "collar_color", body) : body;
  const cuff = spec.cuff_color || spec.cuff_color_hex ? hx(spec, "cuff_color", collar) : collar;
  const tip = spec.tipping ? hx(spec, "tipping_color", "#d0302f") : null;
  const cuffTip = spec.tipping ? (spec.cuff_tipping_color || spec.cuff_tipping_color_hex ? hx(spec, "cuff_tipping_color", "#d0302f") : tip) : null;
  const dbl = (spec.collar_tipping_type || spec.tipping_type) === "double";
  const cdbl = (spec.cuff_tipping_type || spec.tipping_type) === "double";
  const multi = !!spec.multi_color;
  const three = spec.block_layout === "three";
  const upper = multi ? hx(spec, "color_upper", body) : body, mid = multi ? hx(spec, "color_mid", body) : body, lower = multi ? hx(spec, "color_lower", body) : body;
  const sleeve = spec.sleeve_color || spec.sleeve_color_hex ? hx(spec, "sleeve_color", multi ? upper : body) : (multi ? upper : body);
  const sleeveL = [[62, 34], [18, 78], [44, 104], [64, 88]];
  const sleeveR = sleeveL.map(([x, y]) => [240 - x, y]);
  const teeStripe = spec.tee_stripes ? hx(spec, "tee_stripe_color", "#d0302f") : null;
  const nS = Math.min(3, Math.max(1, Number(spec.tee_stripe_count) || 1));
  const place = spec.tee_stripe_place || "chest";
  const plk = spec.placket_color || spec.placket_color_hex ? hx(spec, "placket_color", body) : body;
  const out = "#2b2b2b";
  const L = [[90, 22], [118, 26], [112, 50], [84, 34]];
  const R = L.map(([x, y]) => [240 - x, y]);
  const poly = (pts) => pts.map((p) => p.join(",")).join(" ");
  const cuffL = [[18, 78], [44, 104], [37, 111], [11, 85]];
  const cuffR = cuffL.map(([x, y]) => [240 - x, y]);
  const stripeL = (t) => [[18 - 7 * t, 78 + 7 * t], [44 - 7 * t, 104 + 7 * t]];
  const mir = (l) => l.map(([x, y]) => [240 - x, y]);
  return (
    <svg viewBox="0 0 240 215" width={width} role="img" aria-label="T-shirt illustration" data-art="tshirt" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <clipPath id="clL"><polygon points={poly(L)} /></clipPath>
        <clipPath id="clR"><polygon points={poly(R)} /></clipPath>
        <clipPath id="ccL"><polygon points={poly(cuffL)} /></clipPath>
        <clipPath id="ccR"><polygon points={poly(cuffR)} /></clipPath>
        <clipPath id="bodyClip"><path d="M62 34 L92 24 Q120 44 148 24 L178 34 L222 78 L196 104 L176 88 L176 198 L64 198 L64 88 L44 104 L18 78 Z" /></clipPath>
        <clipPath id="slL"><polygon points={poly(sleeveL)} /></clipPath>
        <clipPath id="slR"><polygon points={poly(sleeveR)} /></clipPath>
        <clipPath id="torso"><rect x="64" y="24" width="112" height="174" /></clipPath>
      </defs>
      <path d="M62 34 L92 24 Q120 44 148 24 L178 34 L222 78 L196 104 L176 88 L176 198 L64 198 L64 88 L44 104 L18 78 Z" fill={body} stroke={out} strokeWidth="1.6" strokeLinejoin="round" />
      {multi && <g clipPath="url(#bodyClip)"><g clipPath="url(#torso)" data-blocks="1">
        <rect x="60" y="20" width="120" height={three ? 66 : 90} fill={upper} />
        {three ? <><rect x="60" y="86" width="120" height="50" fill={mid} /><rect x="60" y="136" width="120" height="66" fill={lower} /></> : <rect x="60" y="110" width="120" height="92" fill={lower} />}
      </g></g>}
      <polygon points={poly(sleeveL)} fill={sleeve} stroke={out} strokeWidth="1.2" strokeLinejoin="round" />
      <polygon points={poly(sleeveR)} fill={sleeve} stroke={out} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M62 34 L92 24 Q120 44 148 24 L178 34 L222 78 L196 104 L176 88 L176 198 L64 198 L64 88 L44 104 L18 78 Z" fill="none" stroke={out} strokeWidth="1.6" strokeLinejoin="round" />
      {teeStripe && (place === "chest" || place === "both") && <g clipPath="url(#torso)" data-tee-stripes="chest">{Array.from({ length: nS }).map((_, i) => <rect key={i} x="64" y={96 + i * 9} width="112" height="4" fill={teeStripe} />)}</g>}
      {teeStripe && (place === "sleeves" || place === "both") && Array.from({ length: nS }).map((_, i) => {
        const sft = 10 + i * 7;
        return <g key={i} data-tee-stripes="sleeve"><g clipPath="url(#slL)"><line x1={18 + sft} y1={78 - sft} x2={44 + sft} y2={104 - sft} stroke={teeStripe} strokeWidth="3" /></g>
          <g clipPath="url(#slR)"><line x1={240 - (18 + sft)} y1={78 - sft} x2={240 - (44 + sft)} y2={104 - sft} stroke={teeStripe} strokeWidth="3" /></g></g>;
      })}
      <path d="M64 188 L176 188" stroke={out} strokeWidth="0.8" strokeDasharray="3 2" opacity=".5" />
      {/* cuffs */}
      <polygon points={poly(cuffL)} fill={cuff} stroke={out} strokeWidth="1.2" />
      <polygon points={poly(cuffR)} fill={cuff} stroke={out} strokeWidth="1.2" />
      {cuffTip && (cdbl ? [0.34, 0.68] : [0.5]).map((t) => (
        <g key={t}>
          <g clipPath="url(#ccL)"><line x1={stripeL(t)[0][0]} y1={stripeL(t)[0][1]} x2={stripeL(t)[1][0]} y2={stripeL(t)[1][1]} stroke={cuffTip} strokeWidth="2.2" /></g>
          <g clipPath="url(#ccR)"><line x1={mir(stripeL(t))[0][0]} y1={mir(stripeL(t))[0][1]} x2={mir(stripeL(t))[1][0]} y2={mir(stripeL(t))[1][1]} stroke={cuffTip} strokeWidth="2.2" /></g>
        </g>
      ))}
      {/* collar flaps */}
      <polygon points={poly(L)} fill={collar} stroke={out} strokeWidth="1.2" />
      <polygon points={poly(R)} fill={collar} stroke={out} strokeWidth="1.2" />
      {tip && (dbl ? [3, 6.5] : [4.7]).map((o) => (
        <g key={o}>
          <g clipPath="url(#clL)"><line x1={84 + 0.5 * o} y1={34 - 0.87 * o} x2={112 + 0.5 * o} y2={50 - 0.87 * o} stroke={tip} strokeWidth="2.2" /></g>
          <g clipPath="url(#clR)"><line x1={240 - (84 + 0.5 * o)} y1={34 - 0.87 * o} x2={240 - (112 + 0.5 * o)} y2={50 - 0.87 * o} stroke={tip} strokeWidth="2.2" /></g>
        </g>
      ))}
      {/* placket */}
      <rect x="114" y="28" width="12" height="52" fill={plk} stroke={out} strokeWidth="1" />
      <circle cx="120" cy="42" r="2.2" fill="#f5f5f5" stroke={out} strokeWidth=".8" />
      <circle cx="120" cy="60" r="2.2" fill="#f5f5f5" stroke={out} strokeWidth=".8" />
    </svg>
  );
}

export function PantArt({ spec = {}, width = 170 }) {
  const body = hx(spec, "color", "#8a8a8a");
  const stripe = spec.stripes ? hx(spec, "stripe_color", "#d0302f") : null;
  const pipe = spec.piping ? hx(spec, "piping_color", "#f8f8f6") : null;
  const n = Math.min(3, Math.max(1, Number(spec.stripe_count) || 1));
  const out = "#2b2b2b";
  const seamL = (dx) => [[28 + dx, 32], [22 + dx * 0.9, 226]];
  const mirror = (l) => l.map(([x, y]) => [160 - x, y]);
  const ln = (l, color, w, key) => <line key={key} x1={l[0][0]} y1={l[0][1]} x2={l[1][0]} y2={l[1][1]} stroke={color} strokeWidth={w} />;
  return (
    <svg viewBox="0 0 160 240" width={width} role="img" aria-label="Pant illustration" data-art="pant" xmlns="http://www.w3.org/2000/svg">
      <path d="M28 30 L132 30 L138 226 L88 226 L80 96 L72 226 L22 226 Z" fill={body} stroke={out} strokeWidth="1.6" strokeLinejoin="round" />
      <rect x="28" y="14" width="104" height="18" fill={body} stroke={out} strokeWidth="1.4" />
      {[40, 62, 98, 120].map((x) => <rect key={x} x={x - 2} y="12" width="4" height="22" fill={body} stroke={out} strokeWidth=".8" />)}
      <line x1="80" y1="32" x2="80" y2="66" stroke={out} strokeWidth="1" />
      <circle cx="80" cy="23" r="3" fill="#f5f5f5" stroke={out} strokeWidth=".8" />
      <path d="M32 36 Q44 48 42 66" fill="none" stroke={out} strokeWidth=".9" /><path d="M128 36 Q116 48 118 66" fill="none" stroke={out} strokeWidth=".9" />
      {pipe && <>{ln(seamL(0.8), pipe, 1.8, "pl")}{ln(mirror(seamL(0.8)), pipe, 1.8, "pr")}</>}
      {stripe && Array.from({ length: n }).map((_, i) => {
        const dx = 5 + i * 5.2;
        return <g key={i}>{ln(seamL(dx), stripe, 3.2, `sl${i}`)}{ln(mirror(seamL(dx)), stripe, 3.2, `sr${i}`)}</g>;
      })}
    </svg>
  );
}

export function GarmentArt({ kind, spec, width }) {
  if (kind === "tshirt") return <TeeArt spec={spec} width={width} />;
  if (kind === "pant") return <PantArt spec={spec} width={width} />;
  return null;
}

// colour swatch chips: "Body: Navy", "Collar: White" …
export function Swatch({ label, name, hex }) {
  if (!name && !hex) return null;
  const c = hex || hexFor(name);
  return (
    <span className="inline-flex items-center gap-1 text-[11px] border border-stone-300 rounded-full pl-0.5 pr-2 py-0.5 bg-white">
      <span className="w-4 h-4 rounded-full border border-stone-300" style={{ background: c, color: contrastInk(c) }} />
      <span className="text-stone-500">{label}</span> <b className="font-semibold">{name || c}</b>
    </span>
  );
}

export function swatchesFor(kind, s = {}) {
  if (kind === "tshirt") {
    const td = (x) => (x === "double" ? "double" : "single");
    return [
      s.multi_color ? ["Upper body", s.color_upper, s.color_upper_hex] : ["Body", s.color, s.color_hex],
      s.multi_color && s.block_layout === "three" ? ["Middle band", s.color_mid, s.color_mid_hex] : null,
      s.multi_color ? ["Lower body", s.color_lower, s.color_lower_hex] : null,
      s.sleeve_color ? ["Sleeves", s.sleeve_color, s.sleeve_color_hex] : null,
      ["Collar", s.collar_color, s.collar_color_hex], ["Cuffs", s.cuff_color || s.collar_color, s.cuff_color_hex],
      s.placket_color ? ["Placket", s.placket_color, s.placket_color_hex] : null,
      s.tipping ? [`Collar tipping (${td(s.collar_tipping_type || s.tipping_type)})`, s.tipping_color, s.tipping_color_hex] : null,
      s.tipping ? [`Cuff tipping (${td(s.cuff_tipping_type || s.tipping_type)})`, s.cuff_tipping_color || s.tipping_color, s.cuff_tipping_color_hex || s.tipping_color_hex] : null,
      s.tee_stripes ? [`Stripes ×${s.tee_stripe_count || 1} (${{ chest: "chest", sleeves: "sleeves", both: "chest + sleeves" }[s.tee_stripe_place || "chest"]})`, s.tee_stripe_color, s.tee_stripe_color_hex] : null,
    ].filter(Boolean);
  }
  if (kind === "pant") return [["Pant", s.color, s.color_hex], s.stripes ? ["Stripes", s.stripe_color, s.stripe_color_hex] : null, s.piping ? ["Piping", s.piping_color, s.piping_color_hex] : null].filter(Boolean);
  return [];
}

// image from the private 'bills' bucket
export function SignedImg({ path, className = "", alt = "" }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true;
    if (!path) return;
    supabase.storage.from("bills").createSignedUrl(path, 3600).then(({ data }) => { if (live) setUrl(data?.signedUrl || ""); });
    return () => { live = false; };
  }, [path]);
  if (!url) return <div className={`bg-stone-100 text-[10px] text-stone-400 flex items-center justify-center ${className}`}>photo…</div>;
  return <img src={url} alt={alt} className={className} crossOrigin="anonymous" />;
}

// Take a photo with the camera or upload files; calls onChange(newPaths)
export function PhotoPicker({ prefix, paths = [], onChange, label = "Photo" }) {
  const [busy, setBusy] = useState(false);
  const cam = useRef(null), file = useRef(null);
  const upload = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    const added = [];
    for (const f of Array.from(files)) {
      const path = `${prefix}/${Date.now()}_${f.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error } = await supabase.storage.from("bills").upload(path, f);
      if (error) { alert(`Couldn't upload the photo:\n${error.message}`); break; }
      added.push(path);
    }
    setBusy(false);
    if (added.length) onChange([...paths, ...added]);
  };
  return (
    <div className="space-y-2" data-photo-picker>
      <div className="flex gap-2 flex-wrap">
        <button type="button" onClick={() => cam.current?.click()} disabled={busy} className="inline-flex items-center gap-1.5 text-xs border border-stone-300 rounded-lg px-2.5 py-1.5 hover:bg-stone-50"><Camera size={13} /> Take {label.toLowerCase()}</button>
        <button type="button" onClick={() => file.current?.click()} disabled={busy} className="inline-flex items-center gap-1.5 text-xs border border-stone-300 rounded-lg px-2.5 py-1.5 hover:bg-stone-50"><Upload size={13} /> Upload {label.toLowerCase()}</button>
        {busy && <span className="text-xs text-stone-500 self-center">Uploading…</span>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      <input ref={file} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      {paths.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {paths.map((p) => (
            <div key={p} className="relative">
              <SignedImg path={p} className="w-20 h-20 object-cover rounded-lg border border-stone-200" />
              <button type="button" onClick={() => onChange(paths.filter((x) => x !== p))} className="absolute -top-1.5 -right-1.5 bg-white border border-stone-300 rounded-full p-0.5 text-stone-500 hover:text-rose-700" title="Remove"><X size={11} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// download the generated illustration as a PNG
export async function downloadSvgPng(container, name) {
  const svg = container?.querySelector("svg");
  if (!svg) return;
  const vb = svg.viewBox.baseVal;
  const scale = 3, w = vb.width * scale, h = vb.height * scale;
  const xml = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  c.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name; a.click(); }, "image/png");
}
