// Monthly machine service window: the 25th up to the last day of the month (28/29/30/31).
export const SERVICE_FROM_DAY = 25;
const pad = (n) => String(n).padStart(2, "0");

export function serviceWindow(today) {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthStart = `${y}-${pad(m)}-01`;
  const lastDate = `${y}-${pad(m)}-${pad(last)}`;
  return { active: d >= SERVICE_FROM_DAY, lastDay: last, daysLeft: last - d, monthStart, from: `${y}-${pad(m)}-${SERVICE_FROM_DAY}`, lastDate, monthLabel: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" }) };
}

// A machine line is "serviced" for this month when its last service date falls in the month.
export const isServiced = (m, monthStart) => !!m.last_service_date && m.last_service_date >= monthStart;
export const machineName = (m) => `${m.model === "OTHER" ? m.model_other || "Other" : m.model} ${m.machine_type || ""}`.trim();
