// 用量明细：对话占用、缓存、token、费用、最近的请求和额度。Agent 没有报告的数据不显示。
import type { QuotaWindow, UsageRecord } from "@tenonade/protocol";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { formatTime, quotaText, quotaTone } from "@/lib/runtime-status";
import { elapsedText } from "@/lib/steps";
import { compact, costLabel, formatCost, freshInput, KEPT_REQUESTS, totalOf } from "@/lib/usage";
import { capitalize, useApp, useSlice } from "@/state/store";
import { canRefreshContext, refreshBlocked, refreshContext, useRecords, useUsageState } from "@/state/usage";
import { Injected } from "./injected";
import { Bar, percent, useUsage } from "./usage";

/** 图里最多画这么多次请求。 */
const SHOWN = 24;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="not-first:mt-4"><h3 className="mb-1 font-medium text-fg">{title}</h3>{children}</section>;
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mt-1.5 flex justify-between gap-3"><span className="min-w-0 text-fg-muted">{label}</span><span className="shrink-0 tabular-nums">{children}</span></div>;
}

/** 总管的手动整理入口。不能整理时说明原因。 */
export function RefreshAction({ id, label }: { id: string; label?: string }) {
  const t = useT();
  const blocked = useApp((state) => refreshBlocked(state, id));
  const busy = useUsageState((state) => !!state.refreshing[id]);
  return (
    <span className="flex min-w-0 items-center gap-2">
      {blocked && !busy && <span className="min-w-0 text-fg-muted">{blocked}</span>}
      <Button size="sm" disabled={!!blocked || busy} onClick={() => void refreshContext(id)}>
        {busy && <Spinner />}{busy ? t("context.refreshing") : label ?? t("context.refresh")}
      </Button>
    </span>
  );
}

function CacheExpiry({ at }: { at: number }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Line label={t("usage.cache")}>{at > now ? t("usage.cacheLeft", { time: elapsedText(at - now) }) : t("usage.cacheExpired")}</Line>;
}

function Context({ id }: { id: string }) {
  const t = useT();
  const { context, full } = useUsage(id);
  const usage = useSlice(id, (slice) => slice.usage);
  const superAgent = useApp((state) => canRefreshContext(state, id));
  const allowed = useUsageState((state) => state.context[id]?.canRefresh);
  const { cacheTtlSeconds: ttl, lastRequestAt: last } = usage ?? {};
  const cache = ttl !== undefined && last !== undefined ? last + ttl * 1000 : undefined;
  const refresh = superAgent && allowed;
  if (!context && cache === undefined && !refresh) return null;
  return (
    <Section title={t("usage.context")}>
      {context && full !== undefined && (
        <>
          <div className="flex justify-between text-fg-muted tabular-nums">
            <span>{compact(context.used)} / {compact(context.limit)}</span><span>{percent(full)}</span>
          </div>
          <Bar ratio={full} className="mt-1.5" />
          {usage?.context?.map(({ name, tokens }) => <Line key={name} label={name}>{compact(tokens)}</Line>)}
        </>
      )}
      {cache !== undefined && <CacheExpiry at={cache} />}
      {refresh && (
        <div className="mt-2.5">
          <p className="mb-2 text-fg-muted">{t("context.hint")}</p>
          <RefreshAction id={id} />
        </div>
      )}
    </Section>
  );
}

function Tokens({ id, records }: { id: string; records: UsageRecord[] }) {
  const t = useT();
  const turnId = useSlice(id, (slice) => slice.latestTurn?.id);
  const cost = useSlice(id, (slice) => slice.usage?.costUsd);
  const { harness } = useUsage(id);
  const costKey = useSlice(id, (slice) => costLabel(harness, slice.items)) ?? "usage.cost";
  const total = totalOf(records);
  const turn = totalOf(records.filter((record) => record.turnId === turnId));
  if (!total && cost === undefined) return null;
  const row = (label: string, all: number | undefined, latest: number | undefined, format: (n: number) => string) => all !== undefined && (
    <tr>
      <th scope="row" className="py-0.5 text-left font-normal text-fg-muted">{label}</th>
      {turn && <td className="text-right">{latest !== undefined && format(latest)}</td>}
      <td className="text-right">{format(all)}</td>
    </tr>
  );
  return (
    <Section title={t("usage.tokens")}>
      {total && (
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-fg-subtle [&>th]:text-right [&>th]:font-normal">
              <td />{turn && <th scope="col">{t("usage.turn")}</th>}<th scope="col">{t("usage.task")}</th>
            </tr>
          </thead>
          <tbody>
            {row(t("usage.input"), total.input, turn?.input, compact)}
            {row(t("usage.cached"), total.cached, turn?.cached, compact)}
            {row(t("usage.output"), total.output, turn?.output, compact)}
            {row(t("usage.hitRate"), total.hitRate, turn?.hitRate, percent)}
          </tbody>
        </table>
      )}
      {cost !== undefined && <Line label={t(costKey)}>{formatCost(cost)}</Line>}
      {total?.partialOutput && total.output !== undefined && <p className="mt-1.5 text-fg-subtle">{t("usage.partialOutput")}</p>}
      {records.length >= KEPT_REQUESTS && <p className="mt-1.5 text-fg-subtle">{t("usage.kept", { count: KEPT_REQUESTS })}</p>}
    </Section>
  );
}

