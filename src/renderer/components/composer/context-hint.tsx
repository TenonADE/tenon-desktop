import { TriangleAlert } from "lucide-react";
import { useT } from "@/i18n";
import { useApp } from "@/state/store";
import { canRefreshContext, useUsageState } from "@/state/usage";
import { RefreshAction } from "./usage-details";

/** 总管的上下文快满时叠在输入框上方的提醒。 */
export function ContextHint({ id }: { id: string }) {
  const t = useT();
  const supported = useApp((state) => canRefreshContext(state, id));
  const suggested = useUsageState((state) => state.context[id]?.suggestRefresh);
  if (!supported || !suggested) return null;
  return (
    <div role="note" className="mx-3 flex min-h-8.5 flex-wrap items-center gap-x-2 gap-y-1 rounded-t-xl border border-b-0 border-line bg-sunken py-1 pr-2 pl-3 text-xs">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-status-waiting" />
      <span className="min-w-0 flex-1 text-status-waiting">{t("context.full")}</span>
      <RefreshAction id={id} />
    </div>
  );
}
