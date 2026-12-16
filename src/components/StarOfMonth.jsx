// "Star of the Month" card for the Live Floor Monitor: animated rainbow stars, confetti, congratulations, Team Lead and every team member.
// Original artwork (SVG + CSS), no images to load.
const RAINBOW = ["#d93a3a", "#ee8a2c", "#f6d52f", "#7cbf3f", "#37aeb8", "#2a67ad", "#7b3a96"];
const CONFETTI = ["#d93a3a", "#ee8a2c", "#f6d52f", "#7cbf3f", "#37aeb8", "#7b3a96", "#ffffff"];

const CSS = `
@keyframes som-pop{0%{transform:translateY(14px) scale(.2) rotate(-25deg);opacity:0}60%{transform:translateY(-6px) scale(1.18) rotate(6deg);opacity:1}100%{transform:translateY(0) scale(1) rotate(0)}}
@keyframes som-bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-5px) rotate(4deg)}}
@keyframes som-fall{0%{transform:translateY(-14px) rotate(0);opacity:0}10%{opacity:1}100%{transform:translateY(300px) rotate(540deg);opacity:0}}
@keyframes som-shine{0%{background-position:-200% 0}100%{background-position:200% 0}}
@keyframes som-glow{0%,100%{box-shadow:0 0 0 2px #bcd9f5 inset,0 6px 22px rgba(46,63,138,.25)}50%{box-shadow:0 0 0 2px #ffd84d inset,0 6px 30px rgba(255,200,40,.55)}}
@keyframes som-rise{0%{transform:translateY(10px);opacity:0}100%{transform:translateY(0);opacity:1}}
@keyframes som-twinkle{0%,100%{transform:scale(.6);opacity:.2}50%{transform:scale(1.15);opacity:1}}
@media (prefers-reduced-motion: reduce){.som *{animation:none !important}}
`;

const star = (c, size, key, delay) => (
  <svg key={key} viewBox="0 0 24 24" width={size} height={size} style={{ animation: `som-pop .8s cubic-bezier(.3,1.4,.5,1) ${delay}s both, som-bob 2.6s ease-in-out ${delay + 0.9}s infinite`, filter: "drop-shadow(0 2px 1px rgba(0,0,0,.25))" }}>
    <path d="M12 1.8l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.5 5.7 21.2l1.5-7.1L1.8 9.2l7.2-.8z" fill={c} stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);

export default function StarOfMonth({ star: s }) {
  if (!s) return null;
  return (
    <div className="som relative overflow-hidden rounded-2xl text-center px-3 pt-4 pb-4" data-testid="star-of-month"
      style={{ background: "linear-gradient(180deg,#cfe6fb 0%,#e6f2fd 60%,#f4f9ff 100%)", border: "3px solid #4a9be0", animation: "som-glow 3.2s ease-in-out infinite" }}>
      <style>{CSS}</style>
      {/* faint background stars */}
      {[[8, 12], [88, 20], [14, 60], [92, 70], [50, 8]].map(([x, y], i) => <span key={i} className="absolute text-white text-lg pointer-events-none" style={{ left: `${x}%`, top: `${y}%`, animation: `som-twinkle ${2 + i * 0.4}s ease-in-out ${i * 0.3}s infinite` }}>✦</span>)}
      {/* falling confetti */}
      {Array.from({ length: 16 }).map((_, i) => (
        <span key={i} className="absolute pointer-events-none" style={{ left: `${(i * 37) % 100}%`, top: 0, width: 6 + (i % 3) * 2, height: 10, borderRadius: 2, background: CONFETTI[i % CONFETTI.length], animation: `som-fall ${4 + (i % 5) * 0.6}s linear ${(i % 7) * 0.5}s infinite` }} />
      ))}

      <div className="relative">
        <div className="text-[10px] font-bold tracking-[0.3em] text-[#2a67ad]">🏆 CONGRATULATIONS 🏆</div>
        {/* rainbow stars behind the title */}
        <div className="flex justify-center items-end gap-0.5 mt-2" aria-hidden>{RAINBOW.map((c, i) => star(c, i === 3 ? 38 : i % 2 ? 28 : 32, i, i * 0.12))}</div>
        <h3 className="text-[26px] leading-[1.05] font-black mt-1" style={{ color: "#fff", WebkitTextStroke: "1.5px #2a67ad", paintOrder: "stroke fill", textShadow: "0 3px 0 #2a67ad", fontFamily: "'Baloo 2','Nunito','Trebuchet MS',system-ui,sans-serif" }} data-testid="som-title">
          Star of the Month
        </h3>
        <div className="text-[11px] font-semibold text-[#2a67ad] mt-0.5">{s.monthLabel} · {s.pieces.toLocaleString("en-IN")} pieces</div>

        <div className="mt-3 text-[11px] uppercase tracking-widest text-slate-500" style={{ animation: "som-rise .8s ease .5s both" }}>Team Lead</div>
        <div className="text-xl font-extrabold leading-tight" data-testid="som-lead" style={{ color: "#14204a", backgroundImage: "linear-gradient(90deg,#14204a 30%,#e0a800 50%,#14204a 70%)", backgroundSize: "200% 100%", WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent", animationName: "som-rise, som-shine", animationDuration: ".8s, 3.5s", animationDelay: ".7s, 1.5s", animationIterationCount: "1, infinite", animationFillMode: "both, none" }}>{s.lead}</div>
        <div className="text-[13px] font-bold text-[#2a67ad]">Team</div>

        <div className="flex flex-wrap justify-center gap-1.5 mt-3" data-testid="som-members">
          {s.members.map((m, i) => (
            <span key={m} className="text-[11px] font-semibold rounded-full px-2.5 py-1 bg-white border border-[#b7d4f2] text-slate-700 shadow-sm" style={{ animation: `som-rise .5s ease ${0.9 + i * 0.12}s both` }}>
              <span style={{ color: RAINBOW[i % RAINBOW.length] }}>★</span> {m}
            </span>
          ))}
        </div>
        <div className="text-[11px] text-slate-500 mt-3">Best team of {s.monthLabel} — well done, and thank you for the great work!</div>
      </div>
    </div>
  );
}
