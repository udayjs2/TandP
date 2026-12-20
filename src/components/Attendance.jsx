import { useEffect, useState } from "react";
import { Upload, Download, Pencil, CalendarDays, AlertTriangle, Clock, KeyRound, Copy, Check, Trash2, MapPin } from "lucide-react";
import { supabase } from "../supabaseClient";
import { Card, inputCls, Btn, Modal, SearchBox, matchQ } from "./ui";
import { holidayOn, allHolidays, loadHolidays } from "../lib/holidays";
import { daysInMonth, workingDaysInMonth, todayStr, computeShiftStats, suggestStatusFromHours, googleMapsLink } from "../lib/helpers";

const ATT_STATUSES = ["Present", "Absent", "Half Day", "Leave", "Unpaid Leave"];
const ATT_COLORS = {
  Present: "bg-emerald-100 text-emerald-800 border-emerald-300",
  Absent: "bg-rose-100 text-rose-800 border-rose-300",
  "Half Day": "bg-amber-100 text-amber-800 border-amber-300",
  Leave: "bg-stone-200 text-stone-700 border-stone-300",
  "Unpaid Leave": "bg-rose-50 text-rose-700 border-rose-300",
};

const HOL_HEAD = ["Date (YYYY-MM-DD)", "Holiday name", "Type (public/optional)"];
const normDate = (v) => {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  const t = String(v ?? "").trim(); let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};
// rows of a sheet (array of arrays) -> holidays; the header row is skipped when it has no date
export const holidaysFromRows = (rows) => {
  const out = [], bad = [];
  (rows || []).forEach((r, i) => {
    const date = normDate(r[0]); const name = String(r[1] ?? "").trim();
    if (!date && !name) return;
    if (!date) { if (i > 0) bad.push(i + 1); return; }
    if (!name) { bad.push(i + 1); return; }
    out.push({ date, name, kind: /opt/i.test(String(r[2] ?? "")) ? "optional" : "public" });
  });
  return { out, bad };
};

