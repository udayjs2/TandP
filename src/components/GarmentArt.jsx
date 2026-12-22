import { useEffect, useRef, useState } from "react";
import { Camera, Upload, X } from "lucide-react";
import { supabase } from "../supabaseClient";
import { hexFor, contrastInk, shapeFor, otherLabel, isBottom, stripePlace } from "../lib/orderSpec";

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
  const full = spec.sleeve_length === "full"; // full hands (long sleeves)
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const oTop = [62, 34], oEnd = [14, 160], iTop = [64, 88], iEnd = [38, 170];
  const sleeveL = full ? [oTop, oEnd, iEnd, iTop] : [[62, 34], [18, 78], [44, 104], [64, 88]];
  const bodyPath = full
    ? "M62 34 L92 24 Q120 44 148 24 L178 34 L226 160 L202 170 L176 88 L176 198 L64 198 L64 88 L38 170 L14 160 Z"
    : "M62 34 L92 24 Q120 44 148 24 L178 34 L222 78 L196 104 L176 88 L176 198 L64 198 L64 88 L44 104 L18 78 Z";
  const sleeveR = sleeveL.map(([x, y]) => [240 - x, y]);
  const teeStripe = spec.tee_stripes ? hx(spec, "tee_stripe_color", "#d0302f") : null;
  const nS = Math.min(3, Math.max(1, Number(spec.tee_stripe_count) || 1));
  const place = spec.tee_stripe_place || "chest";
  const plk = spec.placket_color || spec.placket_color_hex ? hx(spec, "placket_color", body) : body;
  const out = "#2b2b2b";
  const L = [[90, 22], [118, 26], [112, 50], [84, 34]];
  const R = L.map(([x, y]) => [240 - x, y]);
  const poly = (pts) => pts.map((p) => p.join(",")).join(" ");
  const cuffL = full ? [lerp(oTop, oEnd, 0.88), lerp(iTop, iEnd, 0.88), iEnd, oEnd] : [[18, 78], [44, 104], [37, 111], [11, 85]];
  const cuffR = cuffL.map(([x, y]) => [240 - x, y]);
  const stripeL = (t) => [lerp(cuffL[0], cuffL[3], t), lerp(cuffL[1], cuffL[2], t)];
  const mir = (l) => l.map(([x, y]) => [240 - x, y]);
  return (
    <svg viewBox="0 0 240 215" width={width} role="img" aria-label="T-shirt illustration" data-art="tshirt" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <clipPath id="clL"><polygon points={poly(L)} /></clipPath>
        <clipPath id="clR"><polygon points={poly(R)} /></clipPath>
        <clipPath id="ccL"><polygon points={poly(cuffL)} /></clipPath>
        <clipPath id="ccR"><polygon points={poly(cuffR)} /></clipPath>
        <clipPath id="bodyClip"><path d={bodyPath} /></clipPath>
        <clipPath id="slL"><polygon points={poly(sleeveL)} /></clipPath>
        <clipPath id="slR"><polygon points={poly(sleeveR)} /></clipPath>
        <clipPath id="torso"><rect x="64" y="24" width="112" height="174" /></clipPath>
      </defs>
      <path d={bodyPath} fill={body} stroke={out} strokeWidth="1.6" strokeLinejoin="round" />
      {multi && <g clipPath="url(#bodyClip)"><g clipPath="url(#torso)" data-blocks="1">
        <rect x="60" y="20" width="120" height={three ? 66 : 90} fill={upper} />
        {three ? <><rect x="60" y="86" width="120" height="50" fill={mid} /><rect x="60" y="136" width="120" height="66" fill={lower} /></> : <rect x="60" y="110" width="120" height="92" fill={lower} />}
      </g></g>}
      <polygon points={poly(sleeveL)} fill={sleeve} stroke={out} strokeWidth="1.2" strokeLinejoin="round" />
      <polygon points={poly(sleeveR)} fill={sleeve} stroke={out} strokeWidth="1.2" strokeLinejoin="round" />
      <path d={bodyPath} fill="none" stroke={out} strokeWidth="1.6" strokeLinejoin="round" />
      {teeStripe && (place === "chest" || place === "both") && <g clipPath="url(#torso)" data-tee-stripes="chest">{Array.from({ length: nS }).map((_, i) => <rect key={i} x="64" y={96 + i * 9} width="112" height="4" fill={teeStripe} />)}</g>}
      {teeStripe && (place === "sleeves" || place === "both") && Array.from({ length: nS }).map((_, i) => {
        const f = full ? 0.3 + i * 0.12 : 0;
        const sft = 10 + i * 7;
        const a1 = full ? lerp(oTop, oEnd, f) : [18 + sft, 78 - sft], a2 = full ? lerp(iTop, iEnd, f) : [44 + sft, 104 - sft];
        return <g key={i} data-tee-stripes="sleeve"><g clipPath="url(#slL)"><line x1={a1[0]} y1={a1[1]} x2={a2[0]} y2={a2[1]} stroke={teeStripe} strokeWidth="3" /></g>
          <g clipPath="url(#slR)"><line x1={240 - a1[0]} y1={a1[1]} x2={240 - a2[0]} y2={a2[1]} stroke={teeStripe} strokeWidth="3" /></g></g>;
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

// a sewn-on patch (logo / badge) in its colour, at the chosen place on a pant or shorts
const PATCH_POS = { pant: { hip: [86, 74], thigh: [84, 130], back_pocket: [96, 60], knee: [82, 156], waist_front: [120, 38] }, short: { hip: [90, 78], thigh: [88, 108], back_pocket: [98, 74], knee: [88, 126], waist_front: [120, 58] }, skirt: { hip: [92, 90], thigh: [92, 120], back_pocket: [100, 90], knee: [92, 150], waist_front: [120, 56] } };
function patchShape(o, shape, scale = 1) {
  if (!o.patch) return null;
  const pos = (PATCH_POS[shape] || PATCH_POS.pant)[o.patch_place] || (PATCH_POS[shape] || PATCH_POS.pant).hip;
  const col = o.patch_color_hex || hexFor(o.patch_color, "#e8e8e8");
  const [x, y] = pos, r = 9 * scale;
  return <g data-patch={o.patch_shape || "round"}>
    {(o.patch_shape || "round") === "round" ? <><circle cx={x} cy={y} r={r} fill={col} stroke="#2b2b2b" strokeWidth="1" /><circle cx={x} cy={y} r={r - 3} fill="none" stroke="#2b2b2b" strokeWidth=".6" opacity=".6" /></>
      : o.patch_shape === "square" ? <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx="1.5" fill={col} stroke="#2b2b2b" strokeWidth="1" />
      : <rect x={x - r * 1.3} y={y - r * 0.75} width={r * 2.6} height={r * 1.5} rx="1.5" fill={col} stroke="#2b2b2b" strokeWidth="1" />}
  </g>;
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
      {patchShape(spec, "pant", 0.9)}
    </svg>
  );
}


// ---------------------------------------------------------------- other garments (shorts, skirt, shirts, coat, chudidhar, safari, custom)
const shade = (hex, k = 0.82) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return "#9a9a9a";
  const n = parseInt(m[1], 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
};
const mirrorPts = (pts) => pts.map(([x, y]) => [240 - x, y]);
const pts = (a) => a.map((p) => p.join(",")).join(" ");
export function OtherArt({ other = {}, width = 170 }) {
  const shape = shapeFor(other);
  const body = other.color_hex || hexFor(other.color, "#d9d9d9");
  const trim = other.trim_color || other.trim_color_hex ? (other.trim_color_hex || hexFor(other.trim_color, shade(body))) : shade(body, 0.8);
  const out = "#3b3b3b", sw = 1.4;
  const btn = (x, y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2" fill="#fff" stroke={out} strokeWidth=".8" />;
  const P = ({ d, fill = body, ...r }) => <path d={d} fill={fill} stroke={out} strokeWidth={sw} strokeLinejoin="round" {...r} />;
  let g = null;
  if (shape === "short") g = <><P d="M62 40 L178 40 L192 142 L126 142 L120 92 L114 142 L48 142 Z" /><P d="M62 40 L178 40 L178 54 L62 54 Z" fill={trim} />
    <path d="M120 54 L120 92" stroke={out} strokeWidth=".9" /><path d="M72 66 Q84 88 92 70" fill="none" stroke={out} strokeWidth=".8" /><path d="M168 66 Q156 88 148 70" fill="none" stroke={out} strokeWidth=".8" />{btn(120, 62)}</>;
  else if (shape === "pant") g = <><P d="M66 30 L174 30 L184 200 L128 200 L120 96 L112 200 L56 200 Z" /><P d="M66 30 L174 30 L174 44 L66 44 Z" fill={trim} /><path d="M120 44 L120 96" stroke={out} strokeWidth=".9" />{btn(120, 37)}</>;
  else if (shape === "skirt") g = <><P d="M72 34 L168 34 L208 176 L32 176 Z" /><P d="M72 34 L168 34 L168 50 L72 50 Z" fill={trim} />
    {[84, 100, 120, 140, 156].map((x, i) => <path key={i} d={`M${72 + (x - 72) * 0.9} 50 L${x * 1.0 + (x - 120) * 0.45} 176`} stroke={out} strokeWidth=".7" opacity=".55" />)}<path d="M32 176 L208 176" stroke={trim} strokeWidth="5" />{btn(120, 42)}</>;
  else if (shape === "chudidhar") {
    const legL = [[84, 146], [118, 146], [112, 206], [90, 206]];
    g = <><polygon points={pts(legL)} fill={shade(body, 0.92)} stroke={out} strokeWidth={sw} strokeLinejoin="round" /><polygon points={pts(mirrorPts(legL))} fill={shade(body, 0.92)} stroke={out} strokeWidth={sw} strokeLinejoin="round" />
      {[160, 170, 180, 190, 200].map((y) => <g key={y}><path d={`M91 ${y} L111 ${y}`} stroke={out} strokeWidth=".6" opacity=".5" /><path d={`M129 ${y} L149 ${y}`} stroke={out} strokeWidth=".6" opacity=".5" /></g>)}
      <P d="M80 28 L102 22 L120 38 L138 22 L160 28 L204 62 L190 84 L168 68 L172 146 L68 146 L72 68 L50 84 L36 62 Z" />
      <path d="M102 22 L120 70 L138 22" fill={trim} stroke={out} strokeWidth="1" opacity=".9" /><path d="M120 70 L120 146" stroke={out} strokeWidth=".8" /><path d="M68 146 L172 146" stroke={trim} strokeWidth="5" />{btn(120, 84)}{btn(120, 100)}</>;
  } else if (shape === "coat") g = <><P d="M72 32 L100 24 L120 56 L140 24 L168 32 L216 164 L190 174 L168 108 L168 206 L72 206 L72 108 L50 174 L24 164 Z" />
    <path d="M100 24 L120 130 L140 24" fill="none" stroke={out} strokeWidth="1" /><polygon points="100,24 120,56 112,92 96,60" fill={trim} stroke={out} strokeWidth="1" /><polygon points="140,24 120,56 128,92 144,60" fill={trim} stroke={out} strokeWidth="1" />
    {btn(120, 112)}{btn(120, 134)}{btn(120, 156)}<rect x="80" y="150" width="26" height="4" fill="none" stroke={out} strokeWidth=".9" /><rect x="134" y="150" width="26" height="4" fill="none" stroke={out} strokeWidth=".9" /></>;
  else if (shape === "shirt_full" || shape === "shirt_half" || shape === "safari" || shape === "generic") {
    const long = shape === "shirt_full";
    const shell = long ? "M78 38 L100 28 L120 44 L140 28 L162 38 L218 156 L192 166 L166 98 L166 204 L74 204 L74 98 L48 166 L22 156 Z"
      : "M78 38 L100 28 L120 44 L140 28 L162 38 L208 84 L184 104 L166 86 L166 204 L74 204 L74 86 L56 104 L32 84 Z";
    g = <><P d={shell} />
      <polygon points="100,28 120,44 110,60 92,40" fill={trim} stroke={out} strokeWidth="1" /><polygon points="140,28 120,44 130,60 148,40" fill={trim} stroke={out} strokeWidth="1" />
      {shape !== "generic" && <><path d="M120 44 L120 204" stroke={out} strokeWidth=".9" />{[64, 90, 116, 142, 168].map((y) => btn(120, y))}</>}
      {long && <><rect x="26" y="152" width="22" height="9" fill={trim} stroke={out} strokeWidth=".8" transform="rotate(-24 37 156)" /><rect x="192" y="152" width="22" height="9" fill={trim} stroke={out} strokeWidth=".8" transform="rotate(24 203 156)" /></>}
      {shape === "safari" && <><path d="M74 150 L166 150" stroke={trim} strokeWidth="6" /><rect x="82" y="78" width="26" height="26" fill="none" stroke={out} strokeWidth="1" /><rect x="132" y="78" width="26" height="26" fill="none" stroke={out} strokeWidth="1" /><rect x="80" y="160" width="30" height="30" fill="none" stroke={out} strokeWidth="1" /><rect x="130" y="160" width="30" height="30" fill="none" stroke={out} strokeWidth="1" /></>}</>;
  } else g = null;
  // stripes
  let stripes = null;
  if (other.stripes) {
    const sc = other.stripe_color_hex || hexFor(other.stripe_color, "#d0302f");
    const n = Math.min(3, Math.max(1, Number(other.stripe_count) || 1)), place = stripePlace(other);
    const idx = Array.from({ length: n }, (_, i) => i);
    const L = (x1, y1, x2, y2, k) => <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} stroke={sc} strokeWidth="2.6" />;
    if (isBottom(other)) {
      if (place === "hem") { const y0 = shape === "skirt" ? 168 : 134, edgeX = (y) => (shape === "skirt" ? 72 - (40 * (y - 34)) / 142 : shape === "short" ? 62 - (14 * (y - 40)) / 102 : 66 - (10 * (y - 30)) / 170);
        stripes = idx.map((i) => { const y = y0 - i * 6; const x = edgeX(y); return L(x + 1, y, 240 - x - 1, y, i); }); }
      else { const top = shape === "short" ? 54 : shape === "pant" ? 44 : 50, bot = shape === "short" ? 142 : shape === "pant" ? 200 : 176;
        const x0 = shape === "short" ? [62, 48] : shape === "pant" ? [66, 56] : [72, 32];
        stripes = idx.flatMap((i) => { const o = 6 + i * 5; return [L(x0[0] + o, top, x0[1] + o, bot, `l${i}`), L(240 - x0[0] - o, top, 240 - x0[1] - o, bot, `r${i}`)]; }); }
    } else {
      const long = shape === "shirt_full" || shape === "coat";
      if (place === "chest" || place === "both") stripes = [...(stripes || []), ...idx.map((i) => L(75, 96 + i * 9, 165, 96 + i * 9, `c${i}`))];
      if (place === "sleeves" || place === "both") {
        const cuff = long ? [[22, 156], [48, 166]] : [[32, 84], [56, 104]], dir = long ? [0.33, -0.94] : [1, -1];
        stripes = [...(stripes || []), ...idx.flatMap((i) => { const sft = 9 + i * 6; const d = (pt) => [pt[0] + dir[0] * sft, pt[1] + dir[1] * sft];
          const a = d(cuff[0]), b = d(cuff[1]); return [L(a[0], a[1], b[0], b[1], `sl${i}`), L(240 - a[0], a[1], 240 - b[0], b[1], `sr${i}`)]; })];
      }
    }
  }
  const caption = other.type === "custom" ? (String(other.name || "").trim() || "Custom garment") : "";
  return (
    <svg viewBox="0 0 240 232" width={width} role="img" aria-label={`${otherLabel(other)} sketch`} data-shape={shape}>
      {g}
      {stripes && <g data-garment-stripes="1">{stripes}</g>}
      {patchShape(other, shape === "short" ? "short" : shape === "skirt" ? "skirt" : "pant")}
      {caption && <text x="120" y="226" textAnchor="middle" fontSize="13" fontWeight="600" fill="#444">{caption.length > 26 ? caption.slice(0, 25) + "…" : caption}</text>}
    </svg>
  );
}

export function GarmentArt({ kind, spec, width }) {
  if (kind === "tshirt") return <TeeArt spec={spec} width={width} />;
  if (kind === "pant") return <PantArt spec={spec} width={width} />;
  if (kind === "other") return <OtherArt other={spec} width={width} />;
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
  if (kind === "pant") return [["Pant", s.color, s.color_hex], s.patch ? [`Patch (${s.patch_type || "patch"})`, s.patch_color, s.patch_color_hex] : null, s.stripes ? ["Stripes", s.stripe_color, s.stripe_color_hex] : null, s.piping ? ["Piping", s.piping_color, s.piping_color_hex] : null].filter(Boolean);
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
