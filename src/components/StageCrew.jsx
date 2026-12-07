import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { Modal, Btn } from "./ui";

// HR / Admin / GM / PM choose who works on Printing or Kaja & Button on a given day. Anyone can be picked, whatever their role.
export default function StageCrewModal({ stage, date, profile, onClose, onSaved }) {
  const [employees, setEmployees] = useState([]);
  const [attendance, setAttendance] = useState({});
  const [existing, setExisting] = useState([]);
  const [selected, setSelected] = useState([]);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const [{ data: emp }, { data: att }, { data: cur }] = await Promise.all([
        supabase.from("employees").select("id, name, role, department, status").neq("status", "Inactive").order("name"),
        supabase.from("attendance").select("employee_id, status").eq("date", date),
        supabase.from("stage_crew").select("id, employee_id").eq("work_date", date).eq("stage", stage),
      ]);
      setEmployees(emp || []);
      setAttendance(Object.fromEntries((att || []).map((a) => [a.employee_id, a.status])));
      setExisting(cur || []);
      setSelected((cur || []).map((c) => c.employee_id));
    })();
  }, [stage, date]);

  const toggle = (id) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const save = async () => {
    setError(""); setSaving(true);
    const keep = new Set(selected);
    const removeIds = existing.filter((e) => !keep.has(e.employee_id)).map((e) => e.id);
    if (removeIds.length) {
      const { error: err } = await supabase.from("stage_crew").delete().in("id", removeIds);
      if (err) { setSaving(false); return setError(err.message); }
    }
    const have = new Set(existing.map((e) => e.employee_id));
    const rows = selected.filter((id) => !have.has(id)).map((employee_id) => ({ work_date: date, stage, employee_id, assigned_by: profile?.name || null }));
    if (rows.length) {
      const { error: err } = await supabase.from("stage_crew").insert(rows);
      if (err) { setSaving(false); return setError(err.message); }
    }
    setSaving(false);
    onSaved && onSaved();
    onClose();
  };
  const BADGE = { Present: "bg-emerald-100 text-emerald-800", "Half Day": "bg-amber-100 text-amber-800", Leave: "bg-sky-100 text-sky-800", Absent: "bg-rose-100 text-rose-800" };
  const list = employees.filter((e) => !q || `${e.name} ${e.role || ""}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Modal title={`${stage} — who is working on ${date}`} onClose={onClose}>
      <p className="text-sm text-stone-600 mb-2">Pick the people allocated to <b>{stage}</b> for this day. Anyone can be chosen, whatever their role. Their names show under {stage} on the Live Floor Monitor.</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or role" className="w-full border border-stone-300 rounded-lg px-3 py-1.5 text-sm mb-2" />
      <div className="max-h-64 overflow-y-auto border border-stone-100 rounded-lg divide-y divide-stone-100 mb-3">
        {list.map((e) => (
          <label key={e.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-stone-50">
            <input type="checkbox" checked={selected.includes(e.id)} onChange={() => toggle(e.id)} />
            <span className="flex-1">{e.name}{e.role && <span className="text-xs text-stone-400"> · {e.role}</span>}</span>
            {attendance[e.id] && <span className={`text-[11px] px-1.5 py-0.5 rounded-full ${BADGE[attendance[e.id]] || "bg-stone-100"}`}>{attendance[e.id]}</span>}
          </label>
        ))}
        {list.length === 0 && <p className="text-xs text-stone-400 px-3 py-3">No one found.</p>}
      </div>
      {error && <p className="text-xs text-rose-600 mb-2">{error}</p>}
      <div className="flex justify-end gap-2">
        <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
        <Btn onClick={save} disabled={saving}>{saving ? "Saving…" : `Save ${selected.length} ${selected.length === 1 ? "person" : "people"}`}</Btn>
      </div>
    </Modal>
  );
}
