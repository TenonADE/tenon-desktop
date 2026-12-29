// 一轮的末行。失败详情留在卡片中，操作、结束时间、用时和累计费用放到卡片下方。
import { ArrowsSplitIcon, CaretRightIcon, ChatPlusIcon, ProhibitIcon, WarningIcon } from "@/components/ui/icons.gen";
import type { AgentMessageItem, ErrorItem } from "@tenonade/protocol";
import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { TurnEndItem } from "@/lib/group-timeline";
import { turnErrorText } from "@/lib/runtime-status";
import { forkSession, openTopicFrom } from "@/state/actions";
import { openFeedback } from "@/state/feedback";
import { isSuperAgent, remotePlace, sessionHost, sessionOnline, useApp, useSlice } from "@/state/store";
import { blockClass } from "./row";
import { ScrollBox } from "./scroll-box";
import { CopyButton } from "./sections";
import { TurnStats } from "./turn-stats";

/** 出错的说明，detail 是正文说明，raw 是可展开查看的报错原文。 */
function Failure({ title, detail, raw, role, sessionId, code }: {
  title: string; detail?: string | undefined; raw?: string | undefined; role?: "alert" | undefined; sessionId: string; code: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div role={role} className={cn(blockClass, "flex gap-2 bg-status-error-surface text-ui")}>
      <WarningIcon aria-hidden className="mt-px size-icon-toolbar shrink-0 text-status-error" />
      <div className="selectable min-w-0 flex-1 wrap-break-word whitespace-pre-wrap">
        <p className={detail || raw ? "font-medium text-fg" : "text-fg"}>{title}</p>
        {detail && <ScrollBox as="p" className="mt-1 max-h-40 text-fg-body">{detail}</ScrollBox>}
        {raw && (
          <div className="mt-1.5">
            <button
              type="button" aria-expanded={open} onClick={() => setOpen(!open)}
              className="flex items-center gap-1 rounded-sm text-meta text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
            >
              <CaretRightIcon aria-hidden className={cn("size-icon-sm shrink-0 transition-transform", open && "rotate-90")} />
              {t("common.details")}
            </button>
            {open && (
              <div className="mt-1.5 overflow-hidden rounded bg-code-surface">
                <ScrollBox as="pre" className="selectable max-h-40 p-2 font-mono text-meta whitespace-pre-wrap text-fg-body">
                  {raw}
                </ScrollBox>
              </div>
            )}
          </div>
        )}
      </div>
      <button
        type="button" onClick={() => openFeedback({ sessionId, code })}
        className="shrink-0 self-start rounded-sm text-meta leading-[inherit] text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        {t("feedback.title")}
      </button>
    </div>
  );
}

export const ErrorCard = ({ item, sessionId }: { item: ErrorItem; sessionId: string }) => <Failure title={item.message} sessionId={sessionId} code="error" />;

/** 复制最后一条回复；可写、空闲、已连接的会话还可以从已完成的回复处分叉。总管忙时也能从这里开话题，话题不能再分。 */
function ReplyActions({ message, sessionId }: { message: AgentMessageItem; sessionId: string }) {
  const t = useT();
  const agent = useApp((state) => isSuperAgent(state, sessionId));
  const canFork = useApp((state) => {
    const slice = state.sessions[sessionId];
    if (message.status !== "completed" || !sessionOnline(state, sessionId) || !slice?.session || slice.session.readOnly || slice.session.topicOf) return false;
    return agent ? !!sessionHost(state, sessionId)?.features.topics : slice.activeTurnId === undefined && !slice.sending;
  });
  const label = t(agent ? "topic.fromHere" : "message.forkHere");
  const at = { kind: "item", id: message.id } as const;
  return (
    <span className="tn-reply-actions flex items-center">
      <CopyButton text={message.text} label={t("steps.copyReply")} className="rounded-full" />
      {canFork && (
        <Tooltip content={label}>
          <Button
            size="icon" variant="ghost" aria-label={label} className="size-6 text-fg-muted"
            onClick={() => void (agent ? openTopicFrom({ sessionId, at }) : forkSession(sessionId, at))}
          >
            {agent ? <ChatPlusIcon /> : <ArrowsSplitIcon />}
          </Button>
        </Tooltip>
      )}
    </span>
  );
}

export function TurnEnd({ item: { turnId, reply, end }, sessionId, wrapFailure = node => node }: {
  item: TurnEndItem; sessionId: string; wrapFailure?: (node: ReactNode) => ReactNode;
}) {
  const t = useT();
  const place = useApp(useShallow((state) => remotePlace(sessionHost(state, sessionId), end?.remote?.runtimeId, end?.remote?.peerId)));
  const latest = useSlice(sessionId, (slice) => slice.latestTurn?.id === turnId);
  return (
    <>
      {end?.status === "failed" && wrapFailure(
        end.error?.kind === "plugin"
          ? <Failure title={turnErrorText(end.error)} detail={t("turnError.pluginDesc")} raw={end.reason} role={latest ? "alert" : undefined} sessionId={sessionId} code={end.error.kind} />
          : <Failure title={end.error ? turnErrorText(end.error, undefined, place) : t("turnError.other")} detail={end.reason} role={latest ? "alert" : undefined} sessionId={sessionId} code={end.error?.kind ?? "other"} />
      )}
      <div className="tn-message-meta mt-1">
        {end?.status === "cancelled" && (
          <span className="flex shrink-0 items-center gap-1 text-ui text-status-interrupted"><ProhibitIcon aria-hidden className="size-icon" />{t("turn.interrupted")}</span>
        )}
        {reply && <ReplyActions message={reply} sessionId={sessionId} />}
        <TurnStats sessionId={sessionId} turnId={turnId} />
      </div>
    </>
  );
}
