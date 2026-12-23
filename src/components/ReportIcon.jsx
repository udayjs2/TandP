// Day-end report badge: navy rounded tile, white sheet with rising bars and a gold tick.
export default function ReportIcon({ size = 36 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Day-end report" data-testid="report-icon">
      <defs>
        <linearGradient id="rpt-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4256b8" /><stop offset="1" stopColor="#2f3f87" /></linearGradient>
        <linearGradient id="rpt-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fcd34d" /><stop offset="1" stopColor="#f59e0b" /></linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="12" fill="url(#rpt-bg)" />
      <path d="M14 9h14l7 7v21a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3z" fill="#fff" />
      <path d="M28 9v5a2 2 0 0 0 2 2h5z" fill="#c7d0f5" />
      <rect x="15" y="29" width="4" height="7" rx="1" fill="#93a2e6" />
      <rect x="21" y="24" width="4" height="12" rx="1" fill="#5d70d1" />
      <rect x="27" y="19" width="4" height="17" rx="1" fill="#2f3f87" />
      <circle cx="36" cy="36" r="8" fill="url(#rpt-gold)" stroke="#fff" strokeWidth="2" />
      <path d="M32.2 36.2l2.7 2.7 4.9-5" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
