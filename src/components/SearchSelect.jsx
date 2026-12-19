import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { inputCls } from "./ui";

// A dropdown you can type in to search. Closes when you pick (single mode), press Done / Escape, or click elsewhere.
// options: [{ id, label }]; value: id (single) or [ids] (multi).
export default function SearchSelect({ options, value, onChange, placeholder = "Select…", multi = false, testid, className = "", clearLabel, open: openProp, onOpenChange }) {
  // open / onOpenChange let the parent keep the list open when it re-creates this control (the report swaps layouts after a pick)
  const [openSelf, setOpenSelf] = useState(false);
  const open = openProp ?? openSelf;
  const setOpen = (v) => { setOpenSelf(v); onOpenChange?.(v); };
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("touchstart", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => { if (!open) setQ(""); }, [open]);
  const sel = multi ? value || [] : value ? [value] : [];
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options; }, [options, q]);
  const text = multi ? (sel.length ? `${sel.length} selected` : placeholder) : (options.find((o) => o.id === value)?.label || placeholder);
  const pick = (id) => {
    if (multi) onChange(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    else { onChange(id); setOpen(false); }
  };
  return (
    <div className={`relative ${className}`} ref={box} data-testid={testid}>
      <button type="button" className={inputCls + " w-full flex items-center justify-between gap-2 text-left"} onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="truncate">{text}</span><ChevronDown size={14} className="shrink-0 text-stone-400" />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-[min(24rem,90vw)] bg-white border border-stone-200 rounded-lg shadow-lg">
          <div className="p-2 border-b border-stone-100 flex items-center gap-1.5">
            <Search size={14} className="text-stone-400" />
            <input autoFocus className="flex-1 text-sm outline-none" placeholder="Type to search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" data-testid="ss-search" />
          </div>
          <div className="max-h-64 overflow-auto p-1" role="listbox">
            {!multi && clearLabel && <button type="button" className="w-full text-left text-sm px-2 py-1.5 rounded hover:bg-stone-50 text-stone-500" onClick={() => pick("")}>{clearLabel}</button>}
            {shown.map((o) => (
              <button type="button" key={o.id} role="option" aria-selected={sel.includes(o.id)} onClick={() => pick(o.id)} data-testid="ss-option"
                className={`w-full text-left text-sm px-2 py-1.5 rounded hover:bg-stone-50 flex items-start gap-2 ${sel.includes(o.id) ? "bg-indigo-50" : ""}`}>
                {multi && <input type="checkbox" readOnly checked={sel.includes(o.id)} className="mt-1" tabIndex={-1} />}
                <span>{o.label}</span>
              </button>
            ))}
            {!shown.length && <div className="text-xs text-stone-400 px-2 py-2">Nothing matches “{q}”.</div>}
          </div>
          {multi && (
            <div className="p-2 border-t border-stone-100 flex items-center justify-between">
              <button type="button" className="text-xs underline text-stone-500" onClick={() => onChange([])}>Clear selection</button>
              <button type="button" className="text-xs bg-indigo-700 text-white rounded px-3 py-1" onClick={() => setOpen(false)} data-testid="ss-done">Done</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
