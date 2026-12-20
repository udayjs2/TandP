import { useEffect, useState } from "react";
import { Check, X, Trash2, Undo2 } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, Btn, inputCls } from "./ui";

export const ROLE_LABEL = { admin: "Admin", gm: "GM", pm: "PM", hr: "HR", finance: "Finance", sales: "Sales", sales_manager: "Sales Manager", tl: "Team Lead", cutting_master: "Cutting Master", quality_manager: "Quality Manager", user: "User" };
const rl = (r) => ROLE_LABEL[r] || r || "—";
const tbl = (t) => String(t || "").replace(/_/g, " ");
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).replace(/\//g, "-") : "");
const SKIP = new Set(["id", "created_at", "updated_at"]);
const facts = (d) => Object.entries(d || {}).filter(([k, v]) => !SKIP.has(k) && v !== null && v !== "" && typeof v !== "object").slice(0, 8);

function Req({ r, me, onChanged }) {
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const mine = r.requested_by === me.id;
  const iAmApprover = r.status === "Pending" && (me.role === "admin" || r.required_roles.includes(me.role)) && !mine;
  const iApproved = (r.approvals || []).some((a) => a.role === me.role && a.decision === "Approved");
  const run = async (fn, okFn) => { setBusy(true); setErr(""); const { error } = await fn(); setBusy(false); if (error) return setErr(error.message); okFn?.(); onChanged(); };
  const decide = (approve) => {
    if (approve && me.role === "admin" && !confirm(`Delete ${tbl(r.table_name)} "${r.entry_label}" for good?`)) return;
    run(() => supabase.rpc("delete_request_decide", { p_id: r.id, p_approve: approve, p_note: note || null }));
  };
  const cls = { Pending: "bg-amber-100 text-amber-800", Approved: "bg-emerald-100 text-emerald-800", Rejected: "bg-rose-100 text-rose-800", Cancelled: "bg-stone-100 text-stone-600" }[r.status];
  return (
    <div className="py-3 border-t border-stone-100 first:border-0" data-testid="del-request">
      <div className="flex items-start gap-2 flex-wrap">
        <div className="flex-1 min-w-[14rem]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${cls}`}>{r.status === "Approved" ? "Deleted" : r.status}</span>
            <span className="text-sm font-medium">{tbl(r.table_name)}: {r.entry_label}</span>
          </div>
          <div className="text-[11px] text-stone-500 mt-0.5">
            {r.entry_made_by ? <>Entry made by <b className="text-stone-700">{r.entry_made_by}</b> · </> : null}
            Requested by <b className="text-stone-700">{r.requested_by_name || "—"}</b> ({rl(r.requested_by_role)}) · {when(r.requested_at)}
          </div>
          {r.status === "Pending" && <div className="text-[11px] text-stone-500 mt-0.5">Sent to {r.required_roles.map(rl).join(", ")} · <b className="text-amber-800">Admin approval is required</b>{(r.approvals || []).filter((a) => a.decision === "Approved").map((a, i) => <span key={i} className="ml-1 text-emerald-700">· {rl(a.role)} {a.name ? `(${a.name}) ` : ""}agreed</span>)}</div>}
          {r.status !== "Pending" && <div className="text-[11px] text-stone-500 mt-0.5">{r.status} by {r.decided_by_name || "—"} · {when(r.decided_at)}{r.decision_note ? ` — ${r.decision_note}` : ""}</div>}
          <button className="text-[11px] text-indigo-700 hover:underline mt-0.5" onClick={() => setOpen(!open)}>{open ? "Hide details" : "Show entry details"}</button>
          {open && <div className="mt-1 text-[11px] text-stone-600 grid sm:grid-cols-2 gap-x-4 bg-stone-50 rounded p-2">{facts(r.entry_data).map(([k, v]) => <div key={k}><span className="text-stone-400">{tbl(k)}:</span> {String(v)}</div>)}{!facts(r.entry_data).length && <div>No details saved.</div>}</div>}
        </div>
        {r.status === "Pending" && (
          <div className="flex items-center gap-1.5 flex-wrap sm:shrink-0 max-w-full">
            {iAmApprover && !iApproved && <>
              <input className={inputCls + " w-full sm:w-44"} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
              <Btn disabled={busy} onClick={() => decide(true)} data-testid="del-approve"><Check size={13} /> {me.role === "admin" ? "Approve & delete" : "Agree"}</Btn>
              <Btn variant="ghost" disabled={busy} onClick={() => decide(false)} data-testid="del-reject"><X size={13} /> Reject</Btn>
            </>}
            {iAmApprover && iApproved && <span className="text-xs text-emerald-700">You agreed — waiting for Admin</span>}
            {(mine || me.role === "admin") && <Btn variant="ghost" disabled={busy} onClick={() => run(() => supabase.rpc("delete_request_cancel", { p_id: r.id }))}><Undo2 size={13} /> Withdraw</Btn>}
          </div>
        )}
      </div>
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
    </div>
  );
}

// Delete requests: waiting for me, asked by me, and what was decided
export default function DeleteApprovals({ profile }) {
  const me = { id: profile?.id, role: profile?.role };
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState("");
  const load = async () => {
    const { data, error } = await supabase.from("delete_requests").select("*").order("requested_at", { ascending: false }).limit(300);
    setErr(error ? `${error.message} (run migration_114.sql)` : ""); setRows(data || []);
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("delete-requests").on("postgres_changes", { event: "*", schema: "public", table: "delete_requests" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, []);
  const forMe = rows.filter((r) => r.status === "Pending" && r.requested_by !== me.id && (me.role === "admin" || r.required_roles.includes(me.role)));
  const asked = rows.filter((r) => r.status === "Pending" && r.requested_by === me.id);
  const rest = rows.filter((r) => r.status !== "Pending" && (r.requested_by === me.id || me.role === "admin" || r.required_roles.includes(me.role))).slice(0, 40);
  const block = (title, list, empty) => (
    <Card className="p-4"><div className="font-semibold mb-1 flex items-center gap-1.5"><Trash2 size={15} /> {title} ({list.length})</div>
      {list.map((r) => <Req key={r.id} r={r} me={me} onChanged={load} />)}{!list.length && <p className="text-sm text-stone-400 py-1">{empty}</p>}</Card>
  );
  return (
    <div className="space-y-4" data-testid="delete-approvals">
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <p className="text-xs text-stone-500">Anyone other than the Admin who deletes an entry sends a delete request instead; the entry stays until the Admin approves it. PM requests go to GM, Admin and HR; GM requests go to Admin and HR. Admin deletes are written to the Operational Log.</p>
      {block("Waiting for your decision", forMe, "Nothing waiting.")}
      {block("Delete requests you made", asked, "None pending.")}
      {block("Decided", rest, "Nothing decided yet.")}
    </div>
  );
}
