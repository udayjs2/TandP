import { useMemo } from "react";

// Graphical overview under the Action Tracker table: KPI rings and stacked charts that scale to the screen
// (laptop: 4 across, tablet: 2, phone: 1). Click a ring / bar to filter the table above.
export const STATUS_ORDER = ["Open", "In Progress", "Done", "Cancelled"];
export const STATUS_LBL = { Open: "To Do", "In Progress": "In Progress", Done: "Done", Cancelled: "Can't Do" };
export const STATUS_COL = { Open: "#2f3f87", "In Progress": "#0284c7", Done: "#059669", Cancelled: "#ea580c" };
const INK = "#44403c", GRID = "#e7e5e4";
const KIND_LBL = { followup: "Follow-up", note: "From notes", manual: "Added by hand" };
const short = (s, n = 16) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));
const isOpen = (a) => a.status === "Open" || a.status === "In Progress";
const monthKey = (d) => String(d || "").slice(0, 7);
const monthLbl = (k) => { const [y, m] = k.split("-"); return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1] + " " + y.slice(2); };

function Tile({ title, hint, children, className = "" }) {
  return (
    <div className={`bg-white border border-stone-200 rounded-xl shadow-sm p-3 min-w-0 ${className}`}>
      <div className="text-center text-sm font-semibold" style={{ color: "#2f3f87" }}>{title}</div>
      {hint && <div className="text-center text-[11px] text-stone-500 mb-1">{hint}</div>}
      {children}
    </div>
  );
}

function Legend({ items }) {
  return <div className="flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-[11px] text-stone-600 my-1">{items.map(([name, color, line]) => <span key={name} className="inline-flex items-center gap-1">{line ? <i className="inline-block w-3 h-0.5" style={{ background: color }} /> : <i className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: color }} />}{name}</span>)}</div>;
}

