import { useEffect, useState } from "react";
import { BundleTag, BundleScan, HandoverPanel, parseBundleText } from "./BundleQR";
import { Check, X, AlertTriangle, CheckCircle2, Scissors, Trash2, Send, History, Plus, QrCode, ScanLine } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Modal, Field, inputCls, Btn, SearchBox, matchQ } from "./ui";
import { todayStr } from "../lib/helpers";
import GarmentMaster from "./GarmentMaster";
import CuttingPlanView from "./CuttingPlan";
import { OrderPrintModal } from "./OrderPrint";
import { itemSizes, itemSizeText, garmentNameForPrefix, registerGarmentNames, sizeKey, garmentOfItem, SIZE_MODES, LETTER_ORDER } from "../lib/garments";

const LETTER_SIZES = ["2XS", "XS", "S", "M", "L", "XL", "2XL"];
// Numeric sizes are even numbers as sold in the market.
const range = (a, b) => Array.from({ length: (b - a) / 2 + 1 }, (_, i) => String(a + i * 2));
export const TSHIRT_SIZES = range(20, 44);
export const PANT_SIZES = range(18, 44);
const SIZES18_44 = range(18, 44);
// Knicker sizes run 9 to 26, every number
export const KNICKER_SIZES = Array.from({ length: 18 }, (_, i) => String(9 + i));
// prefix is stored with the number (e.g. "CHUD-24") so the same number in
// different garments stays separate. Letter sizes are stored as-is.
export const SIZE_GROUPS = [
  { key: "letter", prefix: "", label: "Letter sizes (2XS–2XL)", sizes: LETTER_SIZES },
  { key: "tshirt", prefix: "T", label: "T-shirt (20–44)", sizes: TSHIRT_SIZES },
  { key: "pant", prefix: "P", label: "Pant (18–44)", sizes: PANT_SIZES },
  { key: "knicker", prefix: "KNICKER", label: "Knicker (9–26)", sizes: KNICKER_SIZES },
  { key: "chud", prefix: "CHUD", label: "Chudidhar (18–44)", sizes: SIZES18_44 },
  { key: "short", prefix: "SHORT", label: "Short (18–44)", sizes: SIZES18_44 },
  { key: "shirt", prefix: "SHIRT", label: "Shirt (18–44)", sizes: SIZES18_44 },
  { key: "coat", prefix: "COAT", label: "Coat (18–44)", sizes: SIZES18_44 },
  { key: "skirt", prefix: "SKIRT", label: "Skirt (18–44)", sizes: SIZES18_44 },
  { key: "track", prefix: "TRACK", label: "Track Pant (18–44)", sizes: SIZES18_44 },
  { key: "frock", prefix: "FROCK", label: "Frock (18–44)", sizes: SIZES18_44 },
];
const SIZES = LETTER_SIZES;
const STATUS_COLORS = {
  Submitted: "bg-amber-100 text-amber-800",
  Approved: "bg-emerald-100 text-emerald-800",
  Rejected: "bg-rose-100 text-rose-800",
};

// "T-24" -> "T-shirt 24", "KURTI-XL" -> "Kurti XL"; letter sizes unchanged.
// Names come from the Garment Master when it has been loaded, otherwise from the built-in groups.
export const sizeLabel = (k) => {
  const i = k.indexOf("-");
  if (i < 0) return k;
  const prefix = k.slice(0, i), rest = k.slice(i + 1);
  const fromMaster = garmentNameForPrefix(prefix);
  if (fromMaster) return `${fromMaster} ${rest}`;
  const g = SIZE_GROUPS.find((x) => x.prefix === prefix);
  if (g) return `${g.label.split(" (")[0]} ${rest}`;
  return `${prefix.charAt(0)}${prefix.slice(1).toLowerCase()} ${rest}`;
};

