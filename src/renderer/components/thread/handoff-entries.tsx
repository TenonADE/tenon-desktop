// 交接：新对话开头带来的内容，原对话末尾的去向，和任务卡上由谁接手。
import type { HandoffItem, HandoffToItem } from "@tenonade/protocol";
import { ArrowsLeftRightIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { compact } from "@/lib/usage";
import { watchSession, openSession } from "@/state/actions";
import { titleOf, useSlice } from "@/state/store";
import { BriefCard, ContextSections, Note } from "./brief";

/** 交接另一头的对话，和 sessionId 在同一台电脑。归档后不在列表里，要单独读取。已删除时没有 title。 */
function useOther(id: string, sessionId: string) {
  const hostId = useSlice(sessionId, (slice) => slice.hostId)!;
  const listed = useSlice(id, slice => !!slice.session);
  useEffect(() => !listed ? watchSession(id, hostId) : undefined, [id, hostId, listed]);
  const title = useSlice(id, ({ session, stream }) => session || stream !== "failed" ? titleOf(session) : undefined);
  return { title, open: () => openSession(id, hostId) };
}

export function HandoffCard({ item, sessionId }: { item: HandoffItem; sessionId: string }) {
  const t = useT();
  const { title, open } = useOther(item.fromSessionId, sessionId);
  const name = title === undefined ? t("handoff.fromGone") : t("handoff.from", { title });
  return (
    <BriefCard
      id={item.id} label={name} title={name} icon={<ArrowsLeftRightIcon />}
      note={<Note parts={[t("handoff.carried"), t("carried.tokens", { tokens: compact(item.estimatedTokens) })]} />}
      action={title !== undefined && <Button size="sm" onClick={open}>{t("handoff.open")}</Button>}
    >
      {item.sections.length > 0 && <ContextSections sections={item.sections} sessionId={sessionId} />}
    </BriefCard>
  );
}

function Jump({ open, className, children }: { open: (() => void) | undefined; className: string; children: ReactNode }) {
  return (
    <button
      type="button" disabled={!open} onClick={open}
      className={cn("flex max-w-full items-center gap-1.5 text-left text-meta text-fg-muted outline-none enabled:hover:text-fg focus-visible:ring-2 focus-visible:ring-focus", className)}
    >
      <ArrowsLeftRightIcon aria-hidden className="size-icon shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
      {open && <CaretRightIcon aria-hidden className="size-icon-sm shrink-0" />}
    </button>
  );
}

/** 原对话末尾标明交给了哪个对话。 */
export function HandoffTo({ item, sessionId }: { item: HandoffToItem; sessionId: string }) {
  const t = useT();
  const { title, open } = useOther(item.toSessionId, sessionId);
  return (
    <Jump open={title === undefined ? undefined : open} className="bg-card shadow-card mx-auto h-button-sm rounded-full px-3 font-medium">
      {title === undefined ? t("handoff.toGone") : t("handoff.to", { title })}
    </Jump>
  );
}

/** 任务卡上写明由哪个对话接手。 */
export function TakenOver({ by, sessionId }: { by: string; sessionId: string }) {
  const t = useT();
  const { title, open } = useOther(by, sessionId);
  return (
    <Jump open={title === undefined ? undefined : open} className="rounded-sm">
      {title === undefined ? t("handoff.takenOverGone") : t("handoff.takenOver", { title })}
    </Jump>
  );
}
