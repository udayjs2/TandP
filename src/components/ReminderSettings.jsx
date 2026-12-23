import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { Modal, Field, inputCls, Btn } from "./ui";

const ROLE_OPTS = [["admin", "Admin"], ["hr", "HR"], ["gm", "GM"], ["pm", "PM"], ["tl", "Team Leaders"]];
const hm = (t) => String(t || "").slice(0, 5);

function Roles({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {ROLE_OPTS.map(([k, l]) => {
        const on = (value || []).includes(k);
        return <button type="button" key={k} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...(value || []), k])}
          className={`text-xs px-2.5 py-1 rounded-full border ${on ? "bg-[#2f3f87] text-white border-[#2f3f87]" : "border-stone-300 text-stone-600"}`}>{l}</button>;
      })}
    </div>
  );
}

export default function ReminderSettings({ onClose, onSaved }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.from("reminder_settings").select("*").eq("id", 1).maybeSingle().then(({ data }) => setS(data)); }, []);
  if (!s) return <Modal title="Reminders" onClose={onClose}><p className="text-sm text-stone-500">Loading…</p></Modal>;
  const set = (k, v) => setS((o) => ({ ...o, [k]: v }));
  const save = async () => {
    if (Number(s.hourly_end) <= Number(s.hourly_start)) return setErr("The hourly check must end after it starts.");
    setBusy(true);
    const { id, ...rest } = s;
    const { error } = await supabase.from("reminder_settings").upsert({ id: 1, ...rest, attendance_time: hm(s.attendance_time), work_time: hm(s.work_time), hourly_start: Number(s.hourly_start), hourly_end: Number(s.hourly_end), hourly_grace_min: Number(s.hourly_grace_min), repeat_min: Number(s.repeat_min) });
    if (error) { setErr(error.message); setBusy(false); return; }
    onSaved?.(); onClose();
  };
  const Row = ({ on, label, sub, children }) => (
    <div className="border-t border-stone-100 py-3 first:border-0">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={!!s[on]} onChange={(e) => set(on, e.target.checked)} /> {label}</label>
      <p className="text-xs text-stone-500 mb-2 ml-6">{sub}</p>
      <div className="ml-6 space-y-2">{children}</div>
    </div>
  );
  return (
    <Modal title="Reminders" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-2">Alerts go to phones that have turned on notifications (the bell at the top) and show as cards on the Dashboard. Times are Indian time.</p>
      <Row on="attendance_on" label="Attendance not marked" sub="Remind if any active employee has no attendance for today after this time.">
        <input type="time" className={`${inputCls} !w-auto`} value={hm(s.attendance_time)} onChange={(e) => set("attendance_time", e.target.value)} />
        <Roles value={s.attendance_roles} onChange={(v) => set("attendance_roles", v)} />
      </Row>
      <Row on="work_on" label="No work assigned" sub="Remind if orders are open but nothing is assigned for today, or an assignment has no Team Leader.">
        <input type="time" className={`${inputCls} !w-auto`} value={hm(s.work_time)} onChange={(e) => set("work_time", e.target.value)} />
        <Roles value={s.work_roles} onChange={(v) => set("work_roles", v)} />
      </Row>
      <Row on="hourly_on" label="Hourly output not entered" sub="Remind when an hour has finished and no output was entered for an order assigned today.">
        <div className="flex items-center gap-2 text-sm">From <input type="number" min="0" max="23" className={`${inputCls} !w-20`} value={s.hourly_start} onChange={(e) => set("hourly_start", e.target.value)} /> to <input type="number" min="1" max="24" className={`${inputCls} !w-20`} value={s.hourly_end} onChange={(e) => set("hourly_end", e.target.value)} /> o'clock (24-hour)</div>
        <div className="flex items-center gap-2 text-sm">Wait <input type="number" min="0" max="59" className={`${inputCls} !w-20`} value={s.hourly_grace_min} onChange={(e) => set("hourly_grace_min", e.target.value)} /> minutes after each hour ends</div>
        <Roles value={s.hourly_roles} onChange={(v) => set("hourly_roles", v)} />
      </Row>
      <div className="border-t border-stone-100 pt-3 space-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!s.skip_sundays} onChange={(e) => set("skip_sundays", e.target.checked)} /> Skip Sundays</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!s.skip_holidays} onChange={(e) => set("skip_holidays", e.target.checked)} /> Skip public holidays (from the holiday list)</label>
        <Field label="Repeat an unresolved reminder every (minutes)"><input type="number" min="15" max="480" className={`${inputCls} !w-28`} value={s.repeat_min} onChange={(e) => set("repeat_min", e.target.value)} /></Field>
      </div>
      {err && <p className="text-sm text-rose-700">{err}</p>}
      <div className="flex justify-end gap-2 mt-3"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Btn></div>
    </Modal>
  );
}
