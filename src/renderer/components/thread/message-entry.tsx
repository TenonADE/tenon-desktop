import type { UserMessageItem } from "@tenonade/protocol";
import { GitBranchIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { useContext } from "react";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { hourMinute } from "@/lib/ago";
import { assignerOf, spokenText, wakeOf, type MessageSource, type ReplyItem } from "@/lib/group-timeline";
import { peerName } from "@/lib/remote";
import { firstLine } from "@/lib/steps";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { openDelegatedFrom, openPeerSession, openSession } from "@/state/actions";
import type { PluginTurn } from "@/state/session-reducer";
import { peerHostId, peerHostName, sessionHost, pluginName, titleOf, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { LiveContext } from "./code-block";
import { Markdown } from "./markdown";
import { MessageAttachments } from "./message-attachments";
import { InfoRow, WallNote } from "./row";
import { ThreadContext } from "./scope";

/** 助手的一条回复。复制、分叉和用时整轮只有一条，见 TurnEnd。 */
export function ReplyEntry({ item: { message } }: { item: ReplyItem }) {
  const text = useSmoothText(message.text, message.status === "running");
  const live = useContext(ThreadContext).liveTurns.includes(message.turnId);
  return <LiveContext value={live}><div data-reveal={message.id}><Markdown id={message.id} text={text} /></div></LiveContext>;
}

/** 插件唤醒轮的输入不是用户说的话，显示来源而不画成用户气泡。本轮 token 为本轮前后同一 Run 累计用量之差。 */
function PluginWake({ item, wake, sessionId }: { item: UserMessageItem; wake: Pick<PluginTurn, "pluginId" | "tokens">; sessionId: string }) {
  const t = useT();
  const name = useApp((state) => pluginName(sessionHost(state, sessionId)?.plugins ?? [], wake.pluginId));
  const { tokens } = wake;
  return (
    <InfoRow icon={<PuzzlePieceIcon />} title={
      <>
        <span className="min-w-0 truncate">{t(item.origin ? "message.pluginInput" : "message.pluginWake", { name })}</span>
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

function SessionLink({ id, hostId }: { id: string; hostId?: string }) {
  const title = useApp((state) => state.sessions[id]?.session?.title) || id;
  return (
    <button type="button" title={id} onClick={() => openSession(id, hostId)}
      className="block max-w-full truncate text-left text-meta text-link hover:underline">
      {"@" + title}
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

/** 来自其他对话的消息（话题首句、代回复、派出的任务首句、子助手任务）。写明来源对话，可点击跳回。 */
function FromChat({ source, text, hostId }: { source: MessageSource; text: string; hostId?: string }) {
  const t = useT();
  const sender = useApp((state) => state.sessions[source.sessionId]?.session);
  const label = sender ? t("message.chatInput", { name: titleOf(sender) })
    : t(source.remote ? "message.remoteInput" : "message.otherInput");
  const open = source.delegatedFrom ? () => openDelegatedFrom(source.delegatedFrom!, hostId)
    : !source.remote ? () => openSession(source.sessionId, hostId) : undefined;
  const title = open ? (
    <button
      type="button" onClick={open}
      className="min-w-0 truncate rounded-sm text-left outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-focus"
    >
      {label}
    </button>
  ) : label;
  return <InfoRow icon={<GitBranchIcon />} title={title}>{text}</InfoRow>;
}

/** 其他对话插进来的话，和派出的任务请求批准。查不到对方的名字时只写类别。 */
function ChatInput({ origin, text, sessionId, hostId }: { origin: NonNullable<UserMessageItem["origin"]>; text: string; sessionId: string; hostId?: string }) {
  const t = useT();
  const task = useSlice(sessionId, ({ items }) => {
    const item = items.find((entry) => entry.type === "delegation" && entry.delegation.id === origin.delegationId);
    return item?.type === "delegation" ? firstLine(item.task) : undefined;
  });
  const sender = useApp((state) => origin.sessionId ? state.sessions[origin.sessionId]?.session : undefined);
  const label = origin.kind === "delegation"
    ? task ? t("message.approvalFrom", { name: task }) : t("message.approvalFromTask")
    : sender ? t("message.chatInput", { name: titleOf(sender) }) : t(origin.remote ? "message.remoteInput" : "message.otherInput");
  const title = origin.kind === "session" && sender ? (
    <button
      type="button" onClick={() => openSession(sender.id, hostId)}
      className="min-w-0 truncate rounded-sm text-left outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-focus"
    >
      {label}
    </button>
  ) : label;
  return <InfoRow icon={<GitBranchIcon />} title={title}>{text}</InfoRow>;
}

export function MessageEntry({ item, sessionId }: { item: UserMessageItem; sessionId: string }) {
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  const session = useSlice(sessionId, (slice) => slice.session);
  const first = useSlice(sessionId, (slice) => slice.items.find((entry) => entry.type === "userMessage")?.id === item.id);
  const wake = useSlice(sessionId, (slice) => wakeOf(slice.items, slice.pluginTurns, item));
  const assigner = assignerOf(session, !!first);
  const place = useSlice(sessionId, (slice) => (item.turnId ? slice.placeChanges[item.turnId] : undefined));
  const at = useSlice(sessionId, (slice) => (item.turnId ? slice.turnTimes[item.turnId]?.startedAt : undefined));
  const { origin } = item;
  const pluginWake = origin?.kind === "plugin" ? { pluginId: origin.pluginId! } : origin ? undefined : wake;
  const text = spokenText(item);
  const entry = pluginWake ? <PluginWake sessionId={sessionId} item={item} wake={pluginWake} />
    : origin ? <ChatInput origin={origin} text={item.text} sessionId={sessionId} hostId={hostId} />
    : item.replyFrom ? <FromChat source={{ sessionId: item.replyFrom, remote: false }} text={text} hostId={hostId} />
    : assigner ? <FromChat source={assigner} text={text} hostId={hostId} /> : (
    <div className="flex flex-col items-end gap-2">
      {item.attachments && hostId && <MessageAttachments hostId={hostId} attachments={item.attachments} />}
      {(text || item.references || item.remoteReferences) && (
        <div data-reveal={item.id} className="max-w-[76%]">
          <div className="selectable rounded-lg bg-mine px-3 py-2 break-words whitespace-pre-wrap text-fg shadow-1">
            {item.references?.map((id) => <SessionLink hostId={hostId} key={id} id={id} />)}
            {item.remoteReferences?.map(({ peerId, sessionId: id, title }) => <RemoteLink hostId={hostId} key={peerId + id} peerId={peerId} id={id} title={title} />)}
            <span>{text}</span>
            {/* 靠右下，最后一行放得下就接在后面。 */}
            {at !== undefined && <time dateTime={new Date(at).toISOString()} className="float-right mt-1.5 -mb-0.5 ml-3 text-micro text-fg-body tabular-nums select-none">{hourMinute(at)}</time>}
          </div>
        </div>
      )}
    </div>
  );
  if (place === undefined) return entry;
  return (
    <div className="space-y-2">
      <PlaceChange sessionId={sessionId} peerId={place} />
      {entry}
    </div>
  );
}
