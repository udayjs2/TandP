// Pulls to-do items out of free-text lead notes ("Send revised quotation by Monday. Met the principal. Call back tomorrow").
// Only sentences that say something still has to be done are returned; what already happened is left out.
const ACTION_RE = /\b(send|share|call|phone|visit|meet|follow[\s-]?up|revert|confirm|arrange|prepare|submit|provide|give|deliver|collect|schedule|fix|finali[sz]e|discuss|check|update|inform|get|take|bring|courier|dispatch|quote|negotiate|close|remind|ask|need(?:s)? to|has to|have to|must|should|will|to do|todo|pending|waiting for|awaiting|action)\b/i;
const PAST_START = /^(met|visited|discussed|spoke|called|told|said|gave|sent|shared|received|showed|explained|checked|informed|talked|went|came|saw|interested|not interested|price|rate|requirement)\b/i;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const normKey = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plus = (base, n) => { const d = new Date(`${base}T00:00:00`); d.setDate(d.getDate() + n); return iso(d); };

// a due date mentioned in the sentence, if any (relative to `base`, an ISO date)
export function guessDue(text, base) {
  const t = String(text).toLowerCase();
  if (/\bday after tomorrow\b/.test(t)) return plus(base, 2);
  if (/\btomorrow\b|\btmrw\b/.test(t)) return plus(base, 1);
  if (/\btoday\b|\bnow\b/.test(t)) return base;
  let m = t.match(/\bin (\d{1,2}) days?\b/); if (m) return plus(base, Number(m[1]));
  if (/\bnext week\b/.test(t)) return plus(base, 7);
  if (/\bthis week\b|\bend of (the )?week\b/.test(t)) return plus(base, Math.max(1, 5 - new Date(`${base}T00:00:00`).getDay()));
  if (/\bnext month\b/.test(t)) return plus(base, 30);
  for (let i = 0; i < 7; i++) if (new RegExp(`\\b${WEEKDAYS[i]}\\b`).test(t)) { const cur = new Date(`${base}T00:00:00`).getDay(); return plus(base, ((i - cur + 7) % 7) || 7); }
  m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:[\s,-]*(\d{4}))?/);
  if (m) { const y = Number(m[3]) || Number(base.slice(0, 4)); let d = `${y}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`; if (!m[3] && d < base) d = d.replace(/^\d{4}/, String(y + 1)); return d; }
  m = t.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/);   // Indian order: day / month
  if (m && Number(m[1]) <= 31 && Number(m[2]) <= 12) { let y = m[3] ? Number(m[3]) : Number(base.slice(0, 4)); if (y < 100) y += 2000; let d = `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`; if (!m[3] && d < base) d = d.replace(/^\d{4}/, String(y + 1)); return d; }
  return null;
}

export function extractActions(text, base) {
  if (!text) return [];
  const parts = String(text).split(/\r?\n|•|;|(?<=[.!?])\s+(?=[A-Z0-9])/).map((p) => p.replace(/^[\s\-*–—\d.)]+/, "").replace(/^(action|to ?do|next step|next)\s*[:-]\s*/i, "").trim()).filter(Boolean);
  const out = []; const seen = new Set();
  for (let p of parts) {
    p = p.replace(/[.\s]+$/, "");
    if (p.length < 8 || p.length > 220) continue;
    if (!ACTION_RE.test(p)) continue;
    if (PAST_START.test(p) && !/\b(will|need|needs|has to|have to|must|should|pending|waiting|awaiting|to do|todo)\b/i.test(p)) continue;
    const key = normKey(p); if (!key || seen.has(key)) continue; seen.add(key);
    out.push({ text: p.charAt(0).toUpperCase() + p.slice(1), key, due: guessDue(p, base) });
    if (out.length >= 6) break;
  }
  return out;
}
