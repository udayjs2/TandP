import { useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, inputCls } from "./ui";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).replace(/\//g, "-");
const FILTERS = { all: ["All", () => true], deleted: ["Deleted", (r) => r.action === "delete" || r.action === "delete_approved"], requested: ["Requests", (r) => r.action === "delete_requested" || r.action === "delete_endorsed"], decided: ["Rejected / withdrawn", (r) => r.action === "delete_rejected" || r.action === "delete_cancelled"] };
const COLOR = { delete: "bg-rose-100 text-rose-800", delete_approved: "bg-rose-100 text-rose-800", delete_requested: "bg-amber-100 text-amber-800", delete_endorsed: "bg-sky-100 text-sky-800", delete_rejected: "bg-stone-100 text-stone-700", delete_cancelled: "bg-stone-100 text-stone-700" };
const NAME = { delete: "Deleted by Admin", delete_approved: "Delete approved", delete_requested: "Delete requested", delete_endorsed: "Agreed", delete_rejected: "Rejected", delete_cancelled: "Withdrawn" };

// Operational log: every delete (and the approval steps around it), who did it and whose entry it was
export default function OperationalLog() {
  const [rows, setRows] = useState([]);
  const [f, setF] = useState("all");
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const load = async () => {
    const { data, error } = await supabase.from("operational_log").select("*").order("at", { ascending: false }).limit(600);
    setErr(error ? `${error.message} (run migration_114.sql)` : ""); setRows(data || []);
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("op-log").on("postgres_changes", { event: "INSERT", schema: "public", table: "operational_log" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);
  const t = q.trim().toLowerCase();
  const shown = rows.filter(FILTERS[f][1]).filter((r) => !t || `${r.message} ${r.actor_name || ""} ${r.table_name || ""}`.toLowerCase().includes(t));
  return (
    <Card className="p-4" data-testid="operational-log">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <div className="font-semibold flex items-center gap-1.5 mr-2"><ScrollText size={16} /> Operational log</div>
        {Object.entries(FILTERS).map(([k, [lbl]]) => <button key={k} onClick={() => setF(k)} className={`px-2.5 py-1 rounded-full text-xs border ${f === k ? "bg-indigo-700 text-white border-indigo-700" : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"}`}>{lbl}</button>)}
        <div className="flex-1" />
        <input className={inputCls + " w-56"} placeholder="Search the log…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the log" />
      </div>
      <div className="divide-y divide-stone-100">
        {shown.map((r) => (
          <div key={r.id} className="py-2 flex items-start gap-2 flex-wrap text-sm" data-testid="log-row">
            <span className="text-[11px] text-stone-400 w-36 shrink-0">{when(r.at)}</span>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${COLOR[r.action] || "bg-stone-100"}`}>{NAME[r.action] || r.action}</span>
            <span className="flex-1 min-w-[14rem]">{r.message}</span>
          </div>
        ))}
        {!shown.length && <p className="text-sm text-stone-400 py-3">Nothing logged yet.</p>}
      </div>
    </Card>
  );
}
