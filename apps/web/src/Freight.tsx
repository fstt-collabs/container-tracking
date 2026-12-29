export function Freight() {
  return <svg viewBox="0 0 156 92" className="freight" aria-hidden="true">
    <defs>
      <linearGradient id="wall" x2="0" y2="1">
        <stop stopColor="#467bff"/><stop offset="1" stopColor="#1349cd"/>
      </linearGradient>
      <pattern id="ribs" width="7" height="48" patternUnits="userSpaceOnUse">
        <path d="M1 2h4v44H1Z" fill="#153bad" opacity=".56"/>
        <path d="M5 2v44" stroke="#78a5ff" strokeWidth=".85"/>
      </pattern>
    </defs>
    <path fill="#122e6c" opacity=".18" d="m7 64 100-20 44 20-104 23Z" style={{filter:'blur(3px)'}}/>
    <path fill="#81abff" d="M7 21 105 4l43 13-99 19Z"/>
    {Array.from({length: 14}, (_, i) => <path key={i} d={`M${12+i*7} ${21-i*1.22}l36 12`} stroke="#5786ea" strokeWidth="2"/>)}
    <g transform="translate(49 35) skewY(-10.3)">
      <path d="M0 0h99v48H0Z" fill="url(#wall)"/>
      <path d="M1 1h97v46H1Z" fill="url(#ribs)" stroke="#143695" strokeWidth="1.8"/>
      <path d="M0 1h99M0 46h99" stroke="#6696ff"/>
      <path d="M78 6h14v6H78Z" fill="#fbfcff"/>
      <path d="M79 8h12m-12 2h7" stroke="#4163b4"/>
      <path d="M4 45h7m74 0h9" stroke="#0a2464" strokeWidth="2"/>
    </g>
    <g transform="translate(7 21) skewY(18.4)">
      <path d="M0 0h42v48H0Z" fill="#103591"/>
      <path d="M2 2h18v44H2Zm20 0h18v44H22Z" stroke="#5072c9" fill="#1748b4"/>
      {[6,16,26,36].map(x => <path key={x} d={`M${x} 2v44m-2-17h5`} stroke="#c0d4fa" strokeWidth="1.4"/>)}
      <path d="M3 12h16M23 12h16M3 36h16M23 36h16" stroke="#0c2e81" strokeWidth="2"/>
      <rect x="28" y="16" width="6" height="5" fill="#f5bc39"/>
    </g>
  </svg>
}
