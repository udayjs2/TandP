// Voice search and voice answers using the browser's own speech tools: free, no account, no API key.
// (Chrome and Android send the audio to the browser maker's speech service to turn it into text; Safari uses Apple's.)
const SR = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null);
export const speechSupported = () => !!SR();
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

// start listening once; onText(text, isFinal) streams what was heard. Returns a stop() function.
export function listen({ lang = "en-IN", onText, onEnd, onError }) {
  const R = SR();
  if (!R) { onError?.("Voice search is not supported in this browser. Try Chrome or Edge."); return () => {}; }
  const r = new R();
  r.lang = lang; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  r.onresult = (e) => { let t = "", fin = false; for (let i = e.resultIndex; i < e.results.length; i++) { t += e.results[i][0].transcript; if (e.results[i].isFinal) fin = true; } onText?.(t.trim(), fin); };
  r.onerror = (e) => onError?.(e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microphone is blocked. Allow it in the browser's site settings." : e.error === "no-speech" ? "I did not hear anything. Tap the mic and try again." : `Voice search stopped (${e.error}).`);
  r.onend = () => onEnd?.();
  try { r.start(); } catch { onEnd?.(); }
  return () => { try { r.stop(); } catch { /* already stopped */ } };
}

export function speak(text, lang = "en-IN") {
  if (!canSpeak() || !text) return;
  try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = 1; window.speechSynthesis.speak(u); } catch { /* ignore */ }
}

// ---------- understanding what was said ----------
const STOP = new Set(["open", "show", "display", "me", "the", "please", "go", "to", "a", "an", "my", "all", "view", "see", "take", "us", "of", "for", "list", "page", "screen", "now", "can", "you", "tell", "what", "is", "are", "give", "get", "check", "pls"]);
const stem = (w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const words = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean).map(stem);
const keywords = (t) => [...new Set(words(t).filter((w) => !STOP.has(w)))];

// Each candidate has `phrases` (ways to say it). A phrase matches when all of its keywords were said;
// the phrase with the most keywords wins, so "pending approvals" beats plain "approvals".
export function matchBest(text, candidates) {
  const said = new Set(words(text));
  let best = null;
  for (const c of candidates) {
    for (const p of c.phrases || []) {
      const k = keywords(p);
      if (!k.length || !k.every((w) => said.has(w))) continue;
      if (!best || k.length > best.n) best = { c, n: k.length };
    }
  }
  return best ? best.c : null;
}