function HolidaysModal({ canEdit, onClose }) {
  const [rows, setRows] = useState(allHolidays());
  const [f, setF] = useState({ date: "", name: "", kind: "public" });
  const [imp, setImp] = useState(null);
  const reload = async () => { await loadHolidays(supabase); setRows(allHolidays()); };
  const add = async (e) => {
    e.preventDefault();
    if (!f.date || !f.name.trim()) return;
    const { error } = await supabase.from("holidays").upsert({ date: f.date, name: f.name.trim(), kind: f.kind }, { onConflict: "date" });
    if (error) return alert("Couldn't save: " + error.message + "\n(Run migration_62.sql if the holidays table is missing.)");
    setF({ date: "", name: "", kind: "public" });
    reload();
  };
  const del = async (d) => { if (!confirm("Remove this holiday?")) return; await supabase.from("holidays").delete().eq("date", d); reload(); };
  const book = async (data, fname) => {
    const mod = await import("exceljs/dist/exceljs.min.js"); const ExcelJS = mod.default || mod;
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Holidays");
    ws.addRow(HOL_HEAD); data.forEach((r) => ws.addRow(r)); ws.getRow(1).font = { bold: true };
    ws.getColumn(1).width = 20; ws.getColumn(2).width = 40; ws.getColumn(3).width = 22;
    const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const pick = async (file) => {
    if (!file) return;
    try {
      let data = [];
      if (/\.csv$/i.test(file.name)) data = (await file.text()).split(/\r?\n/).map((l) => l.split(","));
      else {
        const mod = await import("exceljs/dist/exceljs.min.js"); const ExcelJS = mod.default || mod;
        const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
        wb.worksheets[0].eachRow({ includeEmpty: false }, (row) => data.push([1, 2, 3].map((c) => { const v = row.getCell(c).value; return v && typeof v === "object" && !(v instanceof Date) ? (v.text ?? v.result ?? "") : v; })));
      }
      const r = holidaysFromRows(data);
      setImp(r.out.length ? r : { out: [], bad: r.bad, msg: "No holidays found. Use the template: date, name, type." });
    } catch (e) { setImp({ out: [], bad: [], msg: "Could not read this file: " + e.message }); }
  };
  const saveImp = async () => {
    const { error } = await supabase.from("holidays").upsert(imp.out, { onConflict: "date" });
    if (error) return alert("Couldn't import: " + error.message);
    setImp(null); reload();
  };
  const btn = "inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-stone-50";
  return (
    <Modal title="Holidays" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-2">Public holidays are paid days off: no attendance is needed, nothing is deducted, and they are not counted as leave. Optional holidays only show on the calendar.</p>
      <div className="max-h-72 overflow-auto divide-y divide-stone-100 mb-3" data-testid="holiday-list">
        {rows.map((h) => (
          <div key={h.date} className="flex items-center justify-between py-1.5 text-sm">
            <span><span className="font-mono text-xs text-stone-500">{h.date}</span> · {new Date(`${h.date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short" })} · {h.name}{h.kind === "optional" ? <span className="text-violet-600"> (optional)</span> : null}</span>
            {canEdit && <span className="flex gap-2"><button onClick={() => setF({ date: h.date, name: h.name, kind: h.kind })} className="text-stone-400 hover:text-emerald-700" aria-label="Edit holiday"><Pencil size={14} /></button><button onClick={() => del(h.date)} className="text-stone-400 hover:text-rose-600" aria-label="Remove holiday"><Trash2 size={14} /></button></span>}
          </div>
        ))}
      </div>
      {canEdit && (
        <>
          <form onSubmit={add} className="flex gap-2 flex-wrap">
            <input type="date" className={inputCls + " w-auto"} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label="Holiday date" />
            <input className={inputCls + " flex-1 min-w-[8rem]"} placeholder="Holiday name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Holiday name" />
            <select className={inputCls + " w-auto"} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Holiday type"><option value="public">Public</option><option value="optional">Optional</option></select>
            <Btn type="submit">Save</Btn>
          </form>
          <div className="flex gap-2 flex-wrap mt-3">
            <button className={btn} onClick={() => book([], "holidays_template.xlsx")}><Download size={13} /> Template</button>
            <button className={btn} onClick={() => book(rows.map((h) => [h.date, h.name, h.kind]), "holidays.xlsx")}><Download size={13} /> Export</button>
            <label className={btn + " cursor-pointer"}><Upload size={13} /> Upload Excel / CSV
              <input type="file" accept=".xlsx,.csv" className="hidden" data-testid="holiday-file" onChange={(e) => { pick(e.target.files[0]); e.target.value = ""; }} /></label>
          </div>
          {imp && (
            <div className="mt-3 rounded-lg border border-stone-200 p-3 text-sm" data-testid="holiday-import">
              {imp.msg ? <div className="text-rose-600">{imp.msg}</div> : <>
                <div className="font-medium mb-1">{imp.out.length} holiday{imp.out.length === 1 ? "" : "s"} found{imp.bad.length ? ` · ${imp.bad.length} row(s) skipped (${imp.bad.join(", ")})` : ""}. Existing dates are updated.</div>
                <div className="max-h-32 overflow-auto text-xs text-stone-600">{imp.out.map((h) => <div key={h.date}>{h.date} · {h.name}{h.kind === "optional" ? " (optional)" : ""}</div>)}</div>
                <div className="mt-2 flex gap-2"><Btn onClick={saveImp}>Import</Btn><Btn variant="ghost" onClick={() => setImp(null)}>Cancel</Btn></div>
              </>}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

export default function Attendance({ profile }) {
  const [employees, setEmployees] = useState([]);
  const [date, setDate] = useState(todayStr());
  const [q, setQ] = useState("");
  const [dayRecord, setDayRecord] = useState({});
  const [monthCounts, setMonthCounts] = useState({});
  const [importOpen, setImportOpen] = useState(false);
  const [deviceSyncOpen, setDeviceSyncOpen] = useState(false);
  const [geofenceOpen, setGeofenceOpen] = useState(false);
  const [holidaysOpen, setHolidaysOpen] = useState(false);

  const mk = date.slice(0, 7);
  const totalDays = daysInMonth(mk);

  const loadEmployees = async () => {
    const { data } = await supabase.from("employees").select("*").neq("status", "Inactive").order("created_at", { ascending: true });
    setEmployees(data || []);
  };

  const loadDay = async () => {
    const { data } = await supabase
      .from("attendance")
      .select("employee_id, status, check_in, check_out, check_in_lat, check_in_lng, check_out_lat, check_out_lng, check_in_location, check_out_location, self_marked")
      .eq("date", date);
    const rec = {};
    // Postgres returns times like "09:20:33.482913"; <input type="time"> shows blank for
    // microsecond precision, so trim to HH:MM before they reach the UI.
    (data || []).forEach((r) => (rec[r.employee_id] = { ...r, check_in: r.check_in ? r.check_in.slice(0, 5) : null, check_out: r.check_out ? r.check_out.slice(0, 5) : null }));
    setDayRecord(rec);
  };

  const loadMonth = async () => {
    const start = `${mk}-01`;
    const end = `${mk}-${String(totalDays).padStart(2, "0")}`;
    const { data } = await supabase.from("attendance").select("employee_id, status, date").gte("date", start).lte("date", end);
    const counts = {};
    (data || []).forEach((r) => {
      if (r.date && new Date(`${r.date}T00:00:00`).getDay() === 0) return; // Sundays are not counted as present days
      const add = r.status === "Present" ? 1 : r.status === "Half Day" ? 0.5 : 0;
      counts[r.employee_id] = (counts[r.employee_id] || 0) + add;
    });
    setMonthCounts(counts);
  };

  useEffect(() => {
    loadEmployees();
  }, []);

  useEffect(() => {
    loadDay();
    loadMonth();
    const ch = supabase
      .channel("attendance-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => {
        loadDay();
        loadMonth();
      })
      .subscribe();
    return () => supabase.removeChannel(ch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const setStatus = async (empId, status) => {
    const { error } = await supabase.from("attendance").upsert({ employee_id: empId, date, status }, { onConflict: "employee_id,date" });
    if (error) alert(`Couldn't save attendance:\n${error.message}`);
    loadDay();
    loadMonth();
  };

  const setTimes = async (empId, patch) => {
    const existing = dayRecord[empId] || {};
    const check_in = "check_in" in patch ? patch.check_in : existing.check_in;
    const check_out = "check_out" in patch ? patch.check_out : existing.check_out;
    const { hoursWorked } = computeShiftStats(check_in, check_out);
    const suggested = suggestStatusFromHours(hoursWorked);
    const status = suggested || existing.status || "Present";
    const { error } = await supabase
      .from("attendance")
      .upsert({ employee_id: empId, date, status, check_in: check_in || null, check_out: check_out || null }, { onConflict: "employee_id,date" });
    if (error) alert(`Couldn't save attendance:\n${error.message}`);
    loadDay();
    loadMonth();
  };

  const markAll = async (status) => {
    const rows = employees.map((e) => ({ employee_id: e.id, date, status }));
    const { error } = await supabase.from("attendance").upsert(rows, { onConflict: "employee_id,date" });
    if (error) alert(`Couldn't save attendance:\n${error.message}`);
    loadDay();
    loadMonth();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-lg font-semibold">Attendance</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls + " w-auto"} />
          <Btn variant="ghost" onClick={() => markAll("Present")}>
            Mark all present
          </Btn>
          <Btn variant="ghost" onClick={() => setImportOpen(true)}>
            <Upload size={14} /> Import from device
          </Btn>
          <Btn variant="ghost" onClick={() => setHolidaysOpen(true)}>
            <CalendarDays size={14} /> Holidays
          </Btn>
          {profile?.role === "admin" && (
            <Btn variant="ghost" onClick={() => setDeviceSyncOpen(true)}>
              <KeyRound size={14} /> Live device sync setup
            </Btn>
          )}
          {profile?.role === "admin" && (
            <Btn variant="ghost" onClick={() => setGeofenceOpen(true)}>
              <MapPin size={14} /> Geofence settings
            </Btn>
          )}
        </div>
      {holidayOn(date) && (
        <div className={`rounded-lg border px-4 py-2 text-sm ${holidayOn(date).kind === "optional" ? "bg-violet-50 border-violet-200 text-violet-800" : "bg-violet-100 border-violet-300 text-violet-900"}`} data-testid="holiday-banner">
          <b>{holidayOn(date).kind === "optional" ? "Optional holiday" : "Public holiday"}: {holidayOn(date).name}.</b>{" "}
          {holidayOn(date).kind === "optional" ? "Normal working day unless the employee takes the optional holiday." : "No attendance is needed; anyone not marked is paid for the day and not counted absent. Mark Present only for those who worked."}
        </div>
      )}
      </div>

      <SearchBox value={q} onChange={setQ} placeholder="Search employee, role, status…" className="max-w-xl mb-3" />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-stone-500 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-2.5">Employee</th>
              <th className="text-left px-4 py-2.5">Status ({date})</th>
              <th className="text-left px-4 py-2.5">Check-in</th>
              <th className="text-left px-4 py-2.5">Check-out</th>
              <th className="text-left px-4 py-2.5">Hours</th>
              <th className="text-left px-4 py-2.5">Location</th>
              <th className="text-right px-4 py-2.5">Present days this month</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {employees.filter((e) => matchQ(q, e.name, e.role, e.designation, dayRecord[e.id]?.status)).map((e) => {
              const rec = dayRecord[e.id] || {};
              const { hoursWorked, isLate, overtimeHours } = computeShiftStats(rec.check_in, rec.check_out);
              return (
                <tr key={e.id} className="hover:bg-stone-50">
                  <td className="px-4 py-2.5 font-medium">
                    {e.name}
                    {e.department && <div className="text-xs text-stone-400 font-normal">{e.department}</div>}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex gap-1 flex-wrap">
                      {ATT_STATUSES.map((s) => (
                        <button
                          key={s}
                          onClick={() => setStatus(e.id, s)}
                          className={`text-xs px-2 py-1 rounded-full border font-medium ${
                            rec.status === s ? ATT_COLORS[s] : "bg-white text-stone-400 border-stone-200 hover:border-stone-300"
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="time"
                      className="border border-stone-300 rounded px-1.5 py-1 text-sm w-28"
                      defaultValue={rec.check_in || ""}
                      key={`in-${e.id}-${date}-${rec.check_in || ""}`}
                      onBlur={(ev) => setTimes(e.id, { check_in: ev.target.value || null })}
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="time"
                      className="border border-stone-300 rounded px-1.5 py-1 text-sm w-28"
                      defaultValue={rec.check_out || ""}
                      key={`out-${e.id}-${date}-${rec.check_out || ""}`}
                      onBlur={(ev) => setTimes(e.id, { check_out: ev.target.value || null })}
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    {hoursWorked !== null ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs">{hoursWorked.toFixed(1)}h</span>
                        {isLate && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium bg-rose-100 text-rose-800 rounded-full px-1.5 py-0.5">
                            <AlertTriangle size={9} /> Late
                          </span>
                        )}
                        {overtimeHours > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium bg-sky-100 text-sky-800 rounded-full px-1.5 py-0.5">
                            <Clock size={9} /> +{overtimeHours.toFixed(1)}h OT
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-stone-300">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {rec.check_in_location || rec.check_out_location ? (
                      <div className="flex flex-col text-xs">
                        {rec.check_in_location && (
                          <a href={googleMapsLink(rec.check_in_lat, rec.check_in_lng)} target="_blank" rel="noreferrer" className="text-indigo-700 hover:underline truncate max-w-[160px]">
                            {rec.check_in_location}
                          </a>
                        )}
                        {rec.check_out_location && (
                          <a href={googleMapsLink(rec.check_out_lat, rec.check_out_lng)} target="_blank" rel="noreferrer" className="text-indigo-700 hover:underline truncate max-w-[160px]">
                            Out: {rec.check_out_location}
                          </a>
                        )}
                        {rec.self_marked && <span className="text-[10px] text-stone-400">Self check-in</span>}
                      </div>
                    ) : (
                      <span className="text-xs text-stone-300">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono">
                    {monthCounts[e.id] || 0} / {workingDaysInMonth(mk)}
                  </td>
                </tr>
              );
            })}
            {employees.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-stone-400">
                  Add employees first.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-stone-400">
        Shift: 9:00 AM – 6:00 PM. A person needs at least 9 hours to count as a full Present day. Enter check-in/check-out
        times to auto-flag late arrivals and overtime — status still updates automatically but you can always override it manually.
      </p>
      {profile?.name && <p className="text-xs text-stone-400">Marking as {profile.name}</p>}

      {importOpen && <ImportModal employees={employees} onClose={() => setImportOpen(false)} onDone={() => { loadDay(); loadMonth(); }} />}
      {deviceSyncOpen && <DeviceSyncModal onClose={() => setDeviceSyncOpen(false)} />}
      {geofenceOpen && <GeofenceModal onClose={() => setGeofenceOpen(false)} />}
      {holidaysOpen && <HolidaysModal canEdit={["admin", "hr", "gm"].includes(profile?.role)} onClose={() => setHolidaysOpen(false)} />}
    </div>
  );
}

function ImportModal({ employees, onClose, onDone }) {
  const [csvText, setCsvText] = useState("");
  const [preview, setPreview] = useState(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);

  const empByNumber = {};
  const empByName = {};
  employees.forEach((e) => {
    if (e.employee_number) empByNumber[e.employee_number.trim().toLowerCase()] = e;
    empByName[e.name.trim().toLowerCase()] = e;
  });

  const parse = (text) => {
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return { rows: [], errors: ["No data rows found."] };
    const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
    const idIdx = header.findIndex((h) => h.includes("employee") || h === "id" || h === "empno" || h === "emp_no");
    const dateIdx = header.findIndex((h) => h.includes("date"));
    const inIdx = header.findIndex((h) => h.includes("in"));
    const outIdx = header.findIndex((h) => h.includes("out"));
    if (idIdx === -1 || dateIdx === -1) {
      return { rows: [], errors: ["Couldn't find an employee and date column. Expected headers like: employee_number, date, check_in, check_out"] };
    }
    const rows = [];
    const errors = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim());
      const idVal = (cols[idIdx] || "").toLowerCase();
      const dateVal = cols[dateIdx];
      const checkIn = inIdx > -1 ? cols[inIdx] : "";
      const checkOut = outIdx > -1 ? cols[outIdx] : "";
      const emp = empByNumber[idVal] || empByName[idVal];
      if (!emp) {
        errors.push(`Row ${i + 1}: no employee matches "${cols[idIdx]}"`);
        continue;
      }
      if (!dateVal) {
        errors.push(`Row ${i + 1}: missing date`);
        continue;
      }
      rows.push({ employee_id: emp.id, employee_name: emp.name, date: dateVal, check_in: checkIn || null, check_out: checkOut || null });
    }
    return { rows, errors };
  };

  const handlePreview = () => {
    setPreview(parse(csvText));
    setResult(null);
  };

  const handleImport = async () => {
    if (!preview || preview.rows.length === 0) return;
    setImporting(true);
    const upsertRows = preview.rows.map((r) => {
      const { hoursWorked } = computeShiftStats(r.check_in, r.check_out);
      const status = suggestStatusFromHours(hoursWorked) || "Present";
      return { employee_id: r.employee_id, date: r.date, check_in: r.check_in, check_out: r.check_out, status };
    });
    const { error } = await supabase.from("attendance").upsert(upsertRows, { onConflict: "employee_id,date" });
    setImporting(false);
    if (error) {
      setResult({ ok: false, message: error.message });
      return;
    }
    setResult({ ok: true, message: `Imported ${upsertRows.length} attendance record(s).` });
    onDone();
  };

  return (
    <Modal title="Import attendance from your biometric device" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-3">
        Most biometric attendance software (ZKTeco, eSSL, Realtime, Matrix, etc.) can export a log to Excel/CSV. Save that
        export as CSV with columns for employee number (or name), date, check-in, and check-out, then paste the contents below.
      </p>
      <div className="bg-stone-50 border border-stone-200 rounded-lg p-2 mb-3 text-[11px] font-mono text-stone-500">
        employee_number,date,check_in,check_out
        <br />
        TP001,2026-09-03,09:05,18:20
        <br />
        TP002,2026-09-03,09:40,17:50
      </div>
      <textarea
        rows={6}
        className={inputCls + " font-mono text-xs"}
        placeholder="Paste CSV content here..."
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
      />
      <Btn variant="ghost" onClick={handlePreview} className="mt-2">
        Preview
      </Btn>

      {preview && (
        <div className="mt-3 border-t border-stone-200 pt-3">
          <p className="text-xs text-stone-600 mb-2">
            {preview.rows.length} row(s) ready to import{preview.errors.length > 0 && `, ${preview.errors.length} problem(s)`}.
          </p>
          {preview.errors.length > 0 && (
            <ul className="text-xs text-rose-600 mb-2 max-h-24 overflow-y-auto list-disc pl-4">
              {preview.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
          {preview.rows.length > 0 && (
            <div className="max-h-32 overflow-y-auto text-xs mb-3">
              {preview.rows.slice(0, 10).map((r, i) => (
                <div key={i} className="flex justify-between border-b border-stone-100 py-1">
                  <span>{r.employee_name}</span>
                  <span className="text-stone-400">{r.date} · {r.check_in || "—"} → {r.check_out || "—"}</span>
                </div>
              ))}
              {preview.rows.length > 10 && <p className="text-stone-400 pt-1">…and {preview.rows.length - 10} more</p>}
            </div>
          )}
          {preview.rows.length > 0 && (
            <Btn onClick={handleImport} disabled={importing} className="w-full justify-center">
              {importing ? "Importing…" : `Import ${preview.rows.length} record(s)`}
            </Btn>
          )}
        </div>
      )}

      {result && (
        <p className={`text-xs mt-3 ${result.ok ? "text-emerald-700" : "text-rose-600"}`}>{result.message}</p>
      )}

      <div className="flex justify-end mt-4">
        <Btn variant="ghost" onClick={onClose}>
          Close
        </Btn>
      </div>
    </Modal>
  );
}

function DeviceSyncModal({ onClose }) {
  const [keys, setKeys] = useState([]);
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [justCreated, setJustCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const { data } = await supabase.from("device_sync_keys").select("*").order("created_at", { ascending: false });
    setKeys(data || []);
  };

  useEffect(() => {
    load();
  }, []);

  const generateKey = async (e) => {
    e.preventDefault();
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(24)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const { error } = await supabase.from("device_sync_keys").insert({ key: raw, label: newKeyLabel || "ZKTeco sync" });
    if (error) { alert(`Couldn't create key:\n${error.message}`); return; }
    setJustCreated(raw);
    setNewKeyLabel("");
    load();
  };

  const toggleActive = async (id, active) => {
    await supabase.from("device_sync_keys").update({ active: !active }).eq("id", id);
    load();
  };

  const removeKey = async (id) => {
    if (!confirm("Revoke this key? Any script using it will stop working immediately.")) return;
    await supabase.from("device_sync_keys").delete().eq("id", id);
    load();
  };

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(justCreated);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard may be unavailable */
    }
  };

  return (
    <Modal title="Live device sync setup" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-3">
        Generate a key here, then paste it into the <code>zk_sync.py</code> script's config (see the
        <code> device-sync/</code> folder in your project files) running on a PC on the same network as your ZKTeco
        device. That script reads punches from the device and pushes them here automatically on a schedule.
      </p>

      {justCreated && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 mb-4">
          <p className="text-xs font-semibold text-emerald-800 mb-1">New key created — copy it now, it won't be shown again in full:</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs bg-white border border-emerald-200 rounded px-2 py-1.5 break-all">{justCreated}</code>
            <Btn variant="ghost" onClick={copyKey}>
              {copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
            </Btn>
          </div>
        </div>
      )}

      <form onSubmit={generateKey} className="flex gap-2 mb-4">
        <input className={inputCls} placeholder="Label (e.g. Factory floor device)" value={newKeyLabel} onChange={(e) => setNewKeyLabel(e.target.value)} />
        <Btn type="submit" className="whitespace-nowrap">
          <KeyRound size={14} /> Generate key
        </Btn>
      </form>

      <div className="text-xs font-semibold text-stone-600 uppercase mb-1.5">Existing keys</div>
      <div className="space-y-1.5">
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between text-sm bg-stone-50 rounded-lg px-3 py-2">
            <div>
              <span className="font-medium">{k.label || "Unnamed key"}</span>
              <div className="text-xs text-stone-400">
                {k.active ? "Active" : "Revoked"}
                {k.last_used_at ? ` · last used ${new Date(k.last_used_at).toLocaleString()}` : " · never used yet"}
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => toggleActive(k.id, k.active)} className="text-xs text-indigo-700 hover:underline">
                {k.active ? "Deactivate" : "Reactivate"}
              </button>
              <button onClick={() => removeKey(k.id)} className="text-stone-400 hover:text-rose-700 p-1">
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
        {keys.length === 0 && <p className="text-xs text-stone-400">No sync keys yet — generate one above to get started.</p>}
      </div>

      <div className="flex justify-end mt-4">
        <Btn variant="ghost" onClick={onClose}>
          Close
        </Btn>
      </div>
    </Modal>
  );
}

function GeofenceModal({ onClose }) {
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [radius, setRadius] = useState(200);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = async () => {
    const { data } = await supabase.from("settings").select("factory_lat, factory_lng, geofence_radius_meters").eq("id", 1).single();
    setLat(data?.factory_lat ?? "");
    setLng(data?.factory_lng ?? "");
    setRadius(data?.geofence_radius_meters ?? 200);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      alert("Your browser doesn't support location.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        alert("Couldn't get your location. Make sure location access is allowed.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const save = async (e) => {
    e.preventDefault();
    const { error } = await supabase
      .from("settings")
      .update({ factory_lat: lat === "" ? null : Number(lat), factory_lng: lng === "" ? null : Number(lng), geofence_radius_meters: Number(radius) || 200 })
      .eq("id", 1);
    if (error) { alert(`Couldn't save:\n${error.message}`); return; }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  if (loading) return null;

  return (
    <Modal title="Geofence settings" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-3">
        Sets the factory's location so employee phone check-ins can show how far away they were. Outside-the-radius
        check-ins are never blocked (indoor GPS can be unreliable) — just flagged for you to see.
      </p>
      <form onSubmit={save}>
        <Btn type="button" variant="ghost" onClick={useMyLocation} disabled={locating} className="w-full justify-center mb-3">
          <MapPin size={14} /> {locating ? "Getting location…" : "Use my current location (stand at the factory first)"}
        </Btn>
        <div className="grid grid-cols-2 gap-2 mb-3">
          <div>
            <span className="block text-xs font-medium text-stone-600 mb-1">Latitude</span>
            <input type="number" step="any" className={inputCls} value={lat} onChange={(e) => setLat(e.target.value)} />
          </div>
          <div>
            <span className="block text-xs font-medium text-stone-600 mb-1">Longitude</span>
            <input type="number" step="any" className={inputCls} value={lng} onChange={(e) => setLng(e.target.value)} />
          </div>
        </div>
        <div className="mb-3">
          <span className="block text-xs font-medium text-stone-600 mb-1">Radius considered "at the factory" (meters)</span>
          <input type="number" min="0" className={inputCls} value={radius} onChange={(e) => setRadius(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" type="button" onClick={onClose}>Close</Btn>
          <Btn type="submit">{saved ? <><Check size={14} /> Saved</> : "Save"}</Btn>
        </div>
      </form>
    </Modal>
  );
}
