import { useState } from 'react';

// Small, dependency-free charts for the admin dashboard. Each chart shows one
// series in one colour (so no legend box: the card title names it), thin
// marks with 4px rounded data-ends, a hairline baseline, a hover tooltip, and
// a table view with every value.

const SERIES = '#2f7a3e'; // validated against the white surface (chroma and 3:1 contrast)
const GRID = '#e5dcc8';

const compact = (n) => (n >= 10000 ? `${Math.round(n / 1000)}K` : n.toLocaleString('en-GB'));

// A clean axis top and step for values up to `max` (about 4 ticks).
function niceScale(max) {
    if (max <= 0) return { top: 4, step: 1 };
    const rough = max / 4;
    const mag = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough);
    const roundedStep = Number.isInteger(max) && step < 1 ? 1 : step;
    return { top: Math.ceil(max / roundedStep) * roundedStep, step: roundedStep };
}

// Column with a rounded top and a square base.
function columnPath(x, y, w, h) {
    if (h <= 0) return '';
    const r = Math.min(4, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

const shortDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export function ColumnChart({ data, valueKey, valueLabel, format = compact, summary }) {
    const [hover, setHover] = useState(null);
    const W = 560;
    const H = 200;
    const m = { top: 12, right: 8, bottom: 24, left: 40 };
    const plotW = W - m.left - m.right;
    const plotH = H - m.top - m.bottom;
    const values = data.map((d) => d[valueKey]);
    const { top, step } = niceScale(Math.max(...values, 0));
    const band = plotW / data.length;
    const barW = Math.max(2, Math.min(24, band - 2)); // 2px surface gap between neighbours
    const y = (v) => m.top + plotH - (v / top) * plotH;
    const ticks = [];
    for (let t = 0; t <= top + 1e-9; t += step) ticks.push(Number(t.toFixed(3)));
    const labelIdx = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
    const total = values.reduce((a, b) => a + b, 0);

    return (
        <div className="chart-card">
            <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img"
                aria-label={summary ?? `${valueLabel} per day: ${format(total)} in total over ${data.length} days`}
                onMouseLeave={() => setHover(null)}>
                {ticks.map((t) => (
                    <g key={t}>
                        <line x1={m.left} x2={W - m.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
                        <text x={m.left - 6} y={y(t) + 4} textAnchor="end">{format(t)}</text>
                    </g>
                ))}
                {data.map((d, i) => {
                    const v = d[valueKey];
                    const x = m.left + i * band + (band - barW) / 2;
                    return (
                        <g key={d.date}>
                            <path d={columnPath(x, y(v), barW, y(0) - y(v))} fill={SERIES} opacity={hover === null || hover === i ? 1 : 0.55} />
                            {/* Hit target: the whole column slot, bigger than the mark. */}
                            <rect x={m.left + i * band} y={m.top} width={band} height={plotH} fill="transparent"
                                onMouseEnter={() => setHover(i)} />
                        </g>
                    );
                })}
                {labelIdx.map((i) => (
                    <text key={i} x={m.left + i * band + band / 2} y={H - 6}
                        textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}>
                        {shortDate(data[i].date)}
                    </text>
                ))}
            </svg>
            {hover !== null && (
                <div className="chart-tooltip" style={{
                    left: `${((m.left + hover * band + band / 2) / W) * 100}%`,
                    top: `${(y(data[hover][valueKey]) / H) * 100}%`,
                }}>
                    <strong>{format(data[hover][valueKey])}</strong>
                    {valueLabel} · {shortDate(data[hover].date)}
                </div>
            )}
            <details className="chart-table">
                <summary>Show as table</summary>
                <table className="data-table">
                    <thead><tr><th scope="col">Date</th><th scope="col">{valueLabel}</th></tr></thead>
                    <tbody>
                        {data.map((d) => (
                            <tr key={d.date}><td>{shortDate(d.date)}</td><td>{format(d[valueKey])}</td></tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </div>
    );
}

// Horizontal bars for a handful of categories: name, bar, value at the tip.
export function BarList({ rows, emptyText = 'Nothing yet.', format = (n) => n.toLocaleString('en-GB') }) {
    const max = Math.max(...rows.map((r) => r.value), 0);
    if (!rows.length || max === 0) return <p className="empty-state">{emptyText}</p>;
    return (
        <ul className="hbar-list">
            {rows.map((r) => (
                <li key={r.label} className="hbar-row" title={`${r.label}: ${format(r.value)}`}>
                    <span>{r.label}</span>
                    <span className="hbar-track">
                        <span className="hbar-fill" style={{ width: `calc(${(r.value / max) * 100}% - 2.5rem)` }} />
                        <span className="hbar-value">{format(r.value)}</span>
                    </span>
                </li>
            ))}
        </ul>
    );
}