/** 从下往上：缓存命中、输入、输出。蓝和绿在色盲模拟下仍分得开，缓存用灰色退到后面。 */
const SERIES = [
  { key: "usage.cached", color: "bg-fg-disabled", value: ({ request }: UsageRecord) => request.cacheReadTokens },
  { key: "usage.input", color: "bg-status-running", value: ({ request }: UsageRecord) => freshInput(request) },
  { key: "usage.output", color: "bg-status-success", value: ({ request }: UsageRecord) => request.outputTokens },
] as const;

/** 最近的请求，从旧到新。悬停或用方向键逐条看，下面一行说明选中的那条，默认是最新一条。 */
function Requests({ records }: { records: UsageRecord[] }) {
  const t = useT();
  const [picked, setPicked] = useState<number>();
  const shown = records.slice(0, SHOWN).toReversed();
  const at = Math.min(picked ?? Infinity, shown.length - 1);
  const current = shown[at];
  if (!current) return null;
  const size = (record: UsageRecord) => SERIES.reduce((sum, { value }) => sum + (value(record) ?? 0), 0);
  const highest = Math.max(...shown.map(size));
  const { request } = current;
  const source = [formatTime(request.at), request.model, request.subagent && t("usage.subagent"),
    request.calls && t("usage.calls", { count: request.calls })].filter(Boolean).join(" · ");
  const series = SERIES.filter(({ value }) => shown.some((record) => value(record) !== undefined));
  const values = series.flatMap(({ key, value }) => {
    const tokens = value(current);
    return tokens === undefined ? [] : [`${t(key)} ${compact(tokens)}`];
  });
  const move = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(shown.length - 1, at + step)));
  };
  return (
    <Section title={t("usage.requests")}>
      <div
        role="slider" tabIndex={0} aria-label={t("usage.requests")} aria-valuemin={1} aria-valuemax={shown.length} aria-valuenow={at + 1}
        aria-valuetext={[source, ...values].join(" · ")} onKeyDown={move} onMouseLeave={() => setPicked(undefined)}
        className="mt-1.5 flex h-16 items-stretch rounded-sm border-b border-line-strong outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {shown.map((record, index) => (
          <div key={index} data-request onMouseEnter={() => setPicked(index)}
            className={cn("flex max-w-6 flex-1 flex-col-reverse gap-px rounded-t-sm px-px", index === at && "bg-selected")}>
            {SERIES.map(({ key, color, value }) => {
              const tokens = value(record);
              return !!tokens && <span key={key} className={cn("min-h-0.5 shrink-0 last:rounded-t-[2px]", color)} style={{ height: `${tokens / highest * 90}%` }} />;
            })}
          </div>
        ))}
      </div>
      <div className="mt-1.5 truncate text-fg-muted" title={source}>{source}</div>
      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
        {series.map(({ key, color, value }) => (
          <span key={key} className={cn("flex items-center gap-1.5", value(current) === undefined && "text-fg-subtle")}>
            <span aria-hidden className={cn("size-2 rounded-[2px]", color)} />{t(key)}{value(current) !== undefined && ` ${compact(value(current)!)}`}
          </span>
        ))}
      </div>
    </Section>
  );
}

function Window({ window }: { window: QuotaWindow }) {
  const t = useT();
  const { usedRatio: ratio } = window;
  return (
    <div className="mt-2">
      <div className="flex justify-between gap-3 tabular-nums">
        <span>{window.label}</span>
        <span className={ratio !== undefined ? cn("font-medium", quotaTone(ratio)) : "text-fg-muted"}>{quotaText(window)}</span>
      </div>
      {ratio !== undefined && <Bar ratio={ratio} className="mt-1" />}
      <div className="mt-0.5 text-meta text-fg-subtle">{t("usage.updatedAt", { time: formatTime(window.updatedAt) })}</div>
    </div>
  );
}

export function UsageDetails({ id }: { id: string }) {
  const t = useT();
  const { harness, windows } = useUsage(id);
  const records = useRecords(id);
  return (
    <>
      <Context id={id} />
      <Injected id={id} className="mt-2.5" />
      <Tokens id={id} records={records} />
      <Requests records={records} />
      {!!windows?.length && (
        <Section title={t("usage.quotaOf", { name: capitalize(harness ?? "") })}>
          {windows.map((window) => <Window key={window.id} window={window} />)}
        </Section>
      )}
    </>
  );
}
