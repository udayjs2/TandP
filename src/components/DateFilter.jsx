import { useState } from "react";
import { inputCls } from "./ui";

const istMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
// All dates / one month / date range, plus a sort choice. `inPeriod(dateStr)` takes a YYYY-MM-DD date.
export function useDateFilter(defaultSort = "date-desc") {
  const [mode, setMode] = useState("all");
  const [month, setMonth] = useState(istMonth());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState(defaultSort);
  const inPeriod = (d) => {
    const day = String(d || "").slice(0, 10);
    if (mode === "month") return !month || day.slice(0, 7) === month;
    if (mode === "range") return (!from || (day && day >= from)) && (!to || (day && day <= to));
    return true;
  };
  const clear = () => { setMode("all"); setFrom(""); setTo(""); };
  const label = mode === "month" && month ? new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    : mode === "range" ? `${from || "start"} to ${to || "today"}` : "All dates";
  return { mode, setMode, month, setMonth, from, setFrom, to, setTo, sort, setSort, inPeriod, clear, active: mode !== "all", label };
}

export default function DateFilterBar({ f, dateLabel = "Date", sortOptions, count, tid = "df" }) {
  const sel = `${inputCls} !py-1.5 !text-sm`;
  const opts = sortOptions || [["date-desc", "Date: newest first"], ["date-asc", "Date: oldest first"]];
  return (
    <div className="flex items-end gap-3 flex-wrap rounded-xl border border-stone-200 bg-white px-3 py-2.5" data-testid={`${tid}-bar`}>
      <label className="text-[11px] text-stone-500 flex flex-col gap-1">{dateLabel}
        <select className={sel} value={f.mode} onChange={(e) => f.setMode(e.target.value)} data-testid={`${tid}-mode`}>
          <option value="all">All dates</option><option value="month">A month</option><option value="range">Date range</option>
        </select>
      </label>
      {f.mode === "month" && (
        <label className="text-[11px] text-stone-500 flex flex-col gap-1">Month
          <input type="month" className={sel} value={f.month} onChange={(e) => f.setMonth(e.target.value)} data-testid={`${tid}-month`} />
        </label>
      )}
      {f.mode === "range" && (<>
        <label className="text-[11px] text-stone-500 flex flex-col gap-1">From
          <input type="date" className={sel} value={f.from} max={f.to || undefined} onChange={(e) => f.setFrom(e.target.value)} data-testid={`${tid}-from`} />
        </label>
        <label className="text-[11px] text-stone-500 flex flex-col gap-1">To
          <input type="date" className={sel} value={f.to} min={f.from || undefined} onChange={(e) => f.setTo(e.target.value)} data-testid={`${tid}-to`} />
        </label>
      </>)}
      <label className="text-[11px] text-stone-500 flex flex-col gap-1">Sort
        <select className={sel} value={f.sort} onChange={(e) => f.setSort(e.target.value)} data-testid={`${tid}-sort`}>
          {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      {f.active && <button type="button" onClick={f.clear} className="text-xs text-[#2f3f87] underline pb-2" data-testid={`${tid}-clear`}>Clear dates</button>}
      {count != null && <span className="text-xs text-stone-500 pb-2 ml-auto" data-testid={`${tid}-count`}>{count}</span>}
    </div>
  );
}
