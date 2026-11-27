import { useEffect, useState } from "react";
import { PackageCheck, BellRing } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card } from "./ui";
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
    const since = addDays(todayStr(), -7);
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

  if (!allowed || !rows) return null;
  const today = todayStr();
  return (
    <Card className="p-4" data-received-materials>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h3 className="font-semibold text-sm flex items-center gap-2"><PackageCheck size={16} className="text-emerald-700" /> Materials received at factory <span className="text-xs font-normal text-stone-400">· last 7 days</span></h3>
        {rows.length > 0 && <span className="text-xs rounded-full px-2 py-0.5 bg-emerald-50 text-emerald-800">{rows.length} received</span>}
      </div>
      {fresh && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <span className="flex items-center gap-2"><BellRing size={15} /> Just received at the factory: <b>{fresh}</b></span>
          <button onClick={() => setFresh(null)} className="text-xs text-emerald-800 underline">Dismiss</button>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-stone-400">Nothing received this week. Received purchase requests show here for 7 days.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr className="text-left text-[11px] uppercase text-stone-500 border-b border-stone-200">
                <th className="py-1.5 pr-3">Material</th><th className="pr-3">Ordered for</th><th className="pr-3 text-right">Requested</th><th className="pr-3 text-right">Received</th>
                <th className="pr-3">Vendor</th><th className="pr-3 text-right">Amount</th><th className="pr-3">Received</th><th>Added to stock</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isNew = r.received_at >= addDays(today, -1);
                const short = r.received_qty != null && r.quantity != null && Number(r.received_qty) < Number(r.quantity);
                return (
                  <tr key={r.id} className="border-b border-stone-100 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{r.item}{r.size ? <span className="ml-1.5 text-[11px] font-normal px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">Size {r.size}</span> : null}{isNew && <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-600 text-white">NEW</span>}</div>
                      <div className="text-[11px] text-stone-500">{r.category}{r.received_notes ? ` · ${r.received_notes}` : ""}</div>
                    </td>
                    <td className="pr-3 text-xs text-stone-600">{r.order_id ? orders[r.order_id] || "—" : "Stock"}</td>
                    <td className="pr-3 text-right font-mono">{r.quantity ?? "—"} {r.unit || ""}</td>
                    <td className={`pr-3 text-right font-mono ${short ? "text-amber-700 font-semibold" : ""}`}>{r.received_qty ?? "—"} {r.unit || ""}{short && <div className="text-[10px] font-sans">short</div>}</td>
                    <td className="pr-3 text-xs">{r.vendor || "—"}</td>
                    <td className="pr-3 text-right font-mono">{(r.invoice_amount ?? r.amount) != null ? fmtMoney(r.invoice_amount ?? r.amount) : "—"}</td>
                    <td className="pr-3 text-xs whitespace-nowrap">{fmtD(r.received_at)}<div className="text-stone-400">{r.received_by || ""}</div></td>
                    <td className="text-xs text-stone-600">{r.inventory_posted || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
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
    const since = addDays(todayStr(), -7);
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