function Ring({ label, value, color, onClick, testid, sub }) {
  return (
    <button type="button" onClick={onClick} data-testid={testid} className="bg-white border border-stone-200 rounded-xl shadow-sm p-3 text-center hover:border-indigo-300 min-w-0">
      <div className="text-sm font-semibold" style={{ color: "#2f3f87" }}>{label}</div>
      <svg viewBox="0 0 100 100" className="w-24 sm:w-28 mx-auto mt-1" role="img" aria-label={`${label}: ${value}`}>
        <circle cx="50" cy="50" r="42" fill="none" stroke="#eceff8" strokeWidth="9" />
        <circle cx="50" cy="50" r="42" fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${Math.max(0, Math.min(1, sub ?? 1)) * 263.9} 263.9`} transform="rotate(-90 50 50)" />
        <text x="50" y="60" textAnchor="middle" fontSize="30" fontWeight="600" fill="#1c1917">{value}</text>
      </svg>
    </button>
  );
}

// vertical stacked columns (+ optional line on the same scale), horizontal stacked bars when `horizontal`
function Stacked({ labels, series, line, horizontal, onSeg, testid }) {
  const totals = labels.map((_, i) => series.reduce((t, s) => t + (s.values[i] || 0), 0));
  const max = Math.max(1, ...totals, ...(line ? line.values : [0]));
  if (!labels.length || totals.every((t) => t === 0)) return <p className="text-xs text-stone-400 text-center py-8">No data yet</p>;
  if (horizontal) {
    const rowH = 26, W = 520, L = 118, R = 34, H = labels.length * rowH + 22, pw = W - L - R;
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" data-testid={testid} role="img">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={L + pw * f} x2={L + pw * f} y1={4} y2={H - 16} stroke={GRID} /><text x={L + pw * f} y={H - 4} textAnchor="middle" fontSize="10" fill="#78716c">{Math.round(max * f)}</text></g>)}
        {labels.map((lab, i) => {
          let x = L; const y = 6 + i * rowH;
          return (
            <g key={lab}>
              <text x={L - 6} y={y + 12} textAnchor="end" fontSize="11" fill={INK}>{short(lab, 18)}</text>
              {series.map((s) => { const v = s.values[i] || 0; if (!v) return null; const w = (v / max) * pw; const el = <rect key={s.name} x={x} y={y} width={w} height={rowH - 8} fill={s.color} className={onSeg ? "cursor-pointer" : ""} onClick={() => onSeg?.(lab, s.name, i)} data-testid={`${testid}-seg`}><title>{`${lab} · ${s.name}: ${v}`}</title></rect>; x += w; return el; })}
              <text x={x + 4} y={y + 12} fontSize="11" fontWeight="600" fill={INK}>{totals[i]}</text>
            </g>
          );
        })}
      </svg>
    );
  }
  const W = 520, H = 230, L = 30, R = 30, T = 16, B = 34, pw = W - L - R, ph = H - T - B, bw = Math.min(46, (pw / labels.length) * 0.62), step = pw / labels.length;
  const y = (v) => T + ph - (v / max) * ph;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto mx-auto" style={{ maxHeight: 300 }} data-testid={testid} role="img">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke={GRID} /><text x={L - 4} y={y(max * f) + 3} textAnchor="end" fontSize="10" fill="#78716c">{Math.round(max * f)}</text></g>)}
      {labels.map((lab, i) => {
        let acc = 0; const cx = L + step * i + step / 2;
        return (
          <g key={lab}>
            {series.map((s) => { const v = s.values[i] || 0; if (!v) return null; const y0 = y(acc + v), h = y(acc) - y0; acc += v; return <rect key={s.name} x={cx - bw / 2} y={y0} width={bw} height={h} fill={s.color} className={onSeg ? "cursor-pointer" : ""} onClick={() => onSeg?.(lab, s.name, i)} data-testid={`${testid}-seg`}><title>{`${lab} · ${s.name}: ${v}`}</title></rect>; })}
            {totals[i] > 0 && <text x={cx} y={y(totals[i]) - 3} textAnchor="middle" fontSize="11" fontWeight="600" fill={INK}>{totals[i]}</text>}
            <text x={cx} y={H - 16} textAnchor="middle" fontSize="10" fill="#57534e">{short(lab, 11)}</text>
          </g>
        );
      })}
      {line && <><polyline fill="none" stroke={line.color} strokeWidth="2" points={labels.map((_, i) => `${L + step * i + step / 2},${y(line.values[i] || 0)}`).join(" ")} />
        {labels.map((_, i) => <circle key={i} cx={L + step * i + step / 2} cy={y(line.values[i] || 0)} r="3" fill="#fff" stroke={line.color} strokeWidth="2"><title>{`${line.name}: ${line.values[i] || 0}`}</title></circle>)}</>}
    </svg>
  );
}

export default function ActionCharts({ actions, leadOf, empName, today, filterText, onReset, onStatus, onOverdue, onToday, onAssignee, onKind }) {
  const d = useMemo(() => {
    const by = (fn) => { const m = {}; actions.forEach((a) => { const k = fn(a); (m[k] = m[k] || []).push(a); }); return m; };
    const count = (list, st) => list.filter((a) => a.status === st).length;
    // 1. created per month (last 8 months) + number of different assignees
    const months = [...new Set(actions.map((a) => monthKey(a.created_at || a.due_date)).filter(Boolean))].sort().slice(-8);
    const mBy = by((a) => monthKey(a.created_at || a.due_date));
    const util = { labels: months.map(monthLbl), series: STATUS_ORDER.map((s) => ({ name: STATUS_LBL[s], color: STATUS_COL[s], values: months.map((m) => count(mBy[m] || [], s)) })), line: { name: "Different assignees", color: "#111827", values: months.map((m) => new Set((mBy[m] || []).map((a) => a.assigned_to).filter(Boolean)).size) } };
    // 2. by lead stage
    const stBy = by((a) => leadOf[a.lead_id]?.status || "—"); const stages = Object.keys(stBy).sort((a, b) => stBy[b].length - stBy[a].length).slice(0, 8);
    const stage = { labels: stages, series: STATUS_ORDER.map((s) => ({ name: STATUS_LBL[s], color: STATUS_COL[s], values: stages.map((k) => count(stBy[k], s)) })) };
    // 3. open actions by due date
    const days = (a) => Math.round((new Date(a.due_date) - new Date(today)) / 86400000);
    const dueB = ["Overdue", "Today", "1–7 days", "8–30 days", "Later", "No date"];
    const bucket = (a) => !a.due_date ? "No date" : days(a) < 0 ? "Overdue" : days(a) === 0 ? "Today" : days(a) <= 7 ? "1–7 days" : days(a) <= 30 ? "8–30 days" : "Later";
    const dBy = by(bucket); const op = actions.filter(isOpen);
    const dBy2 = {}; op.forEach((a) => { (dBy2[bucket(a)] = dBy2[bucket(a)] || []).push(a); });
    const due = { labels: dueB, series: ["Open", "In Progress"].map((s) => ({ name: STATUS_LBL[s], color: STATUS_COL[s], values: dueB.map((k) => count(dBy2[k] || [], s)) })) };
    // 4. leaderboard
    const whoBy = by((a) => a.assigned_to || "none"); const who = Object.keys(whoBy).sort((a, b) => whoBy[b].length - whoBy[a].length).slice(0, 8);
    const board = { keys: who, labels: who.map((k) => (k === "none" ? "Not assigned" : empName(k) || "—")), series: STATUS_ORDER.map((s) => ({ name: STATUS_LBL[s], color: STATUS_COL[s], values: who.map((k) => count(whoBy[k], s)) })) };
    // 5. by type
    const kinds = ["followup", "note", "manual"]; const kBy = by((a) => a.kind || "manual");
    const kind = { keys: kinds, labels: kinds.map((k) => KIND_LBL[k]), series: STATUS_ORDER.map((s) => ({ name: STATUS_LBL[s], color: STATUS_COL[s], values: kinds.map((k) => count(kBy[k] || [], s)) })) };
    const overdue = op.filter((a) => a.due_date && a.due_date < today).length;
    return { util, stage, due, board, kind, overdue, done: count(actions, "Done"), open: op.length, todayN: op.filter((a) => a.due_date === today).length, total: actions.length, cant: count(actions, "Cancelled") };
  }, [actions, leadOf, today]); // eslint-disable-line

  const legend = (series) => <Legend items={series.map((s) => [s.name, s.color])} />;
  return (
    <section className="space-y-3" data-testid="action-charts" aria-label="Action tracker overview">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sm" style={{ color: "#2f3f87" }}>Action tracker overview</h3>
        <span className="text-[11px] text-stone-400">Click a ring or a bar to filter the table above</span>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="col-span-2 lg:col-span-1 rounded-xl p-3 text-white flex flex-col justify-center text-center min-h-[8rem]" style={{ background: "linear-gradient(135deg,#1f2a5c,#2f3f87)" }} data-testid="chart-filters">
          <div className="text-sm font-semibold mb-1">Data filters</div>
          <div className="text-[11px] opacity-90 leading-snug">{filterText}</div>
          <button type="button" onClick={onReset} className="mt-2 mx-auto text-[11px] underline opacity-90 hover:opacity-100">Reset all filters</button>
        </div>
        <Ring label="Completed" value={d.done} color={STATUS_COL.Done} sub={d.total ? d.done / d.total : 0} onClick={() => onStatus(["Done"])} testid="ring-done" />
        <Ring label="Open" value={d.open} color={STATUS_COL.Open} sub={d.total ? d.open / d.total : 0} onClick={() => onStatus(["Open", "In Progress"])} testid="ring-open" />
        <Ring label="Overdue" value={d.overdue} color="#dc2626" sub={d.open ? d.overdue / d.open : 0} onClick={onOverdue} testid="ring-overdue" />
        <Ring label="Due today" value={d.todayN} color="#d97706" sub={d.open ? d.todayN / d.open : 0} onClick={onToday} testid="ring-today" />
      </div>
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
        <Tile title="Action tracker utilisation" hint="Actions created each month, with the number of different assignees" className="xl:col-span-2">
          {legend(d.util.series)}<Legend items={[["Different assignees", "#111827", true]]} /><Stacked testid="chart-util" labels={d.util.labels} series={d.util.series} line={d.util.line} />
        </Tile>
        <Tile title="Actions by type" hint="Click a bar to filter">
          {legend(d.kind.series)}<Stacked testid="chart-kind" labels={d.kind.labels} series={d.kind.series} onSeg={(l, s, i) => onKind(d.kind.keys[i])} />
        </Tile>
        <Tile title="Actions by lead stage">
          {legend(d.stage.series)}<Stacked testid="chart-stage" horizontal labels={d.stage.labels} series={d.stage.series} />
        </Tile>
        <Tile title="Open actions by due date" hint="Overdue actions need attention first">
          {legend(d.due.series)}<Stacked testid="chart-due" labels={d.due.labels} series={d.due.series} onSeg={(l) => (l === "Overdue" ? onOverdue() : l === "Today" ? onToday() : null)} />
        </Tile>
        <Tile title="Actions leaderboard" hint="Click a bar to see that person's actions">
          {legend(d.board.series)}<Stacked testid="chart-board" horizontal labels={d.board.labels} series={d.board.series} onSeg={(l, s, i) => onAssignee(d.board.keys[i])} />
        </Tile>
      </div>
    </section>
  );
}
