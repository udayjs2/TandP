import { useEffect, useState } from "react";
import { Layers, Check, X } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, inputCls } from "./ui";

// Inventory → Fabric: small leftovers (under 10 kg and under 10 m) of the same fabric type + colour can be merged into one entry.
// Anyone with Inventory access can ask; Admin / HR / GM / PM approve or reject. Approving adds the stock together.
const q1 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const stockText = (kg, m) => [kg > 0 ? `${q1(kg)} kg` : null, m > 0 ? `${q1(m)} m` : null].filter(Boolean).join(" + ") || "0";

export default function FabricMerge({ profile, onChanged }) {
  const canDecide = ["admin", "hr", "gm", "pm"].includes(profile?.role);
  const [groups, setGroups] = useState([]);
  const [pending, setPending] = useState([]);
  const [recent, setRecent] = useState([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({});

  const load = async () => {
    const [{ data: g }, { data: r }] = await Promise.all([
      supabase.rpc("fabric_merge_suggestions"),
      supabase.from("fabric_merge_requests").select("*").order("requested_at", { ascending: false }).limit(30),
    ]);
    setGroups(g || []);
    setPending((r || []).filter((x) => x.status === "Pending"));
    setRecent((r || []).filter((x) => x.status !== "Pending").slice(0, 5));
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("fabric-merge").on("postgres_changes", { event: "*", schema: "public", table: "fabric_merge_requests" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const run = async (fn, okMsg) => {
    setBusy(true); setMsg("");
    const { error } = await fn();
    setBusy(false);
    if (error) { setMsg(error.message); return false; }
    setMsg(okMsg); await load(); return true;
  };
  const request = (g) => run(() => supabase.rpc("fabric_merge_request", { p_ids: g.ids }), "Sent for approval (Admin / HR / GM / PM).");
  const decide = async (r, approve) => {
    if (approve && !confirm(`Merge ${r.entries.length} entries of ${r.fabric_type} ${r.color || ""} into one with ${stockText(r.total_kg, r.total_meters)}?`)) return;
    const ok = await run(() => supabase.rpc("fabric_merge_decide", { p_id: r.id, p_approve: approve, p_note: note[r.id] || null }), approve ? "Merged into one entry." : "Request rejected.");
    if (ok && approve) onChanged?.();
  };

  const open = groups.filter((g) => !g.pending);
  if (!open.length && !pending.length && !recent.length && !msg) return null;
  return (
    <Card className="p-4 border-amber-200 bg-amber-50/40" data-testid="fabric-merge">
      <div className="font-semibold text-sm flex items-center gap-1.5 mb-1"><Layers size={15} /> Merge small leftovers</div>
      <p className="text-[11px] text-stone-500 mb-2">Entries of the same fabric and colour with under 10 kg and under 10 m left can become one entry. The quantities are added together once Admin, HR, GM or PM approves.</p>
      {msg && <p className="text-xs text-indigo-700 mb-2" data-testid="merge-msg">{msg}</p>}

      {pending.map((r) => (
        <div key={r.id} className="bg-white border border-amber-200 rounded-lg p-3 mb-2" data-testid="merge-pending">
          <div className="text-sm font-medium">{r.fabric_type} {r.color} <span className="text-stone-400 font-normal">→ one entry of</span> <b>{stockText(r.total_kg, r.total_meters)}</b></div>
          <div className="text-xs text-stone-500">{(r.entries || []).map((e) => `${e.supplier || "—"} ${stockText(e.stock_kg, e.stock_meters)}`).join(" + ")} · asked by {r.requested_by_name || "—"}</div>
          {canDecide ? (
            <div className="flex items-center gap-2 flex-wrap mt-2">
              <input className={inputCls + " w-56"} placeholder="Note (optional)" value={note[r.id] || ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} aria-label="Decision note" />
              <Btn disabled={busy} onClick={() => decide(r, true)} data-testid="merge-approve"><Check size={14} /> Approve &amp; merge</Btn>
              <Btn variant="ghost" disabled={busy} onClick={() => decide(r, false)}><X size={14} /> Reject</Btn>
            </div>
          ) : <div className="text-[11px] text-amber-800 mt-1">Waiting for Admin / HR / GM / PM approval</div>}
        </div>
      ))}

      {open.map((g, i) => (
        <div key={i} className="flex items-center gap-2 flex-wrap py-1.5 border-t border-amber-100 first:border-0" data-testid="merge-suggestion">
          <div className="flex-1 min-w-[14rem]">
            <div className="text-sm"><b>{g.fabric_type} {g.color}</b> — {g.entries.length} small entries, together <b>{stockText(g.total_kg, g.total_meters)}</b></div>
            <div className="text-xs text-stone-500">{g.entries.map((e) => `${e.supplier || "—"} ${stockText(e.stock_kg, e.stock_meters)}`).join(" + ")}{g.gsm_differs ? " · ⚠ GSM differs" : ""}</div>
          </div>
          <Btn variant="ghost" disabled={busy} onClick={() => request(g)} data-testid="merge-request">Ask for approval to merge</Btn>
        </div>
      ))}

      {recent.length > 0 && (
        <div className="text-[11px] text-stone-400 mt-2 pt-2 border-t border-amber-100">
          Recent: {recent.map((r) => `${r.fabric_type} ${r.color || ""} — ${r.status.toLowerCase()}${r.status === "Approved" ? ` (${stockText(r.merged_kg, r.merged_meters)})` : ""} by ${r.decided_by_name || "—"}`).join(" · ")}
        </div>
      )}
    </Card>
  );
}
