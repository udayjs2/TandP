import { useEffect, useRef } from "react";

// Daily 6 PM appreciation on the Live Floor Monitor: confetti, applause and a spoken "Great work <lead> Team for <doing> <n> dresses".
// The team honoured rotates through the departments that produced today (stitching, cutting, ironing, printing…), so every team gets its day.

export const PHRASES = [
  "Well done", "Superb performance", "Outstanding effort", "Brilliant work", "Fantastic job",
  "Hats off to you", "Excellent teamwork", "You are the stars of today", "Amazing output", "Keep shining",
  "What a day", "Truly inspiring",
];
const SUBLINES = [
  "Thank you for your hard work today!", "The whole factory is proud of you!", "This is how champions work!",
  "Your effort makes T&P Textiles stronger!", "A big round of applause!", "Quality and speed — together!",
];
const DEPT_ORDER = ["stitching", "cutting", "ironing", "printing", "packaging", "kaja"];
const DOING = {
  stitching: ["stitching", "dresses", "stitched"], cutting: ["cutting", "pieces", "cut"], ironing: ["ironing", "pieces", "ironed"],
  printing: ["printing", "pieces", "printed"], packaging: ["packing", "pieces", "packed"], kaja: ["kaja and button work on", "pieces", "finished with kaja & button"],
};

const dayNumber = (dateStr) => Math.floor(new Date(`${dateStr}T00:00:00Z`).getTime() / 86400000);

// candidates: [{ dept, lead, count }] — one entry per department (its best team). Returns the team to appreciate for that date.
export function pickCheer(candidates, dateStr) {
  const live = DEPT_ORDER.map((d) => candidates.find((c) => c.dept === d && Number(c.count) > 0 && c.lead)).filter(Boolean);
  if (!live.length) return null;
  const n = dayNumber(dateStr);
  const c = live[n % live.length];
  const [doing, unit, done] = DOING[c.dept] || ["working on", "pieces", "completed"];
  const phrase = PHRASES[n % PHRASES.length];
  const first = String(c.lead).trim().split(/\s+/)[0];
  const count = Math.round(Number(c.count));
  return {
    dept: c.dept, lead: c.lead, first, count, doing, unit, done, phrase,
    subline: SUBLINES[(n + 3) % SUBLINES.length],
    headline: `${phrase}, ${first} Team!`,
    speech: `${phrase}! Great work ${first} Team for ${doing} ${count} ${unit} today.`,
  };
}

// ----- sound -----
let ctx = null;
export function unlockAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !ctx) ctx = new AC();
    if (ctx && ctx.state === "suspended") ctx.resume();
    window.speechSynthesis?.getVoices?.();
  } catch { /* sound stays off */ }
}
// applause = many short band-passed noise bursts, thickest in the middle
export function playClaps(seconds = 6) {
  try {
    unlockAudio();
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.05;
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    const claps = Math.floor(seconds * 22);
    for (let k = 0; k < claps; k++) {
      const x = k / claps;
      if (Math.random() > 0.35 + 0.65 * Math.sin(Math.PI * x)) continue; // swells up, then fades
      const src = ctx.createBufferSource(); src.buffer = buf;
      const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1100 + Math.random() * 1800; f.Q.value = 0.8;
      const g = ctx.createGain(); g.gain.value = 0.35 + Math.random() * 0.65;
      src.connect(f); f.connect(g); g.connect(master);
      src.start(t0 + x * seconds + Math.random() * 0.04);
    }
  } catch { /* ignore */ }
}
export function speak(text) {
  try {
    const ss = window.speechSynthesis;
    if (!ss) return;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const vs = ss.getVoices?.() || [];
    const v = vs.find((x) => /en-IN/i.test(x.lang)) || vs.find((x) => /^en/i.test(x.lang));
    if (v) u.voice = v;
    u.lang = v?.lang || "en-IN"; u.rate = 0.92; u.pitch = 1.05; u.volume = 1;
    ss.speak(u);
  } catch { /* ignore */ }
}

const CONFETTI = ["🎉", "👏", "⭐", "🎊", "✨", "🏆", "👏", "🌟"];

export default function FloorCheer({ cheer, onClose }) {
  const spoke = useRef(false);
  useEffect(() => {
    if (!cheer || spoke.current) return undefined;
    spoke.current = true;
    playClaps(6);
    const t1 = setTimeout(() => speak(cheer.speech), 1200);
    const t2 = setTimeout(() => playClaps(4), 9000); // a second round after the voice
    const t3 = setTimeout(onClose, 22000);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); window.speechSynthesis?.cancel?.(); };
  }, [cheer]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cheer) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14204a]/90 text-white overflow-hidden" data-testid="floor-cheer" onClick={onClose}>
      <style>{`@keyframes tpfall{0%{transform:translateY(-12vh) rotate(0deg);opacity:1}100%{transform:translateY(112vh) rotate(540deg);opacity:.9}}@keyframes tppop{0%{transform:scale(.6);opacity:0}60%{transform:scale(1.08);opacity:1}100%{transform:scale(1)}}`}</style>
      {Array.from({ length: 36 }).map((_, i) => (
        <span key={i} className="absolute text-3xl pointer-events-none" style={{ left: `${(i * 97) % 100}%`, top: 0, animation: `tpfall ${4 + (i % 5)}s linear ${(i % 9) * 0.45}s infinite` }}>{CONFETTI[i % CONFETTI.length]}</span>
      ))}
      <div className="relative text-center px-6" style={{ animation: "tppop .8s ease-out" }}>
        <div className="text-7xl mb-4">👏👏👏</div>
        <div className="text-sm tracking-[0.3em] font-bold text-amber-300 mb-3">★ TEAM OF THE DAY — {cheer.dept === "kaja" ? "KAJA & BUTTON" : cheer.dept.toUpperCase()} ★</div>
        <h2 className="text-5xl md:text-7xl font-extrabold leading-tight" data-testid="cheer-headline">{cheer.headline}</h2>
        <p className="text-2xl md:text-3xl mt-5 text-green-300 font-bold" data-testid="cheer-detail">{cheer.count.toLocaleString("en-IN")} {cheer.unit} {cheer.done} today</p>
        <p className="text-xl md:text-2xl mt-3 text-white/90">Great work, {cheer.lead} Team!</p>
        <p className="text-base mt-2 text-white/70">{cheer.subline}</p>
        <button onClick={(e) => { e.stopPropagation(); onClose(); }} className="mt-8 text-xs border border-white/40 rounded-full px-4 py-1.5 hover:bg-white/10">Close</button>
      </div>
    </div>
  );
}
