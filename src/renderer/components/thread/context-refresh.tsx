import type { ContextRefreshItem } from "@tenonade/protocol";
import { StackIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { compact } from "@/lib/usage";
import { BriefCard, ContextSections, hasContent, Note } from "./brief";

/** 总管换到新的上下文时留下的卡片，展开看带过去了什么。失败时说明原因。 */
export function ContextRefreshCard({ item, sessionId }: { item: ContextRefreshItem; sessionId: string }) {
  const t = useT();
  const failed = item.status === "failed";
  const title = t(failed ? "contextRefresh.failed" : "contextRefresh.done");
  return (
    <BriefCard
      id={item.id} label={title} title={title} inTurn icon={<StackIcon className={failed ? "text-status-error" : undefined} />}
      note={<Note className="selectable" parts={[failed ? item.reason : t("carried.tokens", { tokens: compact(item.estimatedTokens) })]} />}
    >
      {item.sections.some(hasContent) && <ContextSections sections={item.sections} sessionId={sessionId} />}
    </BriefCard>
  );
}
