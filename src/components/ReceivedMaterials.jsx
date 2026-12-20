import { useEffect, useState } from "react";
import { PackageCheck, BellRing } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Modal } from "./ui";
import { fmtMoney, todayStr } from "../lib/helpers";

const fmtD = (iso) => { const [y, m, d] = String(iso || "").split("-"); return d ? `${d}/${m}/${y}` : "—"; };
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// Materials received at the factory against purchase requests, for the Production Manager, General Manager and Admin.
// Each entry stays on the dashboard for one week after it was received, then drops off by itself.
export default function ReceivedMaterials({ profile }) {
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState({});
  const [fresh, setFresh] = useState(null); // banner for a receipt that arrives while the dashboard is open
  const allowed = ["admin", "gm", "pm"].includes(profile?.role);

  const load = async () => {
    const since = addDays(todayStr(), -2);
    const [{ data }, { data: ords }] = await Promise.all([
      supabase.from("purchase_requests").select("*").not("received_at", "is", null).gte("received_at", since).order("received_at", { ascending: false }),
      supabase.from("orders").select("id, order_number, customer_name"),
    ]);
    setRows(data || []);
    setOrders(Object.fromEntries((ords || []).map((o) => [o.id, `${o.order_number} — ${o.customer_name}`])));
  };

  useEffect(() => {
    if (!allowed) return undefined;
    load();
    const ch = supabase.channel("received-materials").on("postgres_changes", { event: "UPDATE", schema: "public", table: "purchase_requests" }, (p) => {
      if (p.new?.received_at && !p.old?.received_at) setFresh(`${p.new.category}: ${p.new.item}`);
      load();
    }).subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  const [open, setOpen] = useState(false);
  if (!allowed || !rows) return null;
  const today = todayStr();
  const qtyOf = (r) => `${r.received_qty ?? r.quantity ?? "—"}${r.unit ? ` ${r.unit}` : ""}`;
  if (rows.length === 0) {
    return <div className="flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800" data-received-materials><PackageCheck size={14} className="mr-2" /> No material received at the factory in the last 3 days.</div>;
  }
  // scrolling strip like the alerts; the list is shown twice so the loop has no gap
  const strip = rows.map((r) => {
    const short = r.received_qty != null && r.quantity != null && Number(r.received_qty) < Number(r.quantity);
    return (
      <span key={r.id} className="inline-flex items-center gap-2 mx-8 whitespace-nowrap">
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
        {r.received_at >= addDays(today, -1) && <b className="bg-white text-emerald-700 text-[10px] rounded px-1.5 py-0.5">NEW</b>}
        <b>{r.item}</b>{r.size ? ` (${r.size})` : ""} — {qtyOf(r)}{short ? " (short)" : ""}{r.vendor ? ` · ${r.vendor}` : ""} · {fmtD(r.received_at)}
      </span>
    );
  });
  return (
    <div data-received-materials data-testid="received-ticker">
      <style>{`
        @keyframes tp-scroll-recv { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        .tp-recv-track { display: inline-flex; animation: tp-scroll-recv ${Math.max(25, rows.length * 12)}s linear infinite; }
        .tp-recv:hover .tp-recv-track { animation-play-state: paused; }
      `}</style>
      <div className="flex items-stretch rounded-lg overflow-hidden border border-emerald-700 bg-emerald-600 text-white shadow-sm">
        <button onClick={() => setOpen(true)} className="flex items-center gap-1.5 bg-emerald-800 px-3 py-2 text-xs font-bold whitespace-nowrap hover:bg-emerald-900" title="Open the full list">
          <PackageCheck size={14} /> <span className="hidden sm:inline">MATERIAL RECEIVED</span><span className="sm:hidden">RECEIVED</span> · {rows.length}
        </button>
        <div className="tp-recv flex-1 overflow-hidden py-2 text-sm cursor-pointer" onClick={() => setOpen(true)}>
          <div className="tp-recv-track">{strip}{strip}</div>
        </div>
      </div>
      {fresh && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <span className="flex items-center gap-2"><BellRing size={15} /> Just received at the factory: <b>{fresh}</b></span>
          <button onClick={() => setFresh(null)} className="text-xs text-emerald-800 underline">Dismiss</button>
        </div>
      )}
      {open && (
        <Modal title={`Material received at the factory — last 3 days (${rows.length})`} onClose={() => setOpen(false)}>
          <ul className="divide-y divide-stone-100" data-testid="received-list">
            {rows.map((r) => {
              const short = r.received_qty != null && r.quantity != null && Number(r.received_qty) < Number(r.quantity);
              return (
                <li key={r.id} className="py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0"><div className="font-medium text-sm">{r.item}{r.size ? <span className="ml-1.5 text-[11px] font-normal px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">Size {r.size}</span> : null}</div>
                    <div className="text-[11px] text-stone-500">{r.category}{r.vendor ? ` · ${r.vendor}` : ""}</div></div>
                  <div className="text-right shrink-0"><div className={`font-mono text-sm ${short ? "text-amber-700 font-semibold" : ""}`}>{qtyOf(r)}{short ? <span className="text-[10px] font-sans"> short</span> : null}</div><div className="text-[11px] text-stone-400">{fmtD(r.received_at)}</div></div>
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
    </div>
  );
}

// Pop-up shown when the Production Manager, General Manager or Admin opens the app (or while it is open) and there is
// material received at the factory they haven't acknowledged yet. "Got it" is remembered on this device for that user.
export function ReceivedPopup({ profile, onView }) {
  const allowed = ["admin", "gm", "pm"].includes(profile?.role);
  const storeKey = `tp-recv-seen-${profile?.id}`;
  const [list, setList] = useState([]);
  const seen = () => { try { return JSON.parse(localStorage.getItem(storeKey) || "[]"); } catch { return []; } };

  const load = async () => {
    const since = addDays(todayStr(), -2);
    const { data } = await supabase.from("purchase_requests").select("*").not("received_at", "is", null).gte("received_at", since).order("received_at", { ascending: false });
    const done = new Set(seen());
    setList((data || []).filter((r) => !done.has(r.id)));
  };
  useEffect(() => {
    if (!allowed) return undefined;
    load();
    const ch = supabase.channel("received-popup").on("postgres_changes", { event: "UPDATE", schema: "public", table: "purchase_requests" }, load).subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, profile?.id]);

  if (!allowed || list.length === 0) return null;
  const ack = (view) => {
    try { localStorage.setItem(storeKey, JSON.stringify([...new Set([...seen(), ...list.map((r) => r.id)])].slice(-200))); } catch { /* ignore */ }
    setList([]);
    if (view) onView?.();
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-label="Material received" data-received-popup>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[85vh] overflow-y-auto p-5">
        <div className="flex items-center gap-2 mb-1"><span className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center"><PackageCheck size={18} /></span>
          <div><h3 className="font-semibold">Material received at factory</h3><p className="text-xs text-stone-500">{list.length} new {list.length === 1 ? "delivery" : "deliveries"} since you last checked</p></div></div>
        <ul className="mt-3 space-y-2">
          {list.slice(0, 8).map((r) => {
            const short = r.received_qty != null && r.quantity != null && Number(r.received_qty) < Number(r.quantity);
            return (
              <li key={r.id} className="rounded-lg border border-stone-200 px-3 py-2 text-sm">
                <div className="font-medium">{r.item}{r.size ? <span className="ml-1.5 text-[11px] font-normal px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">Size {r.size}</span> : null}</div>
                <div className="text-xs text-stone-600 mt-0.5">
                  <span className={short ? "text-amber-700 font-semibold" : ""}>{r.received_qty ?? r.quantity ?? "—"}{r.unit ? ` ${r.unit}` : ""}{short ? ` of ${r.quantity} (short)` : ""}</span>
                  {r.vendor ? ` · ${r.vendor}` : ""} · {fmtD(r.received_at)}{r.received_by ? ` · by ${r.received_by}` : ""}
                </div>
                {r.inventory_posted && <div className="text-[11px] text-stone-400">Stock: {r.inventory_posted}</div>}
              </li>
            );
          })}
        </ul>
        {list.length > 8 && <p className="text-xs text-stone-400 mt-2">+{list.length - 8} more on the dashboard</p>}
        <div className="flex gap-2 mt-4 justify-end">
          <button onClick={() => ack(false)} className="px-3 py-1.5 text-sm rounded-lg border border-stone-200 text-stone-600">Got it</button>
          <button onClick={() => ack(true)} className="px-3 py-1.5 text-sm rounded-lg bg-indigo-900 text-white">View on dashboard</button>
        </div>
      </div>
    </div>
  );
}
