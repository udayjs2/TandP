// Small dependency-free SVG charts for the KPI dashboard tiles.
const NAVY = "#2e3f8a", GREEN = "#16a34a", AMBER = "#f59e0b", RED = "#dc2626", GRID = "#e5e7eb";

export function Gauge({ value, size = 190 }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const cx = 100, cy = 100, r = 76, sw = 18;
  const pt = (pct, rad = r) => { const a = Math.PI * (1 - pct / 100); return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)]; };
  const arc = (a, b, col) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return <path d={`M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`} stroke={col} strokeWidth={sw} fill="none" />; };
  const [nx, ny] = pt(v, r - 22);
  return (
    <svg viewBox="0 0 200 112" width={size} role="img" aria-label={`Gauge ${Math.round(v)}%`}>
      {arc(0, 33, RED)}{arc(34, 66, AMBER)}{arc(67, 100, GREEN)}
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#1f2937" strokeWidth="3" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="6" fill="#1f2937" />
    </svg>
  );
}

export function Donut({ value, color = NAVY, size = 120 }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const r = 42, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`${Math.round(v)}%`}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="#e5e7eb" strokeWidth="16" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="16" strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 60 60)" strokeLinecap="butt" />
    </svg>
  );
}

// values: numbers (null = no data); the last bar is the selected month
export function Bars({ values, labels = [], color = NAVY, fmt = (n) => String(Math.round(n)), w = 170, h = 80, showLabels = true }) {
  const max = Math.max(1, ...values.map((v) => v || 0));
  const bw = w / values.length;
  return (
    <svg viewBox={`0 0 ${w} ${h + 14}`} width={w} style={{ maxWidth: "100%", height: "auto" }} role="img">
      {values.map((v, i) => {
        const bh = v ? Math.max(2, (v / max) * h) : 0;
        return (
          <g key={i}>
            <rect x={i * bw + bw * 0.18} y={h - bh} width={bw * 0.64} height={bh} rx="2" fill={color} opacity={i === values.length - 1 ? 1 : 0.55}><title>{`${labels[i] || ""}: ${v === null || v === undefined ? "no data" : fmt(v)}`}</title></rect>
            {showLabels && <text x={i * bw + bw / 2} y={h + 11} fontSize="8" textAnchor="middle" fill="#6b7280">{(labels[i] || "").slice(0, 3)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

// line chart; `target` draws a dashed reference line; `axes` shows y ticks and x labels
export function Line({ values, labels = [], color = NAVY, target = null, axes = false, w = 170, h = 70, fmt = (n) => String(Math.round(n * 10) / 10) }) {
  const nums = values.filter((v) => v !== null && v !== undefined);
  const pad = axes ? { l: 34, r: 10, t: 10, b: 20 } : { l: 4, r: 4, t: 6, b: 6 };
  const hi0 = Math.max(...nums, target ?? -Infinity, 1), lo0 = Math.min(...nums, target ?? Infinity, 0);
  const lo = axes ? Math.min(0, lo0) : lo0, hi = hi0 === lo ? lo + 1 : hi0 * (axes ? 1.1 : 1);
  const X = (i) => pad.l + (values.length === 1 ? 0 : (i / (values.length - 1)) * (w - pad.l - pad.r));
  const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const pts = values.map((v, i) => (v === null || v === undefined ? null : [X(i), Y(v), v, i])).filter(Boolean);
  const ticks = axes ? [0, 1, 2, 3, 4].map((k) => lo + ((hi - lo) * k) / 4) : [];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ maxWidth: w }} role="img">
      {ticks.map((t, i) => <g key={i}><line x1={pad.l} x2={w - pad.r} y1={Y(t)} y2={Y(t)} stroke={GRID} strokeWidth="1" /><text x={pad.l - 4} y={Y(t) + 3} fontSize="9" textAnchor="end" fill="#6b7280">{fmt(t)}</text></g>)}
      {target !== null && <line x1={pad.l} x2={w - pad.r} y1={Y(target)} y2={Y(target)} stroke="#9ca3af" strokeDasharray="4 3" strokeWidth="1" />}
      {pts.length > 1 && <polyline points={pts.map((p) => `${p[0]},${p[1]}`).join(" ")} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
      {pts.map((p) => <circle key={p[3]} cx={p[0]} cy={p[1]} r={axes ? 3.5 : 2.5} fill={color} stroke="#fff" strokeWidth="1.5"><title>{`${labels[p[3]] || ""}: ${fmt(p[2])}`}</title></circle>)}
      {axes && labels.map((l, i) => <text key={i} x={X(i)} y={h - 5} fontSize="9" textAnchor="middle" fill="#6b7280">{l}</text>)}
    </svg>
  );
}