export default function Cutting({ profile }) {
  const isCuttingMaster = ["cutting_master", "cutting"].includes(profile?.role); // cutting master and cutters log and correct their own counts
  const canApprove = ["admin", "hr", "gm", "pm"].includes(profile?.role);
  const canResend = ["cutting_master", "cutting", "admin", "hr", "gm", "pm"].includes(profile?.role);
  // admin / HR / GM / PM delete any entry; a cutting master only their own entry until it is approved
  const canDelete = (e) => canApprove || (isCuttingMaster && e.status !== "Approved" && e.submitted_by === profile?.name);
  const [orders, setOrders] = useState([]);
  const [entries, setEntries] = useState([]);
  const [modal, setModal] = useState(null);
  const [reviewEntry, setReviewEntry] = useState(null);
  const [completeEntry, setCompleteEntry] = useState(null);
  const [logs, setLogs] = useState([]); // day-by-day stitching rows
  const [openHistory, setOpenHistory] = useState({});
  const [rejectEntry, setRejectEntry] = useState(null);
  const [q, setQ] = useState("");
  const [resendEntry, setResendEntry] = useState(null);
  const [fabrics, setFabrics] = useState([]);
  const [handovers, setHandovers] = useState([]);
  const [teamLeads, setTeamLeads] = useState([]);
  const [tagEntry, setTagEntry] = useState(null);
  const [scan, setScan] = useState(null); // { initial } — scan / verify a bundle
  const [usage, setUsage] = useState([]); // fabric lines per cutting entry
  const [view, setView] = useState("pending"); // pending | approved | rejected | damage | master
  const [damage, setDamage] = useState([]);
  const [damageModal, setDamageModal] = useState(false);
  const [plans, setPlans] = useState([]);
  const [specs, setSpecs] = useState({});
  const [printOrder, setPrintOrder] = useState(null);
  const [itemModal, setItemModal] = useState(false);
  const canAddItems = ["cutting_master", "cutting", "admin", "hr", "gm", "pm"].includes(profile?.role);
  const canLogDamage = ["admin", "hr", "gm", "pm", "tl", "cutting_master", "cutting"].includes(profile?.role);

  const load = async () => {
    const [{ data: ord }, { data: ent }, { data: fab }, { data: lg }, { data: dm }, { data: us }, { data: pl }, { data: sp }, { data: ho }, { data: tls }] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name, items").not("status", "in", '(Completed,Shipped,"Rejected by Customer")'),
      supabase.from("cutting_entries").select("*").order("cut_date", { ascending: false }),
      supabase.from("inventory_fabric").select("id, fabric_type, color, weight_gsm, stock_kg, stock_meters").order("fabric_type"),
      supabase.from("cutting_stitch_log").select("*").order("log_date", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("cutting_damage").select("*").order("damage_date", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("fabric_usage").select("id, cutting_entry_id, fabric_id, kg_used, meters_used, part, restored").not("cutting_entry_id", "is", null),
      supabase.from("order_cutting_plans").select("*").order("sent_at", { ascending: false }),
      supabase.from("order_specs").select("order_id, spec"),
      supabase.from("cutting_handovers").select("*").order("handed_at"),
      supabase.from("employees").select("id, name, role, status").eq("role", "Team Lead"),
    ]);
    setHandovers(ho || []);
    setTeamLeads((tls || []).filter((t) => (t.status || "Active") === "Active").sort((a, b) => a.name.localeCompare(b.name)));
    setPlans(pl || []);
    setSpecs(Object.fromEntries((sp || []).map((r) => [r.order_id, r.spec])));
    setUsage(us || []);
    setDamage(dm || []);
    setLogs(lg || []);
    setFabrics(fab || []);
    setOrders(ord || []);
    setEntries(ent || []);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("cutting-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "cutting_entries" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_fabric" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "cutting_stitch_log" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "cutting_damage" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "fabric_usage" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_cutting_plans" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "cutting_handovers" }, load)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  // opened from a scanned bundle QR (phone camera -> app link): go straight to verifying that bundle
  useEffect(() => {
    if (!entries.length || scan) return;
    try {
      const raw = sessionStorage.getItem("tp_bundle"); if (!raw) return;
      sessionStorage.removeItem("tp_bundle"); window.history.replaceState({}, "", window.location.pathname);
      const p = parseBundleText(raw); if (p) setScan({ initial: p });
    } catch { /* ignore */ }
  }, [entries.length]); // eslint-disable-line

  const orderLabel = (id) => {
    const o = orders.find((x) => x.id === id);
    return o ? `${o.order_number} — ${o.customer_name}` : "—";
  };

  const fabricLabel = (id) => {
    const f = fabrics.find((x) => x.id === id);
    return f ? `${f.fabric_type}${f.color ? ` (${f.color})` : ""}` : "fabric";
  };
  // every fabric a cut used (a single garment can need 2–3 fabrics: body, sleeves, collar …)
  const fabricLines = (entry) => {
    const rows = usage.filter((u) => u.cutting_entry_id === entry.id && !u.restored);
    if (rows.length) return rows.map((u) => ({ label: fabricLabel(u.fabric_id), part: u.part, kg: Number(u.kg_used) || 0, m: Number(u.meters_used) || 0 }));
    if (Number(entry.fabric_kg_used) > 0 || Number(entry.fabric_meters_used) > 0) return [{ label: fabricLabel(entry.fabric_id), part: null, kg: Number(entry.fabric_kg_used) || 0, m: Number(entry.fabric_meters_used) || 0 }];
    return [];
  };
  const canMerge = ["admin", "hr", "gm", "pm", "cutting_master", "cutting"].includes(profile?.role);
  const mergeGroup = async (list) => {
    const [keep, ...rest] = list;
    if (!window.confirm(`Merge ${list.length} entries of ${keep.item_description} (${orderLabel(keep.order_id)}) into ONE cut?\n\nUse this when it is the same pieces cut from different fabrics. The piece counts are NOT added together (the larger number per size is kept); all fabrics stay recorded on the merged entry.`)) return;
    const { data, error } = await supabase.rpc("merge_cutting_entries", { p_keep: keep.id, p_merge: rest.map((r) => r.id) });
    if (error || data?.ok === false) return alert(`Couldn't merge:\n${error?.message || data?.error}`);
    load();
  };

  // "No": these entries are different cuts, keep them as individual counts (remembered in the database, and on this device as a fallback)
  const keepSeparate = async (list) => {
    try { const k = JSON.parse(localStorage.getItem("cutKeepSeparate") || "[]"); localStorage.setItem("cutKeepSeparate", JSON.stringify([...new Set([...k, ...list.map((e) => e.id)])])); } catch { /* ignore */ }
    const { error } = await supabase.from("cutting_entries").update({ keep_separate: true }).in("id", list.map((e) => e.id));
    if (error && !/keep_separate/.test(error.message)) alert(`Couldn't save:\n${error.message}`);
    load();
  };

  const orderOf = (id) => orders.find((x) => x.id === id);
  const approve = async (entry) => {
    const { error } = await supabase
      .from("cutting_entries")
      .update({ status: "Approved", reviewed_by: profile?.name || null, reviewed_at: new Date().toISOString() })
      .eq("id", entry.id);
    if (error) alert(`Couldn't update:\n${error.message}`);
    load();
  };

  const removeLog = async (row) => {
    if (!window.confirm(`Remove the stitching logged on ${row.log_date}? The totals are recalculated.`)) return;
    const { data, error } = await supabase.rpc("delete_stitch_log", { p_id: row.id });
    if (error || data?.ok === false) alert(`Couldn't remove:\n${error?.message || data?.error}`);
    load();
  };

  const removeEntry = async (entry) => {
    const msg = entry.status === "Rejected"
      ? "Delete this rejected cutting entry?"
      : "Delete this cutting entry? The fabric deducted for it goes back into inventory.";
    if (!window.confirm(msg)) return;
    const { data, error } = await supabase.rpc("delete_cutting_entry", { p_id: entry.id });
    if (error || data?.ok === false) alert(`Couldn't delete:\n${error?.message || data?.error}`);
    load();
  };

  const pendingEntries = entries.filter((e) => e.status === "Submitted");
  const approvedEntries = entries.filter((e) => e.status === "Approved");
  const rejectedEntries = entries.filter((e) => e.status === "Rejected");
  const entryText = (e) => [orderLabel(e.order_id), e.item_description, e.cut_date, e.submitted_by, e.reviewed_by, e.notes, e.reject_reason, e.status, e.fabric_id ? fabricLabel(e.fabric_id) : "", Object.keys(e.sizes || {})];
  const inView = view === "pending" ? pendingEntries : view === "approved" ? approvedEntries : rejectedEntries;
  const shownEntries = inView.filter((e) => matchQ(q, entryText(e)));
  const searchBar = <SearchBox value={q} onChange={setQ} placeholder="Search order, customer, item, date, cutting master, fabric…" className="max-w-xl" />;
  // entries for the same order + item + date + status are most likely ONE cut made from different fabrics
  const dupGroups = (() => {
    if (!canMerge || (view !== "pending" && view !== "approved")) return [];
    const g = {};
    let kept = []; try { kept = JSON.parse(localStorage.getItem("cutKeepSeparate") || "[]"); } catch { /* ignore */ }
    shownEntries.filter((e) => !e.keep_separate && !kept.includes(e.id)).forEach((e) => { const k = [e.order_id, e.item_description, e.cut_date, e.status].join("|"); (g[k] = g[k] || []).push(e); });
    return Object.values(g).filter((l) => l.length > 1);
  })();
  const EMPTY = { pending: "Nothing waiting for review.", approved: "No approved cutting entries yet.", rejected: "No rejected cutting entries." };

  const tabBar = (
    <div className="subtab-bar">
      {[["pending", `Pending review (${pendingEntries.length})`], ["approved", `Approved (${approvedEntries.length})`], ["rejected", `Rejected (${rejectedEntries.length})`], ["plan", `Cutting plan (${plans.length})`], ["damage", `Damaged pieces (${damage.length})`], ["master", "Garment Design & Size Master"]].map(([id, label]) => (
        <button key={id} onClick={() => setView(id)} className={`subtab ${view === id ? "subtab-active" : ""}`}>{label}</button>
      ))}
    </div>
  );
  const removeDamage = async (row) => {
    if (!window.confirm(`Remove this damaged-pieces entry (${row.total} pcs, ${row.stage.toLowerCase()})?`)) return;
    const { data, error } = await supabase.rpc("delete_damage", { p_id: row.id });
    if (error || data?.ok === false) alert(`Couldn't remove:\n${error?.message || data?.error}`);
    load();
  };
  if (view === "plan") return (
    <div className="space-y-4">
      {tabBar}
      {searchBar}
      <p className="text-xs text-stone-500">Size-wise pieces sent from Measurements or the order spec. You can change any quantity, add sizes and add extra items; the cut so far is counted from your cutting entries. Print the cutting sheet to give the team the garment image.</p>
      <CuttingPlanView plans={plans.filter((p) => orders.some((o) => o.id === p.order_id))} entries={entries} specs={specs} orderLabel={orderLabel} q={q} canEdit={canAddItems} profile={profile} onChanged={load} />
    </div>
  );
  if (view === "damage") return (
    <div className="space-y-4">
      {tabBar}
      {searchBar}
      <DamageView rows={damage.filter((r) => matchQ(q, orderLabel(r.order_id), r.item_description, r.stage, r.logged_by, r.reason, r.damage_date))} orderLabel={orderLabel} canLog={canLogDamage} canRemove={(r) => canApprove || r.logged_by === profile?.name} onAdd={() => setDamageModal(true)} onRemove={removeDamage} />
      {damageModal && <DamageModal orders={orders} entries={entries} onClose={() => setDamageModal(false)} onSaved={load} />}
    </div>
  );
  if (view === "master") return <div className="space-y-4">{tabBar}<GarmentMaster profile={profile} /></div>;

  return (
    <div className="space-y-4">
      {tabBar}
      {searchBar}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">{view === "pending" ? "Cutting — pending review" : view === "approved" ? "Approved cutting" : "Rejected cutting (sent back to the cutting master)"}</h2>
        <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:flex-wrap [&_button]:w-full sm:[&_button]:w-auto [&_button]:justify-center">
          <select className="col-span-2 sm:col-span-1 w-full min-w-0 max-w-full sm:w-auto border border-stone-300 rounded-lg px-2 py-2 text-sm bg-white" value="" onChange={(e) => e.target.value && setPrintOrder(e.target.value)} aria-label="Print cutting sheet">
            <option value="">Print cutting sheet…</option>
            {orders.filter((o) => entries.some((e) => e.order_id === o.id)).map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
          </select>
          {canAddItems && <Btn variant="ghost" onClick={() => setItemModal(true)}><Plus size={15} /> Add item / size range to an order</Btn>}
          {<span data-testid="scan-bundle"><Btn variant="ghost" onClick={() => setScan({})}><ScanLine size={15} /> Scan bundle QR</Btn></span>}
          {(isCuttingMaster || profile?.role === "pm") && (
            <span className="col-span-2 sm:col-span-1"><Btn onClick={() => setModal({})}>
              <Scissors size={15} /> Log cutting count
            </Btn></span>
          )}
        </div>
      </div>

      {dupGroups.map((list) => (
        <div key={list[0].id} className="flex items-center justify-between gap-2 flex-wrap rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-merge-banner>
          <span><b>{list.length} entries</b> for {orderLabel(list[0].order_id)} · {list[0].item_description} · {list[0].cut_date}. If this is one cut made from different fabrics, merge them so the pieces are counted once; if they are different cuts, choose No and each stays as its own count.</span>
          <span className="grid grid-cols-2 gap-2 items-center w-full sm:w-auto sm:flex [&_button]:w-full sm:[&_button]:w-auto [&_button]:justify-center"><span className="col-span-2 sm:col-span-1 text-stone-500">Merge into one entry?</span>
            <Btn variant="ghost" onClick={() => mergeGroup(list)}>Yes, merge</Btn>
            <Btn variant="ghost" onClick={() => keepSeparate(list)} data-testid="keep-separate">No, keep separate</Btn></span>
        </div>
      ))}
      <div className="grid gap-3">
        {shownEntries.map((entry) => {
          const sizes = entry.sizes || {};
          const completed = entry.completed_sizes || {};
          const entryLogs = logs.filter((l) => l.cutting_entry_id === entry.id);
          const totalCut = Object.values(sizes).reduce((t, v) => t + (Number(v) || 0), 0);
          const totalDone = Object.values(completed).reduce((t, v) => t + (Number(v) || 0), 0);
          return (
            <Card key={entry.id} className="p-4">
              <div className="flex items-start justify-between gap-2 mb-2 flex-wrap">
                <div>
                  <div className="font-semibold text-sm">{orderLabel(entry.order_id)}</div>
                  <div className="text-xs text-stone-500">{entry.item_description} · Cut on {entry.cut_date}{entry.submitted_by ? ` · by ${entry.submitted_by}` : ""}</div>
                  {fabricLines(entry).length > 0 && (
                    <div className="text-xs text-stone-400">
                      Fabric used: {fabricLines(entry).map((l, i) => (
                        <span key={i}>{i > 0 ? " + " : ""}{l.part ? `${l.part}: ` : ""}{l.label} — {l.kg} kg{l.m > 0 ? ` / ${l.m} m` : ""}</span>
                      ))}
                    </div>
                  )}
                </div>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[entry.status]}`}>{entry.status}</span>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5 mb-2">
                {Object.entries(sizes).map(([size, qty]) => {
                  const done = Number(completed[size]) || 0;
                  const match = entry.status === "Approved" && done > 0 ? done === Number(qty) : null;
                  return (
                    <div
                      key={size}
                      className={`rounded-lg border px-1.5 py-1.5 text-center text-xs ${
                        match === null ? "border-stone-200" : match ? "border-emerald-300 bg-emerald-50" : "border-rose-300 bg-rose-50"
                      }`}
                    >
                      <div className="font-semibold text-stone-600">{sizeLabel(size)}</div>
                      <div className="font-mono">
                        {done}/{qty}
                      </div>
                      {match !== null && (
                        <div className="flex justify-center mt-0.5">
                          {match ? <CheckCircle2 size={10} className="text-emerald-600" /> : <AlertTriangle size={10} className="text-rose-600" />}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {(() => {
                const dm = damage.filter((d) => d.order_id === entry.order_id && d.item_description === entry.item_description);
                const dc = dm.filter((d) => d.stage === "Cutting").reduce((t, d) => t + d.total, 0), ds = dm.filter((d) => d.stage === "Stitching").reduce((t, d) => t + d.total, 0);
                return dc + ds > 0 ? <div className="mb-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-1.5">Damaged for this item (whole order): {dc} during cutting · {ds} during stitching</div> : null;
              })()}
              {entry.status === "Approved" && (
                <div className="mb-2">
                  <button
                    onClick={() => setOpenHistory({ ...openHistory, [entry.id]: !openHistory[entry.id] })}
                    className="text-xs text-indigo-700 hover:underline inline-flex items-center gap-1"
                  >
                    <History size={12} /> Stitching history ({entryLogs.length}) · {totalDone}/{totalCut} stitched
                  </button>
                  {openHistory[entry.id] && (
                    <div className="mt-2 border border-stone-200 rounded-lg overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr>
                            <th className="text-left px-3 py-1.5">Date</th>
                            <th className="text-left px-3 py-1.5">Stitched that day</th>
                            <th className="text-right px-3 py-1.5">Pieces</th>
                            <th className="text-left px-3 py-1.5">Logged by</th>
                            {canApprove && <th className="px-3 py-1.5"></th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {entryLogs.map((row) => (
                            <tr key={row.id}>
                              <td className="px-3 py-1.5 whitespace-nowrap">{row.log_date}</td>
                              <td className="px-3 py-1.5">
                                {Object.entries(row.sizes || {}).map(([k, v]) => `${sizeLabel(k)}: ${v}`).join(", ")}
                                {row.note ? <div className="text-[11px] text-stone-400">{row.note}</div> : null}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono">{Object.values(row.sizes || {}).reduce((t, v) => t + (Number(v) || 0), 0)}</td>
                              <td className="px-3 py-1.5 text-stone-500">{row.logged_by || "—"}</td>
                              {canApprove && (
                                <td className="px-3 py-1.5 text-right">
                                  <button onClick={() => removeLog(row)} className="text-stone-400 hover:text-rose-700" title="Remove this day's entry"><Trash2 size={12} /></button>
                                </td>
                              )}
                            </tr>
                          ))}
                          {entryLogs.length === 0 && <tr><td colSpan={5} className="px-3 py-3 text-center text-stone-400">Nothing logged yet — use “Add stitching done”.</td></tr>}
                          {entryLogs.length > 0 && (
                            <tr className="font-semibold bg-stone-50">
                              <td className="px-3 py-1.5" colSpan={2}>Total so far</td>
                              <td className="px-3 py-1.5 text-right font-mono">{totalDone}</td>
                              <td className="px-3 py-1.5 text-stone-500" colSpan={canApprove ? 2 : 1}>of {totalCut} cut · {Math.max(0, totalCut - totalDone)} remaining</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {entry.status === "Rejected" && (
                <div className="mb-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  Rejected{entry.reviewed_by ? ` by ${entry.reviewed_by}` : ""}: {entry.reject_reason || "no reason given"}
                  {entry.resend_count > 0 ? ` · resent ${entry.resend_count}×` : ""}
                </div>
              )}
              {entry.status === "Submitted" && entry.resend_count > 0 && (
                <div className="mb-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Resent by the cutting master (resend #{entry.resend_count}). Earlier rejection: {entry.reject_reason || "—"}
                </div>
              )}

              {entry.status === "Approved" && <div className="mb-3"><HandoverPanel entry={entry} rows={handovers.filter((h) => h.cutting_entry_id === entry.id)} teamLeads={teamLeads} profile={profile} canAdd={canResend} onChanged={load} /></div>}
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [&_button]:w-full sm:[&_button]:w-auto [&_button]:justify-center">
                {entry.status !== "Rejected" && (isCuttingMaster || canApprove) && <span data-testid={`print-tag-${entry.id}`}><Btn variant="ghost" onClick={() => setTagEntry(entry)}><QrCode size={13} /> Print QR tag</Btn></span>}
                {entry.status === "Submitted" && canApprove && <span data-testid={`verify-${entry.id}`}><Btn variant="ghost" onClick={() => setScan({ initial: { code: String(entry.id).slice(0, 8).toUpperCase() } })}><ScanLine size={13} /> Verify bundle</Btn></span>}
                {entry.status === "Submitted" && canApprove && (
                  <>
                    <Btn variant="ghost" onClick={() => setRejectEntry(entry)}>
                      <X size={13} /> Reject & send back
                    </Btn>
                    <Btn onClick={() => approve(entry)}>
                      <Check size={13} /> Approve
                    </Btn>
                  </>
                )}
                {entry.status === "Approved" && canApprove && (
                  <>
                    <Btn variant="ghost" onClick={() => setCompleteEntry(entry)}>
                      Add stitching done
                    </Btn>
                    <Btn variant="ghost" onClick={() => setRejectEntry(entry)}>
                      <X size={13} /> Reject & send back
                    </Btn>
                  </>
                )}
                {entry.status === "Rejected" && canResend && (
                  <Btn onClick={() => setResendEntry(entry)}>
                    <Send size={13} /> Edit & resend
                  </Btn>
                )}
                {canDelete(entry) && (
                  <Btn variant="ghost" onClick={() => removeEntry(entry)}>
                    <Trash2 size={13} /> Delete
                  </Btn>
                )}
              </div>
            </Card>
          );
        })}
        {shownEntries.length === 0 && <Card className="p-8 text-center text-stone-400 text-sm">{EMPTY[view]}</Card>}
      </div>

      {printOrder && <OrderPrintModal orderId={printOrder} mode="cutting" onClose={() => setPrintOrder(null)} />}
      {itemModal && <AddItemModal orders={orders} onClose={() => setItemModal(false)} onSaved={load} />}
      {modal && <CuttingModal orders={orders} fabrics={fabrics} usage={usage} profile={profile} onClose={() => setModal(null)} onSaved={load} />}
      {tagEntry && <BundleTag entry={tagEntry} orderNo={orderOf(tagEntry.order_id)?.order_number} customer={orderOf(tagEntry.order_id)?.customer_name} sizeLabel={sizeLabel} onClose={() => setTagEntry(null)} />}
      {scan && <BundleScan entries={entries} orderOf={orderOf} sizeLabel={sizeLabel} profile={profile} canApprove={canApprove} handovers={handovers} teamLeads={teamLeads} initial={scan.initial}
        onApprove={async (e) => { await approve(e); }} onReject={(e) => { setScan(null); setRejectEntry(e); }} onChanged={load} onClose={() => setScan(null)} />}
      {resendEntry && <CuttingModal orders={orders} fabrics={fabrics} usage={usage} profile={profile} entry={resendEntry} onClose={() => setResendEntry(null)} onSaved={() => { load(); setView("pending"); }} />}
      {rejectEntry && <RejectModal entry={rejectEntry} orderLabel={orderLabel(rejectEntry.order_id)} onClose={() => setRejectEntry(null)} onSaved={load} />}
      {completeEntry && <CompleteSizesModal entry={completeEntry} onClose={() => setCompleteEntry(null)} onSaved={load} />}
    </div>
  );
}

// order picker with a search box (order number, customer, item)
function OrderSelect({ orders, value, onChange, disabled, label = "— select order —" }) {
  const [q, setQ] = useState("");
  const list = orders.filter((o) => o.id === value || matchQ(q, o.order_number, o.customer_name, (o.items || []).map((i) => i.description)));
  return (
    <>
      {!disabled && <SearchBox value={q} onChange={setQ} placeholder="Search order no., customer or item…" className="mb-1" />}
      <select required disabled={disabled} className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Order">
        <option value="">{label}{q ? ` (${list.length} found)` : ""}</option>
        {list.map((o) => <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name}</option>)}
      </select>
    </>
  );
}

function CuttingModal({ orders, fabrics, usage = [], profile, entry, onClose, onSaved }) {
  const resend = !!entry; // editing a rejected entry to send it back for approval
  const [orderId, setOrderId] = useState(entry?.order_id || "");
  const [itemDesc, setItemDesc] = useState(entry?.item_description || "");
  const [cutDate, setCutDate] = useState(entry?.cut_date || todayStr());
  const [sizes, setSizes] = useState(entry?.sizes || {});
  const [groupKey, setGroupKey] = useState("");
  const [garments, setGarments] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const startLines = () => {
    const u = entry ? usage.filter((x) => x.cutting_entry_id === entry.id) : [];
    // a rejected entry's fabric was restored (restored = true): its lines are still the best starting point
    if (u.length) return u.map((x) => ({ fabricId: x.fabric_id || "", kg: x.kg_used ? String(x.kg_used) : "", meters: x.meters_used ? String(x.meters_used) : "", part: x.part || "" }));
    return [{ fabricId: entry?.fabric_id || "", kg: entry?.fabric_kg_used ? String(entry.fabric_kg_used) : "", meters: entry?.fabric_meters_used ? String(entry.fabric_meters_used) : "", part: "" }];
  };
  const [lines, setLines] = useState(startLines);
  const setLine = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const [saving, setSaving] = useState(false);
  const order = orders.find((o) => o.id === orderId);
  const items = order?.items || [];

  useEffect(() => {
    supabase.from("garment_types").select("*").eq("active", true).order("sort_no").order("name").then(({ data }) => {
      setGarments(data || []);
      registerGarmentNames(data);
    });
  }, []);

  // Size charts: the garments defined in the selected order (explicit link, or matched by item name).
  // With no order, or an order that has no recognisable garment, the full list is shown.
  const toGroup = (g) => ({ key: `g:${g.id}`, prefix: g.size_prefix, label: `${g.name} (${g.start_size || "?"}–${g.end_size || "?"})`, sizes: g.sizes || [] });
  const allGroups = [
    ...SIZE_GROUPS.filter((g) => !garments.some((m) => m.size_prefix === g.prefix)).map((g) => ({ ...g })),
    ...garments.map(toGroup),
  ];
  const orderGarments = [];
  items.forEach((it) => {
    const g = garmentOfItem(it, garments);
    if (g && !orderGarments.some((x) => x.id === g.id)) orderGarments.push(g);
  });
  const restricted = !!orderId && orderGarments.length > 0 && !showAll;
  let groups = restricted ? orderGarments.map(toGroup) : allGroups;
  // sizes already typed (or in the entry being corrected) must stay visible
  const typedPrefixes = [...new Set(Object.keys(sizes).filter((k) => Number(sizes[k]) > 0).map((k) => (k.includes("-") ? k.slice(0, k.indexOf("-")) : "")))];
  typedPrefixes.forEach((pf) => {
    const g = allGroups.find((x) => x.prefix === pf);
    if (g && !groups.some((x) => x.key === g.key)) groups = [...groups, g];
  });
  const itemGarment = garmentOfItem(items.find((it) => it.description === itemDesc), garments);
  // follow the chosen item: its garment's size chart opens automatically
  useEffect(() => {
    if (itemSizes(items.find((it) => it.description === itemDesc)).length) setGroupKey("r:item");
    else if (itemGarment) setGroupKey(`g:${itemGarment.id}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemDesc, garments.length]);
  const selItem = items.find((it) => it.description === itemDesc);
  const rangeSizes = itemSizes(selItem);
  if (rangeSizes.length) {
    const rg = { key: "r:item", prefix: itemGarment?.size_prefix || "", label: `${selItem.description} — order size range (${itemSizeText(selItem)})`, sizes: rangeSizes };
    groups = [rg, ...groups.filter((g) => g.key !== rg.key)];
  }
  const group = groups.find((g) => g.key === groupKey) || groups[0] || allGroups[0] || { key: "", prefix: "", label: "", sizes: [] };

  const save = async (e) => {
    e.preventDefault();
    if (!orderId || !itemDesc) return;
    setSaving(true);
    const cleanSizes = Object.fromEntries(Object.entries(sizes).filter(([, v]) => v !== "" && Number(v) > 0).map(([k, v]) => [k, Number(v)]));
    if (Object.keys(cleanSizes).length === 0) {
      setSaving(false);
      return alert("Enter the cut quantity for at least one size.");
    }
    for (const l of lines) {
      if (!l.fabricId) { setSaving(false); return alert("Select the fabric for every fabric line."); }
      if (!(Number(l.kg) > 0) && !(Number(l.meters) > 0)) { setSaving(false); return alert("Enter how much of each fabric was used (kg or meters)."); }
    }
    const fabricsPayload = lines.map((l) => ({ fabric_id: l.fabricId, kg: Number(l.kg) || 0, meters: Number(l.meters) || 0, part: l.part.trim() || null }));
    if (resend) {
      const { data, error: rerr } = await supabase.rpc("resubmit_cutting_multi", { p_id: entry.id, p_cut_date: cutDate, p_sizes: cleanSizes, p_fabrics: fabricsPayload });
      setSaving(false);
      if (rerr || data?.ok === false) return alert(`Couldn't resend:\n${rerr?.message || data?.error}`);
      onSaved();
      onClose();
      return;
    }
    // Saves ONE cutting entry AND deducts every fabric used from inventory in one step.
    const { error } = await supabase.rpc("submit_cutting_multi", {
      p_order_id: orderId, p_item: itemDesc, p_cut_date: cutDate, p_sizes: cleanSizes, p_fabrics: fabricsPayload, p_submitted_by: profile?.name || null,
    });
    setSaving(false);
    if (error) {
      alert(`Couldn't save:\n${error.message}`);
      return;
    }
    onSaved();
    onClose();
  };

  return (
    <Modal title={resend ? "Correct and resend cutting" : "Log cutting count"} onClose={onClose}>
      {resend && entry.reject_reason && (
        <div className="mb-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">Rejected: {entry.reject_reason}</div>
      )}
      <form onSubmit={save}>
        <Field label="Order">
          <OrderSelect orders={orders} disabled={resend} value={orderId} onChange={(v) => { setOrderId(v); setItemDesc(""); }} />
        </Field>
        <Field label="Item">
          {!resend && orderId && <div className="text-[11px] text-stone-400 mb-1">Item or size range missing from the order? Close this and use “Add item / size range to an order”.</div>}
          <select required className={inputCls} value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} disabled={!orderId || resend}>
            <option value="">— select item —</option>
            {items.map((it) => (
              <option key={it.description} value={it.description}>{it.description}</option>
            ))}
          </select>
        </Field>
        <Field label="Cutting date">
          <input type="date" className={inputCls} value={cutDate} onChange={(e) => setCutDate(e.target.value)} />
        </Field>
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 mb-3" data-fabric-lines>
          <span className="block text-xs font-semibold text-stone-700">Fabric used (deducted from inventory)</span>
          <p className="text-[11px] text-stone-500 mb-2">One garment made from more than one fabric (body, sleeves, collar…)? Add each fabric as a line here — <b>do not log a second cutting entry</b>, or the pieces get counted twice.</p>
          {lines.map((l, i) => {
            const fab = fabrics.find((f) => f.id === l.fabricId);
            const usedElsewhere = lines.filter((x, k) => k !== i && x.fabricId === l.fabricId).reduce((t, x) => t + (Number(x.kg) || 0), 0);
            return (
              <div key={i} className="rounded-md bg-white/70 border border-amber-100 p-2 mb-2" data-fabric-line>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-medium text-stone-600">Fabric {i + 1}</span>
                  {lines.length > 1 && <button type="button" className="text-[11px] text-rose-600 hover:underline" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>Remove</button>}
                </div>
                <SearchBox value={l.q || ""} onChange={(v) => setLine(i, { q: v })} placeholder="Search fabric — type, colour, GSM…" className="mb-1" />
                <select required aria-label={`Fabric ${i + 1}`} className={inputCls} value={l.fabricId} onChange={(e) => setLine(i, { fabricId: e.target.value })}>
                  <option value="">— select fabric from inventory —{l.q ? ` (${fabrics.filter((f) => (Number(f.stock_kg) > 0 || Number(f.stock_meters) > 0) && matchQ(l.q, f.fabric_type, f.color, f.weight_gsm && `${f.weight_gsm} gsm`)).length} found)` : ""}</option>
                  {fabrics.filter((f) => f.id === l.fabricId || ((Number(f.stock_kg) > 0 || Number(f.stock_meters) > 0) && matchQ(l.q, f.fabric_type, f.color, f.weight_gsm && `${f.weight_gsm} gsm`))).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.fabric_type}{f.color ? ` · ${f.color}` : ""}{f.weight_gsm ? ` · ${f.weight_gsm} GSM` : ""} — {f.stock_kg ?? 0} kg / {f.stock_meters ?? 0} m available
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 gap-2 mt-2">
                  <input aria-label={`Part ${i + 1}`} className={inputCls} placeholder="Used for (Body, Sleeves…)" value={l.part} onChange={(e) => setLine(i, { part: e.target.value })} />
                  <input aria-label={`Kg ${i + 1}`} type="number" min="0" step="any" className={inputCls} placeholder="kg" value={l.kg} onChange={(e) => setLine(i, { kg: e.target.value })} />
                  <input aria-label={`Meters ${i + 1}`} type="number" min="0" step="any" className={inputCls} placeholder="meters" value={l.meters} onChange={(e) => setLine(i, { meters: e.target.value })} />
                </div>
                {fab && (
                  <p className="text-[11px] text-stone-500 mt-1">
                    After this: {Math.max(0, (Number(fab.stock_kg) || 0) - (Number(l.kg) || 0) - usedElsewhere).toFixed(2)} kg /{" "}
                    {Math.max(0, (Number(fab.stock_meters) || 0) - (Number(l.meters) || 0)).toFixed(2)} m left
                  </p>
                )}
              </div>
            );
          })}
          <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => setLines((ls) => [...ls, { fabricId: "", kg: "", meters: "", part: "" }])}>+ Add another fabric for the same cut</button>
          {lines.length > 1 && <p className="text-[11px] text-stone-500 mt-1">Total fabric: {lines.reduce((t, l) => t + (Number(l.kg) || 0), 0).toFixed(2)} kg</p>}
          {fabrics.length === 0 && <p className="text-[11px] text-rose-600">No fabric in inventory yet — add it under Inventory → Fabric first.</p>}
        </div>

        <Field label="Garment / size chart">
          <select className={inputCls} value={group.key} onChange={(e) => setGroupKey(e.target.value)}>
            {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
          {orderId && orderGarments.length > 0 && (
            <label className="flex items-center gap-1.5 text-[11px] text-stone-500 mt-1">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Show all garments {restricted ? `(now showing only the ${orderGarments.length} in this order)` : ""}
            </label>
          )}
          {orderId && orderGarments.length === 0 && items.length > 0 && (
            <p className="text-[11px] text-stone-400 mt-1">This order's items are not linked to a garment yet, so every garment is listed. Edit the order and choose the garment on each item to narrow this list.</p>
          )}
        </Field>
        <span className="block text-xs font-medium text-stone-600 mb-1">Cut quantity per size</span>
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 mb-1">
          {group.sizes.map((sz) => {
            const key = sizeKey(group.prefix, sz);
            return (
              <div key={key}>
                <span className="block text-[11px] text-stone-500 mb-0.5">{sz}</span>
                <input
                  type="number"
                  min="0"
                  className="w-full border border-stone-300 rounded px-2 py-1 text-sm"
                  value={sizes[key] ?? ""}
                  onChange={(e) => setSizes({ ...sizes, [key]: e.target.value })}
                />
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-stone-400 mb-3">
          Total entered: {Object.values(sizes).reduce((t, v) => t + (Number(v) || 0), 0)} pcs. Switching the size range keeps what you've already typed.
        </p>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : resend ? "Resend for approval" : "Submit for approval"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function RejectModal({ entry, orderLabel, onClose, onSaved }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSaving(true);
    const { data, error } = await supabase.rpc("reject_cutting", { p_id: entry.id, p_reason: reason });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't reject:\n${error?.message || data?.error}`);
    onSaved();
    onClose();
  };
  return (
    <Modal title="Reject and send back to the cutting master" onClose={onClose}>
      <form onSubmit={submit}>
        <p className="text-sm text-stone-600 mb-3">{orderLabel} — {entry.item_description}. The fabric used goes back into inventory; the cutting master can correct the entry and resend it.</p>
        <Field label="What needs to be fixed?">
          <textarea required autoFocus rows={3} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Size 24 count looks wrong, fabric used too high" />
        </Field>
        <div className="flex justify-end gap-2 mt-3">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving || !reason.trim()}>{saving ? "Sending…" : "Reject and send back"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function CompleteSizesModal({ entry, onClose, onSaved }) {
  const sizes = entry.sizes || {};
  const done = entry.completed_sizes || {};
  const [day, setDay] = useState(todayStr());
  const [today, setToday] = useState({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const sum = (o) => Object.values(o).reduce((t, v) => t + (Number(v) || 0), 0);

  const save = async (e) => {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(today).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)]));
    if (!Object.keys(clean).length) return alert("Enter the pieces stitched for at least one size.");
    setSaving(true);
    const { data, error } = await supabase.rpc("log_stitching", { p_entry: entry.id, p_date: day, p_sizes: clean, p_note: note || null });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't save:\n${error?.message || data?.error}`);
    onSaved();
    onClose();
  };

  return (
    <Modal title="Add stitching done" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-3">
        Enter only the pieces stitched on the chosen day. They are added to the earlier days, so you can come back tomorrow and add more — the history keeps each day.
      </p>
      <form onSubmit={save}>
        <Field label="Date">
          <input type="date" required max={todayStr()} className={inputCls} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-2">
          {Object.entries(sizes).map(([s, cutQty]) => {
            const so = Number(done[s]) || 0;
            const left = Math.max(0, Number(cutQty) - so);
            return (
              <div key={s}>
                <span className="block text-[11px] text-stone-500 mb-0.5">{sizeLabel(s)}</span>
                <input
                  type="number"
                  min="0"
                  max={left}
                  disabled={left === 0}
                  placeholder="0"
                  className="w-full border border-stone-300 rounded px-2 py-1 text-sm disabled:bg-stone-100"
                  value={today[s] ?? ""}
                  onChange={(e) => setToday({ ...today, [s]: e.target.value })}
                />
                <span className="block text-[10px] text-stone-400 mt-0.5">{so}/{cutQty} done · {left} left</span>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-stone-500 mb-3">
          Adding {sum(today)} pcs · total after saving {sum(done) + sum(today)} of {sum(sizes)}.
        </p>
        <Field label="Note (optional)">
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. night shift" />
        </Field>
        <div className="flex justify-end gap-2 mt-4">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save for this day"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

function DamageView({ rows, orderLabel, canLog, canRemove, onAdd, onRemove }) {
  const sum = (stage) => rows.filter((r) => r.stage === stage).reduce((t, r) => t + r.total, 0);
  return (
    <div className="space-y-3" data-testid="damage-view">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">Damaged pieces</h2>
        {canLog && <Btn onClick={onAdd}><AlertTriangle size={15} /> Add damaged pieces</Btn>}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Card className="p-3"><div className="text-[11px] text-stone-500">Damaged during cutting</div><div className="text-xl font-semibold">{sum("Cutting")}</div></Card>
        <Card className="p-3"><div className="text-[11px] text-stone-500">Damaged during stitching</div><div className="text-xl font-semibold">{sum("Stitching")}</div></Card>
        <Card className="p-3"><div className="text-[11px] text-stone-500">Total damaged</div><div className="text-xl font-semibold">{sum("Cutting") + sum("Stitching")}</div></Card>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr>
            <th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Order</th><th className="text-left px-3 py-2">Item</th>
            <th className="text-left px-3 py-2">Damaged</th><th className="text-left px-3 py-2">Sizes</th><th className="text-right px-3 py-2">Pieces</th><th className="text-left px-3 py-2">Logged by</th><th className="px-3 py-2"></th>
          </tr></thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2 whitespace-nowrap">{r.damage_date}</td>
                <td className="px-3 py-2">{orderLabel(r.order_id)}</td>
                <td className="px-3 py-2">{r.item_description}</td>
                <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full font-medium ${r.stage === "Cutting" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"}`}>During {r.stage.toLowerCase()}</span></td>
                <td className="px-3 py-2">{Object.entries(r.sizes || {}).map(([k, v]) => `${sizeLabel(k)}: ${v}`).join(", ")}{r.note ? <div className="text-[11px] text-stone-400">{r.note}</div> : null}</td>
                <td className="px-3 py-2 text-right font-mono">{r.total}</td>
                <td className="px-3 py-2 text-stone-500">{r.logged_by || "—"}</td>
                <td className="px-3 py-2 text-right">{canRemove(r) && <button onClick={() => onRemove(r)} className="text-stone-400 hover:text-rose-700" title="Remove"><Trash2 size={12} /></button>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-stone-400">No damaged pieces recorded yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// One entry: order + item, which stage the damage happened in, and the damaged pieces per size.
function DamageModal({ orders, entries, onClose, onSaved }) {
  const [orderId, setOrderId] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [stage, setStage] = useState("Cutting");
  const [day, setDay] = useState(todayStr());
  const [counts, setCounts] = useState({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const order = orders.find((o) => o.id === orderId);
  const items = order?.items || [];
  const selItem = items.find((it) => it.description === itemDesc);
  // sizes: those already cut for this item, else the item's own size range
  const cutKeys = [];
  entries.filter((e) => e.order_id === orderId && e.item_description === itemDesc && e.status !== "Rejected").forEach((e) => Object.keys(e.sizes || {}).forEach((k) => { if (!cutKeys.includes(k)) cutKeys.push(k); }));
  const sizeKeys = cutKeys.length ? cutKeys : itemSizes(selItem);

  const save = async (e) => {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(counts).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)]));
    if (!orderId || !itemDesc) return alert("Choose the order and the item.");
    if (!Object.keys(clean).length) return alert("Enter the damaged pieces for at least one size.");
    setSaving(true);
    const { data, error } = await supabase.rpc("log_damage", { p_order: orderId, p_item: itemDesc, p_date: day, p_stage: stage, p_sizes: clean, p_note: note || null });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't save:\n${error?.message || data?.error}`);
    onSaved();
    onClose();
  };

  return (
    <Modal title="Add damaged pieces" onClose={onClose}>
      <form onSubmit={save}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Order">
            <OrderSelect orders={orders} value={orderId} onChange={(v) => { setOrderId(v); setItemDesc(""); setCounts({}); }} label="— select —" />
          </Field>
          <Field label="Item">
            <select required className={inputCls} value={itemDesc} onChange={(e) => { setItemDesc(e.target.value); setCounts({}); }} disabled={!orderId}>
              <option value="">— select —</option>
              {items.map((it, i) => <option key={i} value={it.description}>{it.description}</option>)}
            </select>
          </Field>
          <Field label="Damaged">
            <select className={inputCls} value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="Cutting">During cutting</option>
              <option value="Stitching">During stitching</option>
            </select>
          </Field>
          <Field label="Date"><input type="date" required max={todayStr()} className={inputCls} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        </div>
        {sizeKeys.length === 0 ? (
          <p className="text-xs text-stone-400 mb-3">{itemDesc ? "No sizes found for this item yet — log the cutting count first, or define a size range on the order." : "Choose an order and item to enter the damaged pieces by size."}</p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-3">
            {sizeKeys.map((k) => (
              <div key={k}>
                <span className="block text-[11px] text-stone-500 mb-0.5">{sizeLabel(k)}</span>
                <input type="number" min="0" step="1" aria-label={`Damaged ${k}`} className={`${inputCls} text-right`} value={counts[k] ?? ""} onChange={(e) => setCounts({ ...counts, [k]: e.target.value })} />
              </div>
            ))}
          </div>
        )}
        <Field label="Note (optional)"><input className={inputCls} placeholder="e.g. fabric cut, oil stain, needle holes" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 mt-3">
          <Btn type="button" variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Btn>
        </div>
      </form>
    </Modal>
  );
}

// Cutting Master: put an item (and its size range) on an order when the order does not have it yet.
// Orders shows these items tagged "Added by …".
function AddItemModal({ orders, onClose, onSaved }) {
  const [orderId, setOrderId] = useState("");
  const [existing, setExisting] = useState(""); // an item already on the order that has no size range
  const [desc, setDesc] = useState("");
  const [qty, setQty] = useState("");
  const [f, setF] = useState({ size_mode: "num", size_from: "10", size_to: "40", size_custom: "" });
  const [saving, setSaving] = useState(false);
  const order = orders.find((o) => o.id === orderId);
  const noRange = (order?.items || []).filter((it) => !it.size_mode);
  const sizes = itemSizes(f);
  const name = existing || desc;

  const save = async (e) => {
    e.preventDefault();
    if (!orderId) return alert("Choose the order.");
    if (!name.trim()) return alert("Enter the item name.");
    if (!sizes.length) return alert("Check the size range.");
    setSaving(true);
    const { data, error } = await supabase.rpc("cutting_add_item", { p_order: orderId, p_description: name.trim(), p_quantity: existing ? 0 : Number(qty) || 0, p_size_mode: f.size_mode, p_size_from: f.size_from, p_size_to: f.size_to, p_size_custom: f.size_custom });
    setSaving(false);
    if (error || data?.ok === false) return alert(`Couldn't save:\n${error?.message || data?.error} ${error ? "(run migration_54.sql if needed)" : ""}`);
    onSaved();
    onClose();
  };

  return (
    <Modal title="Add item / size range to an order" onClose={onClose}>
      <form onSubmit={save}>
        <p className="text-xs text-stone-500 mb-3">Use this when the order does not list the item, or lists it without a size range. The item appears in Orders marked “Added by Cutting”. Items that are already complete cannot be changed here.</p>
        <Field label="Order">
          <OrderSelect orders={orders} value={orderId} onChange={(v) => { setOrderId(v); setExisting(""); }} label="— select —" />
        </Field>
        {orderId && (
          <div className="text-xs text-stone-500 mb-2">On the order now: {(order?.items || []).map((it) => `${it.description}${it.size_mode ? ` (${itemSizeText(it)})` : " (no size range)"}`).join(", ") || "no items"}</div>
        )}
        {noRange.length > 0 && (
          <Field label="Item">
            <select className={inputCls} value={existing} onChange={(e) => setExisting(e.target.value)}>
              <option value="">New item (not on the order)</option>
              {noRange.map((it, i) => <option key={i} value={it.description}>Add size range to: {it.description}</option>)}
            </select>
          </Field>
        )}
        {!existing && (
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <Field label="New item name"><input className={inputCls} placeholder="e.g. Girls over coat" value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
            <Field label="Quantity (optional)"><input type="number" min="0" className={`${inputCls} text-right`} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-xs mb-1">
          <select className="border border-stone-300 rounded px-1.5 py-1.5 text-xs" aria-label="Size range type" value={f.size_mode}
            onChange={(e) => { const m = e.target.value; setF(m === "num" ? { ...f, size_mode: m, size_from: "10", size_to: "40" } : m === "let" ? { ...f, size_mode: m, size_from: "XS", size_to: "5XL" } : { ...f, size_mode: m }); }}>
            {SIZE_MODES.filter(([v]) => v).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {f.size_mode === "num" && (<>
            <input type="number" min="1" max="60" aria-label="Size from" className="w-16 border border-stone-300 rounded px-1.5 py-1.5 text-xs text-right" value={f.size_from} onChange={(e) => setF({ ...f, size_from: e.target.value })} />
            <span>to</span>
            <input type="number" min="1" max="60" aria-label="Size to" className="w-16 border border-stone-300 rounded px-1.5 py-1.5 text-xs text-right" value={f.size_to} onChange={(e) => setF({ ...f, size_to: e.target.value })} />
          </>)}
          {f.size_mode === "let" && (<>
            <select aria-label="Size from" className="border border-stone-300 rounded px-1.5 py-1.5 text-xs" value={f.size_from} onChange={(e) => setF({ ...f, size_from: e.target.value })}>{LETTER_ORDER.map((x) => <option key={x}>{x}</option>)}</select>
            <span>to</span>
            <select aria-label="Size to" className="border border-stone-300 rounded px-1.5 py-1.5 text-xs" value={f.size_to} onChange={(e) => setF({ ...f, size_to: e.target.value })}>{LETTER_ORDER.map((x) => <option key={x}>{x}</option>)}</select>
          </>)}
          {f.size_mode === "custom" && <input aria-label="Custom sizes" className="flex-1 min-w-[10rem] border border-stone-300 rounded px-1.5 py-1.5 text-xs" placeholder="e.g. 10-16, 20, Free" value={f.size_custom} onChange={(e) => setF({ ...f, size_custom: e.target.value })} />}
        </div>
        <div className="text-xs mb-3" data-testid="add-item-sizes">{sizes.length ? <span className="text-stone-500">{sizes.length} sizes: {itemSizeText(f)}</span> : <span className="text-rose-600">Check the size range</span>}</div>
        <div className="flex justify-end gap-2">
          <Btn type="button" variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" disabled={saving}>{saving ? "Saving…" : "Add to order"}</Btn>
        </div>
      </form>
    </Modal>
  );
}
