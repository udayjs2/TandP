import { X, Search } from "lucide-react";

export function Card({ children, className = "", ...rest }) {
  return (
    <div className={`bg-white border border-stone-200 rounded-xl shadow-sm ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function StatCard({ label, value, sub, tone = "slate", icon: Icon, onClick, active }) {
  const tones = {
    slate: "text-stone-900",
    good: "text-emerald-700",
    warn: "text-amber-700",
    bad: "text-rose-700",
  };
  return (
    <Card className={`p-4 flex flex-col gap-1 ${onClick ? `cursor-pointer hover:bg-stone-50 ${active ? "ring-2 ring-indigo-600" : ""}` : ""}`} {...(onClick ? { onClick, role: "button", tabIndex: 0, "data-clickable": "1", onKeyDown: (e) => e.key === "Enter" && onClick() } : {})}>
      <div className="flex items-center justify-between text-stone-500">
        <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
        {Icon && <Icon size={16} strokeWidth={1.75} />}
      </div>
      <div className={`text-2xl font-semibold font-mono ${tones[tone]}`}>{value}</div>
      {sub && <div className="text-xs text-stone-500">{sub}</div>}
      {onClick && <div className="text-[10px] text-indigo-700">Click for details</div>}
    </Card>
  );
}

export function Modal({ title, onClose, children, wide }) {
  return (
    <div className="fixed inset-0 bg-stone-900/40 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div
        className={`bg-white rounded-xl shadow-xl w-full ${wide ? "max-w-3xl" : "max-w-lg"} max-h-[85vh] overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 sticky top-0 bg-white rounded-t-xl">
          <h3 className="font-semibold text-stone-900">{title}</h3>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children }) {
  return (
    <label className="block mb-3">
      <span className="block text-xs font-medium text-stone-600 mb-1">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  "w-full border border-stone-300 rounded-lg px-3 py-2 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400";

export function Btn({ children, onClick, variant = "primary", type = "button", className = "", disabled = false, ...rest }) {
  const variants = {
    primary: "bg-indigo-900 text-white hover:bg-indigo-800",
    ghost: "bg-transparent text-stone-600 hover:bg-stone-100",
    danger: "bg-rose-50 text-rose-700 hover:bg-rose-100",
  };
  return (
    <button
      {...rest}
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

// ---------- search (shared by every list) ----------
// every word typed must appear somewhere in the row's text (any order, case-insensitive)
export const matchQ = (q, ...vals) => {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = vals.flat(2).map((v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v))).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
};

export function SearchBox({ value, onChange, placeholder = "Search…", className = "" }) {
  return (
    <div className={`relative ${className}`} data-search-box>
      <Search size={14} className="absolute left-2.5 top-2.5 text-stone-400 pointer-events-none" />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-stone-300 rounded-lg pl-8 pr-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
      />
    </div>
  );
}

// wide modal for the big forms (order spec, quality gates, print previews)
export function WideModal({ title, onClose, children, wide = "max-w-5xl" }) {
  return (
    <div className="fixed inset-0 bg-stone-900/40 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className={`bg-white rounded-xl shadow-xl w-full ${wide} max-h-[92vh] overflow-y-auto`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-stone-200 sticky top-0 bg-white rounded-t-xl z-10">
          <h3 className="font-semibold text-stone-900">{title}</h3>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700"><X size={18} /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
