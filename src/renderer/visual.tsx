export function Mark() {
  return (
    <svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden>
      <rect width="40" height="40" rx="11" fill="var(--solid)" />
      <path d="M19 15Q11 16 10 9Q18 8 19 15" fill="#d7edad" />
      <path d="M21 15Q21 6 31 6Q30 15 21 15" fill="#a5ea95" />
      <path
        d="M8 17h24M9 20l2 9q.5 2 3 2h12q2 0 2.6-2L31 20Z"
        stroke="#fff8ea"
        fill="#fff8ea"
        strokeLinecap="round"
        strokeWidth="2.6"
      />
      <path d="M15 22l.8 6M20 22v6M25 22l-.8 6" stroke="var(--solid)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

// One scalable spot illustration. Keep the scene clear of the search field in small windows.
export function Landscape() {
  return (
    <svg viewBox="0 0 300 204" className="hills" aria-hidden fill="none">
      <defs>
        <clipPath id="arch">
          <path d="M71 144V87a78 78 0 0 1 156 0v57Z" />
        </clipPath>
        <linearGradient id="daylight" x2="0" y2="1">
          <stop stopColor="#b9dfd1" />
          <stop offset="1" stopColor="#f9f4ce" />
        </linearGradient>
        <linearGradient id="willow" x2="0.2" y2="1">
          <stop stopColor="#f5ba60" />
          <stop offset="1" stopColor="#d08039" />
        </linearGradient>
        <clipPath id="weave">
          <path d="m113 137 13 42q2 7 14 7h72q11 0 14-7l11-42Z" />
        </clipPath>
      </defs>
      <path d="M63 146V88a86 86 0 0 1 172 0v58Z" fill="#78bba3" />
      <g clipPath="url(#arch)">
        <path fill="url(#daylight)" d="M69 5h160v140H69z" />
        <circle cx="128" cy="53" r="20" fill="#ffcc6f" />
        <g fill="#fff9e8">
          <path d="M67 64q4-11 14-8 10-17 25-2 17-1 18 10Z" />
          <path d="M159 46q7-13 16-8 11-16 23 0 12-2 17 8Z" />
        </g>
        <path d="M67 110q23-38 56-25 38 8 58-8 30-24 57-2v75H67Z" fill="#95bf8f" />
        <path d="M63 125q21-27 85-27t99-26v77H63Z" fill="#649f80" />
        <path d="M146 145q20-31 83-40v45Z" fill="#397f6b" />
        <path d="M71 111h157M149 0v140M65 71h170" stroke="#fff5de" strokeWidth="5" />
        <path
          d="M176 62q5-5 10 0 2-6 8-6M162 51q3-2 6 1 2-3 5-3"
          stroke="#45776c"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </g>
      <rect x="51" y="143" width="196" height="8" rx="3" fill="#c99566" />
      <ellipse cx="151" cy="183" rx="139" ry="10" fill="#0d6553" opacity=".14" />
      <g strokeLinejoin="round" strokeLinecap="round">
        <path d="M123 136Q121 73 176 72Q231 72 230 142" stroke="#8c5026" strokeWidth="9" />
        <path d="M123 136Q121 73 176 72Q231 72 230 142" stroke="#ecad58" strokeWidth="5" />
        <g transform="rotate(-12 150 114)">
          <rect x="111" y="78" width="63" height="74" rx="5" fill="#114d45" />
          <rect x="114" y="78" width="57" height="70" rx="3" fill="#fff9e9" />
          <rect x="109" y="82" width="61" height="71" rx="3" fill="#17816c" />
          <path d="M117 83v61" stroke="#08574b" strokeWidth="2" />
          <rect x="126" y="94" width="33" height="17" rx="2" fill="#ffedca" />
          <path d="M132 100h21m-21 5h14" stroke="#aa6752" strokeWidth="1.6" />
        </g>
        <g transform="rotate(12 189 102)">
          <path d="M180 146V80l5-13 5 13v66" fill="#e18d3f" />
          <path d="m180 80 5-13 5 13" fill="#ffe9bb" />
          <path d="m183 72 2-5 2 5" fill="#473a33" />
          <path d="M183 82v50" stroke="#ffc965" strokeWidth="3" />
          <rect x="196" y="76" width="9" height="68" rx="3" fill="#275f57" />
          <path d="M196 85h9" stroke="#fce1a8" strokeWidth="4" />
        </g>
        <path d="M220 136q-13-37-6-56c18 10 18 31 6 56Z" fill="#307e5a" />
        <path d="M220 137q5-46 39-52-3 34-39 52Z" fill="#88ab54" />
        <path d="M219 140q17-32 47-22-10 18-47 22Z" fill="#467d44" />
        <path d="m221 134 25-33m-24 32 28-9" stroke="#fff5c9" opacity=".74" strokeWidth="1.7" />
        <circle cx="156" cy="130" r="21" fill="#eb853c" />
        <circle cx="193" cy="127" r="23" fill="#d74739" />
        <path d="m191 110-11-8 13 3 4-8 2 8 12 1-11 5 2 7-8-6-10 5Z" fill="#307a50" />
        <path d="M178 120q1-4 6-5" stroke="#ffab89" strokeWidth="4" />
        <g clipPath="url(#weave)">
          <rect x="109" y="135" width="130" height="54" fill="url(#willow)" />
          {[120, 135, 151, 168, 185, 202, 219, 233].map((x) => (
            <path key={x} d={'M' + x + ' 138l' + (176 - x) * 0.22 + ' 50'} stroke="#ac642c" strokeWidth="4" />
          ))}
          {[146, 157, 168, 179].map((y) => (
            <path
              key={y}
              d={'M110 ' + y + 'q67 6 132 0'}
              stroke="#ffd285"
              strokeWidth="5"
              strokeDasharray="14 3"
            />
          ))}
          <path d="M119 139q3 34 30 49h-35Z" fill="#ad5932" opacity=".45" />
        </g>
        <rect x="107" y="131" width="135" height="11" rx="5.5" fill="#b16a35" />
        <rect x="108" y="131" width="133" height="7" rx="3.5" fill="#f5bb69" />
        <path d="m134 132 3 10m-9-10 3 10m82-10-3 10m10-10-3 10" stroke="#965627" strokeWidth="3" />
        <path d="M36 164h87v18H36a9 9 0 0 1 0-18" fill="#244e58" />
        <path d="M39 167h82v12H39a6 6 0 0 1 0-12" fill="#fff0d3" />
        <path d="M102 168v18l6-4 6 4v-18" fill="#e79c49" />
        <path d="M41 148h87v16H41a8 8 0 0 1 0-16" fill="#276f65" />
        <path d="M45 151h80v10H45a5 5 0 0 1 0-10" fill="#fff5de" />
        <path d="M70 111q-21-21-32-9 0 18 32 14-27 9-28 24 21 0 31-19 3-29 24-29 5 16-24 25" fill="#518853" />
        <path d="M71 126q3-30-15-44 22 1 20 32" fill="#80a747" />
        <path d="M55 117h35l-5 25q-1 6-13 6t-13-6Z" fill="#be6140" />
        <rect x="51" y="116" width="43" height="7" rx="3" fill="#e48752" />
        <path d="M58 129q8 5 14 0t15 0" stroke="#ffe0a6" strokeWidth="2" />
        <path d="M243 154h13a9 9 0 0 1 0 18h-7" stroke="#28766b" strokeWidth="5" />
        <path d="M220 151h34v22q0 10-17 10t-17-10Z" fill="#388776" />
        <ellipse cx="237" cy="151" rx="17" ry="3.4" fill="#fff9e8" />
        <ellipse cx="237" cy="151.6" rx="14" ry="2" fill="#874b32" />
        <path d="M227 158v12" stroke="#9fd5b6" strokeWidth="3" />
      </g>
    </svg>
  )
}
export function RadarArt() {
  return (
    <svg className="radar-mark" width="128" height="119" viewBox="0 0 144 134" fill="none" aria-hidden>
      <defs>
        <linearGradient id="beam" x1="0" x2="1" y1="1" y2="0">
          <stop stopColor="var(--ok)" stopOpacity=".48" />
          <stop offset="1" stopColor="var(--ok)" stopOpacity=".02" />
        </linearGradient>
      </defs>
      <circle cx="72" cy="67" r="54" fill="var(--ok-soft)" />
      {[18, 33, 48, 61].map((r) => (
        <circle
          key={r}
          cx="72"
          cy="67"
          r={r}
          stroke="var(--ok)"
          opacity=".24"
          strokeDasharray={r === 61 ? '3 5' : ''}
        />
      ))}
      <path d="M72 13v108M18 67h108" stroke="var(--ok)" opacity=".16" />
      <path d="M72 67L61 20A48 48 0 0 1 114 43Z" fill="url(#beam)" />
      <path d="M72 67l42-24" stroke="var(--ok)" strokeWidth="2" strokeLinecap="round" />
      {[
        [72, 67],
        [46, 85],
        [90, 36],
        [107, 83],
      ].map(([x, y], i) => (
        <circle key={x} cx={x} cy={y} r={i === 0 ? 5 : 3.5} fill={i === 2 ? '#e7a749' : 'var(--ok)'} />
      ))}
    </svg>
  )
}
