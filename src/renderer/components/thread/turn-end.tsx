// 一轮的末行：失败原因或“已中断”，复制和分叉，用时和用量。整轮只有这一条，在卡片最底部。
import { ArrowsSplitIcon, CaretRightIcon, ChatsIcon, ProhibitIcon, WarningIcon } from "@phosphor-icons/react";
import type { AgentMessageItem, ErrorItem } from "@tenonade/protocol";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { TurnEndItem } from "@/lib/group-timeline";
import { turnErrorText } from "@/lib/runtime-status";
import { forkSession, openTopicFrom } from "@/state/actions";
import { isSuperAgent, remotePlace, sessionHost, sessionOnline, useApp, useSlice } from "@/state/store";
import { blockClass } from "./row";
import { CopyButton } from "./sections";
import { TurnStats } from "./turn-stats";

/** 出错的说明，detail 是正文说明，raw 是可展开查看的报错原文。 */
function Failure({ title, detail, raw, role }: { title: string; detail?: string | undefined; raw?: string | undefined; role?: "alert" | undefined }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div role={role} className={cn(blockClass, "flex gap-2 bg-status-error-surface text-ui")}>
      <WarningIcon aria-hidden className="mt-px size-icon-toolbar shrink-0 text-status-error" />
      <div className="selectable min-w-0 flex-1 wrap-break-word whitespace-pre-wrap">
        <p className={detail || raw ? "font-medium text-fg" : "text-fg"}>{title}</p>
        {detail && <p className="mt-1 max-h-40 overflow-y-auto text-fg-body">{detail}</p>}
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
              <pre className="selectable mt-1.5 max-h-40 overflow-auto rounded bg-code-surface p-2 font-mono text-meta whitespace-pre-wrap text-fg-body">
                {raw}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const ErrorCard = ({ item }: { item: ErrorItem }) => <Failure title={item.message} />;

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
    <span className="-ml-2 flex items-center">
      <CopyButton text={message.text} label={t("steps.copyReply")} className="size-7 rounded-full text-fg-subtle" />
      {canFork && (
        <Tooltip content={label}>
          <Button
            size="icon" variant="ghost" aria-label={label} className="text-fg-subtle"
            onClick={() => void (agent ? openTopicFrom({ sessionId, at }) : forkSession(sessionId, at))}
          >
            {agent ? <ChatsIcon /> : <ArrowsSplitIcon />}
          </Button>
        </Tooltip>
      )}
    </span>
  );
}

/** 高度加上与正文的间距，等于进行中那条状态的高度加间距，一轮结束时页面底部不会跳。 */
export function TurnEnd({ item: { turnId, reply, end }, sessionId }: { item: TurnEndItem; sessionId: string }) {
  const t = useT();
  const place = useApp(useShallow((state) => remotePlace(sessionHost(state, sessionId), end?.remote?.runtimeId, end?.remote?.peerId)));
  const latest = useSlice(sessionId, (slice) => slice.latestTurn?.id === turnId);
  return (
    <div className="[.tn-card[data-first]>&]:pt-1">
      {end?.status === "failed" && (
        end.error?.kind === "plugin"
          ? <Failure title={turnErrorText(end.error)} detail={t("turnError.pluginDesc")} raw={end.reason} role={latest ? "alert" : undefined} />
          : <Failure title={end.error ? turnErrorText(end.error, undefined, place) : t("turnError.other")} detail={end.reason} role={latest ? "alert" : undefined} />
      )}
      <div className="-mb-1 flex h-button items-center gap-2 text-fg-subtle empty:hidden">
        {end?.status === "cancelled" && (
          <span className="flex shrink-0 items-center gap-1 text-ui text-status-interrupted"><ProhibitIcon aria-hidden className="size-icon" />{t("turn.interrupted")}</span>
        )}
        {reply && <ReplyActions message={reply} sessionId={sessionId} />}
        <TurnStats sessionId={sessionId} turnId={turnId} />
      </div>
    </div>
  );
}
