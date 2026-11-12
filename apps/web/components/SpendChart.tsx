import type { DayPoint } from "@/lib/mockData";

/** Dependency-free stacked bar chart (SVG). Swap for a chart lib later if needed. */
export function SpendChart({ data }: { data: DayPoint[] }) {
  const W = 1000;
  const H = 260;
  const pad = 30;
  const max = Math.max(...data.map((d) => d.paidUsd + d.savedUsd)) * 1.1;
  const bw = (W - pad * 2) / data.length - 10;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }}>
      {data.map((d, i) => {
        const x = pad + i * ((W - pad * 2) / data.length);
        const hPaid = ((d.paidUsd / max) * (H - pad * 2)) | 0;
        const hSaved = ((d.savedUsd / max) * (H - pad * 2)) | 0;
        const yPaid = H - pad - hPaid;
        const ySaved = yPaid - hSaved;
        return (
          <g key={d.day}>
            <rect x={x} y={yPaid} width={bw} height={hPaid} fill="#58a6ff" rx={3} />
            <rect x={x} y={ySaved} width={bw} height={hSaved} fill="#3fb950" rx={3} opacity={0.85} />
            <text x={x + bw / 2} y={H - 8} fontSize={11} fill="#8b949e" textAnchor="middle">
              {d.day.slice(4)}
            </text>
          </g>
        );
      })}
      <g fontSize={12}>
        <rect x={pad} y={6} width={12} height={12} fill="#58a6ff" rx={2} />
        <text x={pad + 18} y={16} fill="#8b949e">paid</text>
        <rect x={pad + 70} y={6} width={12} height={12} fill="#3fb950" rx={2} />
        <text x={pad + 88} y={16} fill="#8b949e">saved</text>
      </g>
    </svg>
  );
}
