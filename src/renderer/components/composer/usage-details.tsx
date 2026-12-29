// 用量明细：先给上下文和额度的结论，再是 token 合计和最近的请求。Agent 没有报告的数据不显示。
import type { UsageRecord } from "@tenonade/protocol";
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { hasMessage, intlLocale, t as translate, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { formatTime, quotaLabel, quotaText, quotaTone } from "@/lib/runtime-status";
import { elapsedText } from "@/lib/steps";
import { compact, costLabel, formatCost, freshInput, KEPT_REQUESTS, requestSpeed, totalOf } from "@/lib/usage";
import { canOpenRequests, openRequests } from "@/state/panels";
import { capitalize, useApp, useSlice } from "@/state/store";
import { canRefreshContext, refreshBlocked, refreshContext, useRecords, useUsageState } from "@/state/usage";
import { Disclosure, Injected } from "./injected";
import { Bar, formatSpeed, percent, tone, useUsage } from "./usage";

/** 图里最多画这么多次请求。 */
const SHOWN = 24;

/** aside 放在标题右侧。inline 表示标题写在内容里，不另占一行。 */
function Section({ title, aside, inline, children }: { title: string; aside?: ReactNode; inline?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-line-subtle not-first:mt-3 not-first:border-t not-first:pt-3">
      {!inline && <div className="mb-1 flex items-center justify-between gap-3"><h3 className="font-medium text-fg">{title}</h3>{aside}</div>}
      {children}
    </section>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mt-1 flex justify-between gap-3"><span className="min-w-0 text-fg-muted">{label}</span><span className="shrink-0 tabular-nums">{children}</span></div>;
}

function RefreshButton({ id, label, ...props }: ButtonProps & { id: string; label?: string }) {
  const t = useT();
  const blocked = useApp((state) => !!refreshBlocked(state, id));
  const busy = useUsageState((state) => !!state.refreshing[id]);
  return (
    <Button {...props} size="sm" disabled={blocked || busy} onClick={() => void refreshContext(id)}>
      {busy && <Spinner />}{busy ? t("context.refreshing") : label ?? t("context.refresh")}
    </Button>
  );
}

/** 不能整理的原因。正在整理时不写。 */
function RefreshBlocked({ id, className }: { id: string; className?: string }) {
  const blocked = useApp((state) => refreshBlocked(state, id));
  const busy = useUsageState((state) => !!state.refreshing[id]);
  return blocked && !busy && <span className={cn("min-w-0 text-fg-muted", className)}>{blocked}</span>;
}

/** 总管的手动整理入口。不能整理时说明原因。 */
export function RefreshAction({ id, label }: { id: string; label?: string }) {
  return <span className="flex min-w-0 items-center gap-2"><RefreshBlocked id={id} /><RefreshButton id={id} label={label} /></span>;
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

/** Claude 返回的分类名是英文，不认识的保留原文。 */
function partName(name: string): string {
  const key = `usage.part.${name}`;
  return hasMessage(key) ? translate(key) : name;
}

function Context({ id }: { id: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { context, full } = useUsage(id);
  const usage = useSlice(id, (slice) => slice.usage);
  const superAgent = useApp((state) => canRefreshContext(state, id));
  const allowed = useUsageState((state) => state.context[id]?.canRefresh);
  const { cacheTtlSeconds: ttl, lastRequestAt: last } = usage ?? {};
  const refresh = superAgent && allowed;
  return (
    <Section title={t("usage.context")}>
      <div className="flex items-center justify-between gap-3">
        {context && full !== undefined && (
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className={cn("text-page text-fg", tone(full))}>{percent(full)}</span>
            <span className="text-fg-muted">{compact(context.used)} / {compact(context.limit)}</span>
          </div>
        )}
        {refresh && <Tooltip content={t("context.hint")}><RefreshButton id={id} aria-description={t("context.hint")} /></Tooltip>}
      </div>
      {full !== undefined && <Bar ratio={full} className="mt-1" />}
      {refresh && <RefreshBlocked id={id} className="mt-2 block" />}
      <div className="mt-2">
        <Disclosure open={open} onToggle={() => setOpen(!open)}>{t("usage.details")}</Disclosure>
        {open && (
          <div className="pl-4">
            {usage?.context?.map(({ name, tokens }) => <Line key={name} label={partName(name)}>{compact(tokens)}</Line>)}
            {ttl !== undefined && last !== undefined && <CacheExpiry at={last + ttl * 1000} />}
            <Injected id={id} className="mt-1" />
          </div>
        )}
      </div>
    </Section>
  );
}

function Quota({ id }: { id: string }) {
  const t = useT();
  const { harness, windows } = useUsage(id);
  if (!windows?.length) return null;
  const updatedAt = Math.min(...windows.map((window) => window.updatedAt));
  return (
    <Section title={t("usage.quotaOf", { name: capitalize(harness ?? "") })}
      aside={<span className="shrink-0 text-fg-subtle tabular-nums">{t("usage.updatedAt", { time: formatTime(updatedAt) })}</span>}>
      <ul className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-2 gap-y-1 tabular-nums">
        {windows.map((window) => {
          const { usedRatio: ratio, resetsAt } = window;
          const label = quotaLabel(window.label);
          const pool = Math.max(0, label.lastIndexOf(" · "));
          return (
            <li key={window.id} title={`${label} · ${quotaText(window)}`} className="col-span-full grid grid-cols-subgrid items-center">
              {/* 放不下时先缩短额度池，留住后面的时段，同一个池的几段才分得开。 */}
              <span className="flex whitespace-pre *:overflow-hidden *:text-ellipsis">
                {pool > 0 && <span className="min-w-4 shrink-999">{label.slice(0, pool)}</span>}<span>{label.slice(pool)}</span>
              </span>
              {ratio === undefined ? <span className="col-span-3 text-right text-fg-muted">{quotaText(window)}</span> : (
                <>
                  <Bar ratio={ratio} className="w-8" />
                  <span className={cn("text-right font-medium", quotaTone(ratio))}>{percent(ratio)}</span>
                  <span className="text-right text-fg-subtle">{resetsAt !== undefined && t("quota.resetsAt", { time: formatTime(resetsAt) })}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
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
  if (!total && cost === undefined) return null;
  const turn = totalOf(records.filter((record) => record.turnId === turnId));
  const columns = ([["input", "usage.input", compact], ["output", "usage.output", compact], ["hitRate", "usage.cached", percent], ["speed", "usage.speedUnit", formatSpeed]] as const)
    .filter(([key]) => total?.[key] !== undefined);
  return (
    <Section title={t("usage.tokens")} inline>
      {total && (
        <table className="w-full whitespace-nowrap tabular-nums [&_td]:text-right [&_td]:text-fg [&_th]:font-normal [&_th]:not-first:text-right [&_tr>*]:py-0.5">
          <thead>
            <tr className="text-fg-subtle">
              <td className="text-left! font-medium">{t("usage.tokens")}</td>
              {columns.map(([key, label]) => <th key={key} scope="col" title={key === "speed" ? t("turnStats.speedHint") : undefined}>{t(label)}</th>)}
            </tr>
          </thead>
          <tbody>
            {([["usage.turn", turn], ["usage.task", total]] as const).map(([label, sum]) => (
              <tr key={label}>
                <th scope="row" className="text-left text-fg-muted">{t(label)}</th>
                {columns.map(([key, , format]) => {
                  const value = sum?.[key];
                  return <td key={key}>{value === undefined ? "–" : format(value)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {cost !== undefined && <Line label={t(costKey)}>{formatCost(cost)}</Line>}
      {total?.partialOutput && total.output !== undefined && <p className="mt-1 text-fg-subtle">{t("usage.partialOutput")}</p>}
      {records.length >= KEPT_REQUESTS && <p className="mt-1 text-fg-subtle">{t("usage.kept", { count: KEPT_REQUESTS })}</p>}
    </Section>
  );
}

/** 一次请求的两行说明，缺的项不写。 */
function describe(record: UsageRecord): [timing: string, tokens: string] {
  const { request } = record;
  const { input, hitRate } = totalOf([record])!;
  const speed = requestSpeed(request);
  const seconds = (ms: number) => ms < 60_000 ? translate("steps.elapsedSeconds", { s: (ms / 1000).toFixed(1) }) : elapsedText(ms);
  const line = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");
  return [
    line(
      formatTime(request.at),
      speed !== undefined && translate("turnStats.speed", { speed: formatSpeed(speed) }),
      request.firstTokenMs !== undefined && translate("usage.firstToken", { time: seconds(request.firstTokenMs) }),
      request.subagent && translate("usage.subagent"),
      !!request.calls && translate("usage.calls", { count: request.calls }),
      request.model,
    ),
    line(
      hitRate === undefined ? translate("usage.inputOnly", { tokens: compact(input) }) : translate("usage.inputHit", { tokens: compact(input), percent: percent(hitRate) }),
      request.outputTokens !== undefined && translate("usage.outputOnly", { tokens: request.outputTokens.toLocaleString(intlLocale()) }),
      request.durationMs !== undefined && translate("usage.took", { time: seconds(request.durationMs) }),
    ),
  ];
}

/** 最近的请求，从旧到新，每列上面是速度，下面是输入。悬停或用方向键逐次看，默认是最新一次。 */
function Requests({ id, records, onClose }: { id: string; records: UsageRecord[]; onClose(): void }) {
  const t = useT();
  const optionId = useId();
  const canOpen = useApp((state) => canOpenRequests(state, id));
  const [picked, setPicked] = useState<number>();
  const shown = records.slice(0, SHOWN).toReversed();
  const at = Math.min(picked ?? Infinity, shown.length - 1);
  const current = shown[at];
  if (!current) return null;
  const input = ({ request }: UsageRecord) => freshInput(request) + (request.cacheReadTokens ?? 0);
  const highest = Math.max(...shown.map(input));
  const fastest = Math.max(...shown.map(({ request }) => requestSpeed(request) ?? 0));
  const [timing, tokens] = describe(current);
  const open = (source: string | UsageRecord) => {
    if (openRequests(source)) onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) setPicked(Math.max(0, Math.min(shown.length - 1, at + step)));
    else if (event.key === "Enter") open(current);
    else return;
    event.preventDefault();
  };
  const height = (value: number, most: number) => ({ height: `${value / most * 100}%` });
  return (
    <Section title={t("usage.requests")} aside={canOpen && (
      <button type="button" onClick={() => open(id)}
        className="-mr-1 flex items-center rounded-sm pl-1 text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus">
        {t("usage.all")}<CaretRightIcon aria-hidden className="size-icon-sm" />
      </button>
    )}>
      <div onMouseLeave={() => setPicked(undefined)}>
        <div className="flex gap-2">
          <div className="flex shrink-0 flex-col justify-end gap-1 text-fg-subtle">
            {fastest > 0 && <span className="flex h-8 items-end">{t("usage.speed")}</span>}
            <span title={t("usage.inputHint")} className="flex h-10 items-end">{t("usage.input")}</span>
          </div>
          <div
            role="listbox" tabIndex={0} aria-label={t("usage.requests")} aria-orientation="horizontal" aria-activedescendant={`${optionId}${at}`}
            aria-description={canOpen ? t("usage.openHint") : undefined} onKeyDown={onKeyDown}
            className="flex min-w-0 flex-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {shown.map((record, index) => (
              <div
                key={index} id={`${optionId}${index}`} role="option" aria-selected={index === at} aria-label={describe(record).join(" · ")} data-request
                onMouseEnter={() => setPicked(index)} onClick={() => open(record)}
                className={cn("flex max-w-5 flex-1 flex-col gap-1 rounded-sm px-0.5 pt-1", index === at && "bg-selected", canOpen && "cursor-pointer")}
              >
                {fastest > 0 && (
                  <span className="flex h-8 items-end">
                    <span className="flex-1 rounded-t-sm bg-fg-subtle" style={height(requestSpeed(record.request) ?? 0, fastest)} />
                  </span>
                )}
                <span className="flex h-10 items-end">
                  <span className="flex flex-1 flex-col overflow-hidden rounded-t-sm" style={height(input(record), highest)}>
                    <span className="min-h-0.5 bg-status-running" style={{ flexGrow: freshInput(record.request) }} />
                    <span className="bg-fg-disabled" style={{ flexGrow: record.request.cacheReadTokens ?? 0 }} />
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-2 truncate text-fg-muted tabular-nums" title={timing}>{timing}</div>
        <div className="truncate tabular-nums" title={tokens}>{tokens}</div>
      </div>
    </Section>
  );
}

export function UsageDetails({ id, onClose }: { id: string; onClose(): void }) {
  const records = useRecords(id);
  return (
    <>
      <Context id={id} />
      <Quota id={id} />
      <Tokens id={id} records={records} />
      <Requests id={id} records={records} onClose={onClose} />
    </>
  );
}
