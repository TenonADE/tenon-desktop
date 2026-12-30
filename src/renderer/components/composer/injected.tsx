// Tenon 发给 Agent 的工具和说明占了多少上下文。默认收起，展开时才读取，按用途合并。
import type { SessionInjections } from "@tenonade/protocol";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { useEffect, useState, type ReactNode } from "react";
import { t as translate, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { compact } from "@/lib/usage";
import { errorText, getSessionInjections } from "@/state/actions";
import { pluginName, sessionHost, useApp, useSlice } from "@/state/store";

function purpose({ source, name, kind }: SessionInjections["items"][number], pluginOf: (id: string) => string): string {
  if (name === "roleInstructions") return translate("agent.role");
  if (source.startsWith("plugin:")) return pluginOf(source.slice("plugin:".length));
  if (name === "handoff") return translate("injected.handoff");
  return translate(kind === "mcpTool" ? "injected.tools" : "injected.guide");
}

/** 收起一段内容的小标题，箭头随展开转向。 */
export function Disclosure({ open, onToggle, children }: { open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <button
      type="button" aria-expanded={open} onClick={onToggle}
      className="-mx-1 flex h-6 items-center gap-1 rounded-sm px-1 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <CaretRightIcon aria-hidden className={cn("size-icon-sm transition-transform", open && "rotate-90")} />{children}
    </button>
  );
}

export function Injected({ id, className, snapshot }: { id: string; className?: string; snapshot?: SessionInjections }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [fetched, setValue] = useState<SessionInjections>();
  const value = snapshot ?? fetched;
  const [failed, setFailed] = useState<string>();
  const plugins = useApp((state) => sessionHost(state, id)?.plugins) ?? [];
  // 插件和长期要求改了要重读，它们都记在会话里。
  const session = useSlice(id, (slice) => slice.session);
  useEffect(() => {
    if (!open || !session || snapshot) return;
    let live = true;
    getSessionInjections(id).then(
      (next) => { if (live) { setValue(next); setFailed(undefined); } },
      (error) => { if (live) setFailed(t("injected.failed", { reason: errorText(error) })); },
    );
    return () => { live = false; };
  }, [open, id, session, t, snapshot]);

  const sums = new Map<string, number>();
  for (const item of value?.items ?? []) {
    const key = purpose(item, (plugin) => pluginName(plugins, plugin));
    sums.set(key, (sums.get(key) ?? 0) + item.estimatedTokens);
  }
  const line = (label: string, tokens: number) => (
    <li key={label} className="flex justify-between gap-3"><span className="min-w-0 truncate">{label}</span><span className="shrink-0 tabular-nums">{t("injected.tokens", { count: compact(tokens) })}</span></li>
  );
  return (
    <div className={cn("text-meta text-fg-muted", className)}>
      <Disclosure open={open} onToggle={() => setOpen(!open)}>{t("injected.title")}</Disclosure>
      {open && (
        <div className="pt-1 pl-4">
          {failed ? <p role="alert" className="text-status-error">{failed}</p> : !value ? <p>{t("injected.loading")}</p> : (
            <ul className="space-y-0.5">
              {[...sums].toSorted((a, b) => b[1] - a[1]).map(([label, tokens]) => line(label, tokens))}
              {sums.size !== 1 && line(t("injected.total"), value.totalEstimatedTokens)}
            </ul>
          )}
          <p className="mt-1.5 text-fg-subtle">{t("injected.note")}</p>
        </div>
      )}
    </div>
  );
}
