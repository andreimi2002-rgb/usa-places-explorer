"use client";

import { useState } from "react";
import { fmtMoney } from "../engine";
import type { Statement } from "../engine/types";

/** Validated categorical pair for the dark chart surface (#0f1d2b): blue (slot 1) and orange (slot 2). */
const SERIES = [
  { key: "net", label: "Net worth", color: "#338ced" },
  { key: "debt", label: "Total debt", color: "#e76624" },
] as const;

const W = 640;
const H = 220;
const PAD = { l: 56, r: 76, t: 12, b: 26 };

const short = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(a / 1e3)}k` : `${Math.round(a)}`;
  return `${n < 0 ? "−" : ""}$${s}`;
};
function niceTicks(lo: number, hi: number, n = 4) {
  const span = hi - lo || 1;
  const step = Math.pow(10, Math.floor(Math.log10(span / n)));
  const unit = [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => span / s <= n) ?? step * 10;
  const out = [];
  for (let v = Math.floor(lo / unit) * unit; ; v += unit) {
    out.push(v);
    if (v >= hi - 1e-9) break;
  }
  return out;
}

/** Net worth and total debt by age, one dollar axis. Hover shows a crosshair and the values for that year. */
export function MoneyChart({ statements }: { statements: Statement[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (statements.length < 2) return <p className="text-xs text-muted">The chart appears after your second year.</p>;
  const rows = statements.map((s) => ({ age: s.age, year: s.year, net: s.netWorth, debt: s.loans.student + s.loans.card + s.loans.car }));
  const lo = Math.min(0, ...rows.map((r) => Math.min(r.net, r.debt)));
  const hi = Math.max(1, ...rows.map((r) => Math.max(r.net, r.debt)));
  const ticks = niceTicks(lo, hi);
  const y0 = ticks[0]!;
  const y1 = ticks.at(-1)!;
  const x = (i: number) => PAD.l + (i / (rows.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b);
  const path = (k: "net" | "debt") => rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r[k]).toFixed(1)}`).join("");
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setHover(Math.max(0, Math.min(rows.length - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (rows.length - 1)))));
  };
  const h = hover !== null ? rows[hover]! : null;
  const last = rows.at(-1)!;
  const ageTicks = rows.filter((_, i) => i === 0 || i === rows.length - 1 || (rows.length > 8 && i % Math.ceil(rows.length / 6) === 0));
  return (
    <figure className="card p-4" data-testid="money-chart">
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-serif text-lg">Your money over time</span>
        <span className="flex gap-3 text-xs text-ink-soft">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} />{s.label}</span>
          ))}
        </span>
      </figcaption>
      <div className="relative mt-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none" role="img" aria-label={`Net worth ${short(last.net)} and total debt ${short(last.debt)} at age ${last.age}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#36505f" : "#1b3143"} strokeWidth={1} />
              <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#93a6b2">{short(t)}</text>
            </g>
          ))}
          {ageTicks.map((r) => {
            const i = rows.indexOf(r);
            return <text key={r.year} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#93a6b2">{r.age}</text>;
          })}
          {SERIES.map((s) => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {SERIES.map((s) => (
            <text key={`${s.key}-end`} x={x(rows.length - 1) + 6} y={y(last[s.key]) + 4} fontSize="11" fill="#c9d3d6">{short(last[s.key])}</text>
          ))}
          {h && hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="#93a6b2" strokeWidth={1} strokeDasharray="3 3" />
              {SERIES.map((s) => <circle key={s.key} cx={x(hover)} cy={y(h[s.key])} r={4} fill={s.color} stroke="#0f1d2b" strokeWidth={2} />)}
            </g>
          )}
        </svg>
        {h && hover !== null && (
          <div className="pointer-events-none absolute top-0 rounded-md border border-line bg-navy-900 px-2 py-1 text-xs shadow" style={{ left: `${Math.min(70, (x(hover) / W) * 100)}%` }}>
            <p className="font-semibold">Age {h.age} · {h.year}</p>
            {SERIES.map((s) => <p key={s.key} className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}: {fmtMoney(h[s.key])}</p>)}
          </div>
        )}
      </div>
      <p className="mt-1 text-[11px] text-muted">Age on the horizontal axis; dollars of each year (not adjusted for inflation). Exact numbers: the yearly statements below.</p>
    </figure>
  );
}
