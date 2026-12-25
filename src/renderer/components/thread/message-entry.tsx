import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { ArrowsSplitIcon, ChatsIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { hourMinute } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { replyShowsStats, spokenText, type ReplyItem } from "@/lib/group-timeline";
import { peerName } from "@/lib/remote";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { forkSession, openPeerSession, openSession, openTopicFrom } from "@/state/actions";
import type { PluginTurn } from "@/state/session-reducer";
import { isSuperAgent, peerHostId, peerHostName, sessionHost, sessionOnline, pluginName, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { ChangesCard } from "./changes-card";
import { Markdown } from "./markdown";
import { MessageAttachments } from "./message-attachments";
import { InfoRow, WallNote } from "./row";
import { CopyButton } from "./sections";
import { TurnStats } from "./turn-stats";

/** 复制整条回复；可写、空闲、已连接的会话还可以从已完成的回复处分叉。总管忙时也能从这里开话题，话题不能再分。 */
function ReplyActions({ message, sessionId }: { message: AgentMessageItem; sessionId: string }) {
  const t = useT();
  const agent = useApp((state) => isSuperAgent(state, sessionId));
  const canFork = useApp((state) => {
    const slice = state.sessions[sessionId];
    if (!sessionOnline(state, sessionId) || !slice?.session || slice.session.readOnly || slice.session.topicOf) return false;
    return agent ? !!sessionHost(state, sessionId)?.features.topics : slice.activeTurnId === undefined && !slice.sending;
  });
  const label = t(agent ? "topic.fromHere" : "message.forkHere");
  const at = { kind: "item", id: message.id } as const;
  return (
    <>
      <CopyButton text={message.text} label={t("steps.copyReply")} className="size-7" />
      {canFork && (
        <Tooltip content={label}>
          <Button
            size="icon" variant="ghost" aria-label={label}
            onClick={() => void (agent ? openTopicFrom({ sessionId, at }) : forkSession(sessionId, at))}
          >
            {agent ? <ChatsIcon /> : <ArrowsSplitIcon />}
          </Button>
        </Tooltip>
      )}
    </>
  );
}

export function ReplyEntry({ item, sessionId }: { item: ReplyItem; sessionId: string }) {
  const { message, end, edits } = item;
  const streaming = message.status === "running";
  const text = useSmoothText(message.text, streaming);
  return (
    <div className="group relative">
      <Markdown id={message.id} text={text} />
      {edits.length > 0 && <div className="mt-3.5"><ChangesCard id={message.id} edits={edits} /></div>}
      {(replyShowsStats(message) || end === "turn") && (
        <div
          className={cn(
            "flex items-center text-fg-subtle",
            // 一轮中间的回复不占高度，操作浮在右下角。
            end ? "mt-1 -ml-1.5 h-row" : "absolute right-0 -bottom-1 rounded-full bg-raised",
          )}
        >
          <div className={cn("flex items-center gap-0.5 transition-opacity", end !== "latest" && "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
            {replyShowsStats(message) && <ReplyActions message={message} sessionId={sessionId} />}
          </div>
          {end && message.turnId && <TurnStats sessionId={sessionId} turnId={message.turnId} />}
        </div>
      )}
    </div>
  );
}

/** 插件唤醒轮的输入不是用户说的话，显示来源而不画成用户气泡。本轮 token 为本轮前后同一 Run 累计用量之差。 */
function PluginWake({ item, wake, sessionId }: { item: UserMessageItem; wake: PluginTurn; sessionId: string }) {
  const t = useT();
  const name = useApp((state) => pluginName(sessionHost(state, sessionId)?.plugins ?? [], wake.pluginId));
  const { tokens } = wake;
  return (
    <InfoRow icon={<PuzzlePieceIcon />} title={
      <>
        <span className="min-w-0 truncate">{t("message.pluginWake", { name })}</span>
        {tokens && (
          <span className="shrink-0 text-meta tabular-nums text-fg-subtle">
            · {t("message.wakeTokens", { input: formatTokens(tokens.inputTokens), output: formatTokens(tokens.outputTokens) })}
          </span>
        )}
      </>
    }>
      {item.text}
    </InfoRow>
  );
}

/** 这一轮换了运行的机器：在其他电脑上，或回到本机。 */
function PlaceChange({ peerId, sessionId }: { peerId: string | null; sessionId: string }) {
  const t = useT();
  const name = useApp((state) => {
    const host = sessionHost(state, sessionId);
    return peerId && host ? peerName(peerId, host.peers, host.remoteRuntimes) : undefined;
  });
  const hostId = useApp((state) => peerId ? peerHostId(state, peerId) : state.sessions[sessionId]?.hostId);
  return <WallNote icon={<><HostIcon hostId={hostId} />{name && <LocalMark hostId={hostId} />}</>}>{name ? t("message.placeRemote", { name }) : t("message.placeLocal")}</WallNote>;
}

function SessionLink({ id, hostId, reply = false }: { id: string; hostId?: string; reply?: boolean }) {
  const t = useT();
  const title = useApp((state) => state.sessions[id]?.session?.title) || id;
  return (
    <button type="button" title={id} onClick={() => openSession(id, hostId)}
      className="block max-w-full truncate text-left text-meta text-link hover:underline">
      {reply ? t("message.replyFrom", { title }) : "@" + title}
    </button>
  );
}

/** 另一台电脑上的任务，只读引用。那台电脑没连上时用发送时的标题。 */
function RemoteLink({ peerId, id, title, hostId }: { peerId: string; id: string; title?: string; hostId?: string }) {
  const t = useT();
  const label = useApp((state) => state.sessions[id]?.session?.title) || title || t("common.unnamedSession");
  const computer = useApp((state) => peerHostName(state, peerId));
  return (
    <button type="button" title={t("composer.remoteMention", { name: computer })} onClick={() => openPeerSession(id, hostId, peerId)}
      className="block max-w-full truncate text-left text-meta text-link hover:underline">
      {`@${label} · ${computer}`}
    </button>
  );
}

export function MessageEntry({ item, sessionId }: { item: UserMessageItem; sessionId: string }) {
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  const wake = useSlice(sessionId, (slice) => (item.turnId ? slice.pluginTurns[item.turnId] : undefined));
  const place = useSlice(sessionId, (slice) => (item.turnId ? slice.placeChanges[item.turnId] : undefined));
  const at = useSlice(sessionId, (slice) => (item.turnId ? slice.turnTimes[item.turnId]?.startedAt : undefined));
  const text = spokenText(item);
  const entry = wake ? <PluginWake sessionId={sessionId} item={item} wake={wake} /> : (
    <div className="flex flex-col items-end gap-2">
      {item.attachments && hostId && <MessageAttachments hostId={hostId} attachments={item.attachments} />}
      {(text || item.references || item.remoteReferences || item.replyFrom) && (
        <div className="selectable max-w-[76%] rounded-lg bg-mine px-3 py-1.75 break-words whitespace-pre-wrap text-fg shadow-1">
          {item.references?.map((id) => <SessionLink hostId={hostId} key={id} id={id} />)}
          {item.remoteReferences?.map(({ peerId, sessionId: id, title }) => <RemoteLink hostId={hostId} key={peerId + id} peerId={peerId} id={id} title={title} />)}
          {item.replyFrom && <SessionLink hostId={hostId} id={item.replyFrom} reply />}
          <span>{text}</span>
          {/* 靠右下，最后一行放得下就接在后面。 */}
          {at !== undefined && <time dateTime={new Date(at).toISOString()} className="float-right mt-1.5 -mb-0.5 ml-3 text-micro text-fg-body tabular-nums select-none">{hourMinute(at)}</time>}
        </div>
      )}
    </div>
  );
  if (place === undefined) return entry;
  return (
    <div className="space-y-2.5">
      <PlaceChange sessionId={sessionId} peerId={place} />
      {entry}
    </div>
  );
}
