import type { ContextCategory, ContextGroup, SessionInjections } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { hasMessage, t as translate, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { compact } from "@/lib/usage";
import type { SessionSlice } from "@/state/session-reducer";
import { getSessionInjections } from "@/state/actions";
import { Injected } from "./injected";
import { Bar, percent } from "./usage";

type UsageUpdated = NonNullable<SessionSlice["usage"]>;

function partName(name: string) {
  const key = `usage.part.${name}`;
  return hasMessage(key) ? translate(key) : name;
}

const tones: Record<string, string> = {
  Messages: "bg-status-running", "Memory files": "bg-status-waiting-dot", "System tools": "bg-status-tool",
  "MCP tools": "bg-status-background", "System prompt": "bg-fg-subtle", Skills: "bg-tool-think",
};
const reservePattern = "repeating-linear-gradient(135deg,currentColor 0 2px,transparent 2px 4px)";

export function ContextBar({ usage, expanded }: { usage: UsageUpdated; expanded: boolean }) {
  const t = useT();
  const used = usage.contextUsedTokens!, limit = usage.contextLimitTokens!;
  if (!expanded) return <Bar ratio={used / limit} className="mt-1" />;
  const categories = usage.context ?? [];
  const total = categories.reduce((n, row) => n + row.tokens, 0);
  const threshold = usage.contextAutoCompactTokens;
  // 分类有舍入差，展开前后已用条的宽度始终按 Agent 报告的总量。
  return (
    <div className="relative mt-1">
      {categories.length || usage.contextReserveTokens ? (
        <div className="flex h-1.5 overflow-hidden rounded-full bg-field">
          <div className={cn("flex", categories.length ? "bg-fg-disabled" : "bg-status-running")} style={{ width: percentWidth(used, limit) }}>
            {categories.map(({ name, tokens }) => (
              <span key={name} title={partName(name) + " · " + compact(tokens)} className={tones[name] ?? "bg-fg-disabled"}
                style={{ width: percentWidth(tokens, Math.max(total, used)) }} />
            ))}
          </div>
          {!!usage.contextReserveTokens && <span className="text-fg-subtle" style={{
            width: percentWidth(Math.min(usage.contextReserveTokens, Math.max(0, limit - used)), limit), backgroundImage: reservePattern,
          }} />}
        </div>
      ) : <Bar ratio={used / limit} />}
      {threshold !== undefined && threshold > 0 && threshold <= limit && (
        <span className="absolute -inset-y-0.5 w-px -translate-x-1/2 bg-fg-muted"
          style={{ left: percentWidth(threshold, limit) }} title={t("usage.compactAt", { tokens: compact(threshold) })} />
      )}
    </div>
  );
}

const percentWidth = (n: number, limit: number) => `${Math.min(100, n / Math.max(1, limit) * 100)}%`;

function Category({ label, value, share, color, items, translateItems }: {
  label: string; value: string; share?: string; color?: string; items?: ContextCategory[]; translateItems?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const row = <>
    <span className={cn("size-2 shrink-0 rounded-xs", color ?? "border border-dashed border-fg-subtle")} />
    <span className="truncate">{label}</span>
    {!!items?.length && <CaretRightIcon aria-hidden className={cn("size-icon-sm shrink-0 text-fg-subtle", open && "rotate-90")} />}
    <span className="ml-auto text-fg-subtle">{share}</span>
    <span className="min-w-12 text-right">{value}</span>
  </>;
  const style = "flex w-full items-center gap-1.5 py-0.5 tabular-nums";
  if (!items?.length) return <div className={style}>{row}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className={cn(style, "rounded-sm text-left hover:bg-selected focus-visible:ring-2 focus-visible:ring-focus")}>{row}</button>
      {open && (
        <ul className="quiet-scroll max-h-44 overflow-y-auto pl-4 text-fg-muted">
          {items.map(({ name, tokens }, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 py-0.5 tabular-nums">
              <span title={name} className="truncate">{translateItems ? partName(name) : name}</span>
              <span>{share ? "" : "≈ "}{compact(tokens)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Definitions({ groups }: { groups?: ContextGroup[] }) {
  const t = useT();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between font-medium">
        {t("usage.definitions")}<span className="text-fg-subtle">{t("usage.approx")}</span>
      </div>
      {(["skills", "mcp"] as const).map(key => {
        const group = groups?.find(g => g.name === key);
        const sum = group?.items.reduce((n, item) => n + item.tokens, 0);
        const value = sum === undefined || group?.partial && !sum ? t("usage.unavailable") :
          (group?.partial ? t("usage.some") + " " : "") + "≈ " + compact(sum);
        return <Category key={key} label={t(key === "skills" ? "usage.skills" : "usage.mcp")} value={value} items={group?.items} />;
      })}
      <p className="mt-1 text-fg-subtle">{t("usage.definitionsHint")}</p>
    </div>
  );
}

export function ContextParts({ id, usage, harness }: { id: string; usage?: UsageUpdated; harness?: string }) {
  const t = useT();
  const [state, setState] = useState<{ key: string; data: SessionInjections | null }>();
  // Codex 的定义在展开时取一次。Claude 的分项随已用量的快照变化。
  const snapshot = harness === "claude" ? usage?.contextUsedTokens : undefined;
  const key = JSON.stringify([id, harness, snapshot, usage?.runId]);
  const reply = state?.key === key ? state.data : undefined;
  useEffect(() => {
    let live = true;
    getSessionInjections(id, true).then(data => { if (live) setState({ key, data }); }, () => { if (live) setState({ key, data: null }); });
    return () => { live = false; };
  }, [id, key]);
  const detail = reply?.contextDetails;
  const parts = detail?.usedTokens === usage?.contextUsedTokens ? detail?.categories : undefined;
  const limit = usage?.contextLimitTokens;
  return (
    <div className="mt-1 space-y-1.5">
      {!!usage?.contextAutoCompactTokens && <p className="text-fg-muted">{t("usage.compactAt", { tokens: compact(usage.contextAutoCompactTokens) })}</p>}
      {(!!usage?.context?.length || !!usage?.contextReserveTokens) && (
        <div>
          {usage.context?.filter(row => row.tokens > 0).map(({ name, tokens }) => (
            <Category key={name} label={partName(name)} color={tones[name] ?? "bg-fg-disabled"} value={compact(tokens)}
              share={limit ? tokens / limit < 0.01 ? "<1%" : percent(tokens / limit) : undefined}
              items={parts?.find(part => part.name.toLowerCase() === name.toLowerCase())?.items} translateItems={name === "Messages"} />
          ))}
          {!!usage.contextReserveTokens && <div className="flex items-center gap-1.5 py-0.5 text-fg-muted">
            <span className="size-2 rounded-xs" style={{ backgroundImage: reservePattern }} />
            {t("usage.reserve")}<span className="ml-auto tabular-nums">{compact(usage.contextReserveTokens)}</span>
          </div>}
        </div>
      )}
      {harness === "codex" && (reply === undefined ? <p className="text-fg-muted">{t("injected.loading")}</p> :
        <Definitions groups={detail?.definitions} />)}
      <Injected id={id} snapshot={reply ?? undefined} />
    </div>
  );
}
