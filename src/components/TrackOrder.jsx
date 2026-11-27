import { useEffect, useState } from "react";
import { Loader2, Search, PackageCheck, Truck, ThumbsUp, IndianRupee, Ruler, FileCheck, Star, PackagePlus } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Field, inputCls, Btn } from "./ui";
import { ORDER_STATUSES } from "../lib/helpers";

export default function TrackOrder() {
  const params = new URLSearchParams(window.location.search);
  const [orderNumber, setOrderNumber] = useState(params.get("order") || "");
  const [code, setCode] = useState(params.get("code") || "");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);
  const [extras, setExtras] = useState([]);
  const [xf, setXf] = useState({ item: "", newItem: "", qty: "", sizes: "", note: "", name: "", phone: "" });
  const [xBusy, setXBusy] = useState(false);
  const [xMsg, setXMsg] = useState(null);
  const loadExtras = async () => {
    const { data } = await supabase.rpc("public_extra_requests", { p_order_number: orderNumber.trim(), p_tracking_code: code.trim() });
    setExtras(Array.isArray(data) ? data : []);
  };
  const submitExtra = async (e) => {
    e.preventDefault();
    const item = (xf.item === "__new" ? xf.newItem : xf.item).trim();
    setXBusy(true); setXMsg(null);
    const { data, error: err } = await supabase.rpc("public_request_extra", {
      p_order_number: orderNumber.trim(), p_tracking_code: code.trim(), p_item: item, p_qty: Number(xf.qty), p_new_item: xf.item === "__new",
      p_size_note: xf.sizes.trim() || null, p_note: xf.note.trim() || null, p_name: xf.name.trim(), p_phone: xf.phone.trim() || null,
    });
    setXBusy(false);
    if (err || !data?.ok) { setXMsg({ ok: false, text: data?.error || "Couldn't send your request. Please try again." }); return; }
    setXMsg({ ok: true, text: "Request sent. T&P Textiles will review it and the status will show below." });
    setXf({ ...xf, item: "", newItem: "", qty: "", sizes: "", note: "" });
    loadExtras();
  };

  const lookup = async (e) => {
    e?.preventDefault();
    if (!orderNumber.trim() || !code.trim()) return;
    setLoading(true);
    setError("");
    setSearched(true);
    const { data, error: rpcError } = await supabase.rpc("public_order_status", {
      p_order_number: orderNumber.trim(),
      p_tracking_code: code.trim(),
    });
    setLoading(false);
    if (rpcError || !data) {
      setError("We couldn't find an order matching that number and tracking code. Please double-check and try again.");
      setResult(null);
      return;
    }
    setResult(data);
    loadExtras();
  };

  // auto-lookup if the link already has both params
  useEffect(() => {
    if (params.get("order") && params.get("code")) {
      lookup();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Rejected by Customer" only appears in the tracker for an order that is in that state
const stages = ORDER_STATUSES.filter((s) => s !== "Rejected by Customer" || result?.status === "Rejected by Customer");
  const ready = !!orderNumber.trim() && !!code.trim();
  const deliveryUrl = (v) => `/?delivery=1&view=${v}&order=${encodeURIComponent(orderNumber.trim())}&code=${encodeURIComponent(code.trim())}`;
  const pageUrl = (p) => `/?${p}=1&order=${encodeURIComponent(orderNumber.trim())}&code=${encodeURIComponent(code.trim())}`;
  const stageIndex = result ? stages.indexOf(result.status) : -1;

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 flex flex-col items-center px-4 py-10">
      <div className="w-full max-w-lg">
        <div className="flex flex-col items-center mb-6">
          <img src="/logo-full-navy.png" alt="T&P Textiles" className="h-16 w-auto mb-1" />
          <p className="text-stone-500 text-sm">Track your order</p>
        </div>

        <Card className="p-5 mb-4">
          <form onSubmit={lookup} className="grid sm:grid-cols-2 gap-3">
            <Field label="Order number">
              <input required className={inputCls} placeholder="e.g. ORD-0001" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
            </Field>
            <Field label="Tracking code">
              <input required className={inputCls} placeholder="e.g. 8f3a2c" value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Btn type="submit" className="w-full justify-center" disabled={loading}>
                {loading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} Check status
              </Btn>
            </div>
            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2" role="toolbar" aria-label="Dispatch tools">
              {[["dispatches", "View dispatches", Truck, deliveryUrl("dispatches")], ["confirm", "Confirm what you received", ThumbsUp, deliveryUrl("confirm")], ["payments", "See payments", IndianRupee, deliveryUrl("payments")],
                ["measurements", "Measurements", Ruler, deliveryUrl("measurements")], ["agree", "Order agreement", FileCheck, pageUrl("agree")], ["feedback", "Give feedback", Star, pageUrl("feedback")]].map(([v, label, Icon, href]) => (
                <a key={v} href={ready ? href : undefined} aria-disabled={!ready}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium text-center ${ready ? "border-indigo-300 text-indigo-900 bg-indigo-50 hover:bg-indigo-100" : "border-stone-200 text-stone-400 bg-stone-50 pointer-events-none"}`}>
                  <Icon size={14} /> {label}
                </a>
              ))}
            </div>
          </form>
          <p className="text-xs text-stone-400 mt-2">Both the order number and tracking code were shared with you by T&amp;P Textiles.</p>
        </Card>

        {searched && !loading && error && (
          <Card className="p-5 text-sm text-rose-700 bg-rose-50 border-rose-200">{error}</Card>
        )}

        {result && (
          <Card className="p-5">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-semibold text-lg">{result.order_number}</h2>
              <span className="text-xs text-stone-500">{result.customer_name}</span>
            </div>

            {/* stage tracker */}
            <div className="flex items-center mt-4 mb-5 overflow-x-auto">
              {stages.map((s, idx) => {
                const isDone = idx < stageIndex || (idx === stageIndex && s === "Completed");
                const isCurrent = idx === stageIndex;
                return (
                  <div key={s} className="flex items-center flex-1 min-w-[70px]">
                    <div className="flex flex-col items-center flex-1">
                      <div
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          isCurrent ? "bg-indigo-900 text-white" : isDone ? "bg-emerald-500 text-white" : "bg-stone-200 text-stone-500"
                        }`}
                      >
                        {isDone && !isCurrent ? <PackageCheck size={12} /> : idx + 1}
                      </div>
                      <span className={`text-[10px] mt-1 text-center leading-tight ${isCurrent ? "font-semibold text-stone-900" : "text-stone-400"}`}>{s}</span>
                    </div>
                    {idx < stages.length - 1 && <div className={`h-0.5 flex-1 ${idx < stageIndex ? "bg-emerald-500" : "bg-stone-200"}`} />}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs text-stone-500 mb-5 text-center border-y border-stone-100 py-2">
              <div>
                <div className="text-stone-400">Ordered</div>
                <div className="font-medium text-stone-700">{result.order_date || "—"}</div>
              </div>
              <div>
                <div className="text-stone-400">Planned</div>
                <div className="font-medium text-stone-700">{result.planned_start_date || "—"} → {result.planned_end_date || "—"}</div>
              </div>
              <div>
                <div className="text-stone-400">Due</div>
                <div className="font-medium text-stone-700">{result.due_date || "—"}</div>
              </div>
            </div>

            <div className="text-xs font-semibold text-stone-600 uppercase mb-2">Items</div>
            <div className="space-y-3">
              {(result.items || []).map((it) => {
                const pct = it.required ? Math.min(100, (it.completed / it.required) * 100) : 0;
                return (
                  <div key={it.description}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="font-medium">{it.description}</span>
                      <span className="text-stone-500">{it.completed} / {it.required} completed</span>
                    </div>
                    <div className="h-2 bg-stone-100 rounded-full overflow-hidden mb-1">
                      <div className="h-full bg-indigo-700" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-xs text-stone-400">{it.delivered} delivered so far</div>
                  </div>
                );
              })}
              {(!result.items || result.items.length === 0) && <p className="text-sm text-stone-400">No item details available yet.</p>}
            </div>
          </Card>
        )}

        {result && !["Completed", "Rejected by Customer"].includes(result.status) && (
          <Card className="p-5 mt-4" data-extra-form>
            <div className="flex items-center gap-2 mb-1"><PackagePlus size={16} className="text-indigo-800" /><h3 className="font-semibold">Need more pieces?</h3></div>
            <p className="text-xs text-stone-500 mb-3">Request additional quantity on this order. Our team reviews it, and once approved it is added to your order.</p>
            <form onSubmit={submitExtra} className="grid sm:grid-cols-2 gap-3">
              <Field label="Item">
                <select required className={inputCls} value={xf.item} onChange={(e) => setXf({ ...xf, item: e.target.value })} aria-label="Item">
                  <option value="">Choose…</option>
                  {(result.items || []).map((it) => <option key={it.description} value={it.description}>{it.description}</option>)}
                  <option value="__new">Another item (not on this order)</option>
                </select>
              </Field>
              {xf.item === "__new"
                ? <Field label="Item name"><input required className={inputCls} value={xf.newItem} onChange={(e) => setXf({ ...xf, newItem: e.target.value })} aria-label="New item name" placeholder="e.g. Girls skirt navy" /></Field>
                : <Field label="Extra quantity"><input required type="number" min="1" className={inputCls} value={xf.qty} onChange={(e) => setXf({ ...xf, qty: e.target.value })} aria-label="Extra quantity" /></Field>}
              {xf.item === "__new" && <Field label="Extra quantity"><input required type="number" min="1" className={inputCls} value={xf.qty} onChange={(e) => setXf({ ...xf, qty: e.target.value })} aria-label="Extra quantity" /></Field>}
              <Field label="Sizes (optional)"><input className={inputCls} value={xf.sizes} onChange={(e) => setXf({ ...xf, sizes: e.target.value })} placeholder="e.g. 32 × 10, 34 × 15" /></Field>
              <Field label="Your name"><input required className={inputCls} value={xf.name} onChange={(e) => setXf({ ...xf, name: e.target.value })} aria-label="Your name" /></Field>
              <Field label="Phone (optional)"><input className={inputCls} value={xf.phone} onChange={(e) => setXf({ ...xf, phone: e.target.value })} /></Field>
              <div className="sm:col-span-2"><Field label="Note (optional)"><input className={inputCls} value={xf.note} onChange={(e) => setXf({ ...xf, note: e.target.value })} placeholder="Anything we should know" /></Field></div>
              <div className="sm:col-span-2"><Btn type="submit" className="w-full justify-center" disabled={xBusy}>{xBusy ? <Loader2 size={15} className="animate-spin" /> : <PackagePlus size={15} />} Submit request</Btn></div>
            </form>
            {xMsg && <p className={`text-sm mt-2 ${xMsg.ok ? "text-emerald-700" : "text-rose-700"}`}>{xMsg.text}</p>}
            {extras.length > 0 && (
              <div className="mt-4 border-t border-stone-100 pt-3">
                <div className="text-xs font-semibold text-stone-600 uppercase mb-2">Your requests</div>
                <ul className="space-y-1.5 text-sm">
                  {extras.map((x, i) => (
                    <li key={i} className="flex items-center justify-between gap-2">
                      <span>{x.item} <span className="text-stone-400">+{x.quantity}</span>{x.decision_note ? <span className="block text-xs text-stone-400">{x.decision_note}</span> : null}</span>
                      <span className={`text-[11px] font-medium rounded-full px-2 py-0.5 ${x.status === "Approved" ? "bg-emerald-100 text-emerald-800" : x.status === "Rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>{x.status === "Pending" ? "Waiting for approval" : x.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
