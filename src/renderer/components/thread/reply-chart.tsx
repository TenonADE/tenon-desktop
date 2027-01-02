import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { chartTokens } from "@/lib/artifact-theme";
import type { ReplyData } from "@/lib/reply-card";

const colors = chartTokens.map(token => `var(--tn-${token})`);
const height = 160;

// 零线两侧共用刻度间距，全空或全零时也保留坐标轴。
function scale(values: ReplyData["values"]) {
  const numbers = values.flat().filter(n => n !== null);
  const min = Math.min(0, ...numbers);
  const max = Math.max(0, ...numbers);
  const target = (max - min || 1) / 4;
  const base = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => n * base).find(n => n >= target)!;
  const bottom = Math.floor(min / step);
  const top = Math.ceil(max / step) || (bottom ? 0 : 4);
  const y = (n: number) => (top - n / step) / (top - bottom) * height;
  const ticks = Array.from({ length: top - bottom + 1 }, (_, i) => (top - i) * step);
  return { ticks, y };
}

export function ReplyChart({ title, header, values, rows, line, unit }: ReplyData) {
  const t = useT();
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const [hover, setActive] = useState<number>();
  const active = hover === undefined ? undefined : Math.min(hover, rows.length - 1);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry!.contentRect.width)));
    observer.observe(plot.current!);
    return () => observer.disconnect();
  }, []);
  const series = header.slice(1);
  const { ticks, y } = scale(values);
  const slot = width / rows.length;
  const x = (i: number) => slot * (i + 0.5);
  const bar = Math.min(36, slot * 0.76 / series.length);
  const stride = Math.max(1, Math.ceil(54 / slot));
  const labelWidth = Math.min(width, stride === 1 ? slot : stride * slot * 0.65, 112);
  const current = active ?? 0;
  const point = rows[current]!;
  const value = (j: number) => point[j + 1] || "—";

  return (
    <div className="px-3 pt-2 pb-3 text-meta text-fg-muted">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {series.map((name, j) => (
          <span key={j} className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: colors[j] }} />{name}
          </span>
        ))}
        {unit && <span className="ml-auto">{unit}</span>}
      </div>
      <div className="mt-4 mb-6 flex gap-2">
        <div className="flex flex-col justify-between text-right" aria-hidden>
          {ticks.map(n => <div key={n} className="h-0"><span className="block -translate-y-1/2">{+n.toPrecision(4)}</span></div>)}
        </div>
        <div ref={plot} role="slider" tabIndex={0} aria-label={title || t("reply.chart")}
          aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={current + 1}
          aria-valuetext={[point[0], ...series.map((name, j) => name + " " + value(j)), unit].join(" ")}
          className="relative min-w-0 flex-1 cursor-crosshair"
          onMouseMove={event => setActive(Math.max(0, Math.min(rows.length - 1, Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left) / slot))))}
          onMouseLeave={event => { if (!event.currentTarget.matches(":focus-visible")) setActive(undefined); }}
          onFocus={() => setActive(current)} onBlur={() => setActive(undefined)}
          onKeyDown={event => {
            const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
            if (!delta) return;
            event.preventDefault();
            setActive(Math.max(0, Math.min(rows.length - 1, current + delta)));
          }}>
          <svg aria-hidden width="100%" height={height} className="overflow-visible">
            {ticks.map(n => <line key={n} x2={width} y1={y(n)} y2={y(n)} stroke={n ? "var(--tn-border-default)" : "var(--tn-border-strong)"} />)}
            {series.map((_, j) => (
              <g key={j} fill={colors[j]}>
                {values.map((row, i) => {
                  const n = row[j];
                  if (n == null) return null;
                  if (!line) return <rect key={i} x={x(i) + (j - series.length / 2) * bar} width={bar * 0.9}
                    y={Math.min(y(n), y(0))} height={Math.abs(y(n) - y(0))} rx={Math.min(2, bar / 5)} />;
                  const prev = values[i - 1]?.[j];
                  return (
                    <g key={i}>
                      {prev != null && <line x1={x(i - 1)} y1={y(prev)} x2={x(i)} y2={y(n)} stroke={colors[j]} strokeWidth={2} />}
                      <circle cx={x(i)} cy={y(n)} r={active === i ? 4 : 2.5} />
                    </g>
                  );
                })}
              </g>
            ))}
            {active !== undefined && <line x1={x(active)} x2={x(active)} y2={height} stroke="currentColor" strokeDasharray="3 3" />}
          </svg>
          {rows.map(([label], i) => i % stride === 0 && (
            <span aria-hidden key={i} className="absolute mt-1.5 truncate px-0.5 text-center"
              style={{ width: labelWidth, left: Math.max(0, Math.min(width - labelWidth, x(i) - labelWidth / 2)) }}>{label}</span>
          ))}
          {active !== undefined && (
            <div className="pointer-events-none absolute top-1 z-10 max-w-full rounded-md bg-tooltip px-2 py-1 text-fg-tooltip shadow-md"
              style={x(active) < width / 2 ? { left: x(active) + 6 } : { right: width - x(active) + 6 }}>
              <div className="font-medium">{point[0]} {unit}</div>
              {series.map((name, j) => <div key={j} className="flex justify-between gap-3"><span>{name}</span><span>{value(j)}</span></div>)}
            </div>
          )}
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>{title || t("reply.chart")} {unit}</caption>
          <thead><tr>{header.map((cell, i) => <th key={i}>{cell}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
