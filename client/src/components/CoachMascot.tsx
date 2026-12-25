type MascotMode = 'idle' | 'thinking' | 'speaking' | 'paused' | 'finished';

export function CoachMascot({ mode }: { mode: MascotMode }) {
  return (
    <div className={`coach-mascot is-${mode}`} aria-hidden="true">
      <svg viewBox="0 0 140 150" role="presentation">
        <ellipse className="coach-shadow" cx="70" cy="142" rx="36" ry="6" />
        <g className="coach-float">
          <g className="coach-arm coach-arm-wave">
            <path d="M103 104 C122 96 132 84 128 71" />
            <circle cx="128" cy="69" r="7" />
          </g>
          <g className="coach-body">
            <rect x="42" y="91" width="56" height="44" rx="21" fill="#1f7a68" />
            <rect x="53" y="102" width="34" height="4" rx="2" fill="#7ad7b4" opacity=".8" />
            <circle cx="70" cy="119" r="5" fill="#d9f4e8" />
          </g>
          <g className="coach-head">
            <line x1="70" y1="20" x2="70" y2="9" stroke="#1f7a68" strokeWidth="3" strokeLinecap="round" />
            <circle className="coach-antenna" cx="70" cy="7" r="5" fill="#f6c85f" />
            <rect x="27" y="19" width="86" height="69" rx="29" fill="#e9f7f1" stroke="#1f7a68" strokeWidth="3" />
            <rect x="38" y="31" width="64" height="43" rx="18" fill="#17324d" />
            <g className="coach-eyes">
              <circle cx="58" cy="48" r="5.5" fill="#7ad7b4" />
              <circle cx="82" cy="48" r="5.5" fill="#7ad7b4" />
              <circle cx="60" cy="46" r="1.7" fill="#ffffff" />
              <circle cx="84" cy="46" r="1.7" fill="#ffffff" />
            </g>
            <path className="coach-mouth" d="M61 62 Q70 69 79 62" fill="none" stroke="#7ad7b4" strokeWidth="3" strokeLinecap="round" />
            <circle cx="40" cy="68" r="4" fill="#f3b8b1" opacity=".8" />
            <circle cx="100" cy="68" r="4" fill="#f3b8b1" opacity=".8" />
          </g>
          <g className="coach-arm coach-arm-left">
            <path d="M43 105 C25 105 18 117 22 127" />
            <circle cx="23" cy="128" r="6.5" />
          </g>
        </g>
      </svg>
    </div>
  );
}
