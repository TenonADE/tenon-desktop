import { Collapsible } from "@base-ui/react/collapsible";
import type { ContextRefreshItem, ContextSection } from "@tenonade/protocol";
import { CaretRightIcon, StackIcon } from "@phosphor-icons/react";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { compact } from "@/lib/usage";
import { pluginName, sessionHost, useApp } from "@/state/store";
import { IconChip, InfoRow } from "./row";
import { Fold, useExpanded } from "./scope";
import { preClass, Section } from "./sections";

function Carried({ section, sessionId }: { section: ContextSection; sessionId: string }) {
  const t = useT();
  const { kind, pluginId, count, omitted, estimatedTokens, text, error } = section;
  const plugin = useApp((state) => pluginId && pluginName(sessionHost(state, sessionId)?.plugins ?? [], pluginId));
  const parts = [
    kind === "plugin" ? plugin : t(`contextRefresh.${kind}`),
    ...(error ? [t("contextRefresh.missing")] : [
      t("contextRefresh.count", { count }), t("contextRefresh.tokens", { tokens: compact(estimatedTokens) }),
      omitted > 0 && t("contextRefresh.omitted", { count: omitted }),
    ]),
  ];
  return <Section label={parts.filter(Boolean).join(" · ")} copy={text}>{text && <pre className={cn(preClass, "font-sans")}>{text}</pre>}</Section>;
}

/** 总管换到新的上下文时留下的一行，展开看带过去了什么。失败时说明原因。 */
export function ContextRefreshRow({ item, sessionId }: { item: ContextRefreshItem; sessionId: string }) {
  const t = useT();
  const [open, setOpen] = useExpanded(item.id);
  if (item.status === "failed") {
    return <InfoRow icon={<StackIcon className="text-status-error" />} title={t("contextRefresh.failed")}>{item.reason}</InfoRow>;
  }
  const sections = item.sections.filter(({ text, error }) => text || error);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} disabled={sections.length === 0} className="text-ui text-fg-muted">
      <Collapsible.Trigger className="group flex h-row max-w-full items-center gap-2 rounded-md pr-2 text-left outline-none transition-colors enabled:hover:bg-hover enabled:hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
        <IconChip><StackIcon /></IconChip>
        <span className="min-w-0 truncate">{t("contextRefresh.done")} · {t("contextRefresh.tokens", { tokens: compact(item.estimatedTokens) })}</span>
        {sections.length > 0 && <CaretRightIcon className="size-icon shrink-0 transition-transform group-data-[panel-open]:rotate-90" />}
      </Collapsible.Trigger>
      <Fold>
        <div className={"mt-1 ml-after-chip space-y-2 rounded-md bg-code-surface px-3 py-2"}>
          {sections.map((section, at) => <Carried key={at} section={section} sessionId={sessionId} />)}
        </div>
      </Fold>
    </Collapsible.Root>
  );
}
