import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { openSnapshot } from "@/state/panels";
import { StackIcon, ArrowBendUpLeftIcon, GitBranchIcon, PuzzlePieceIcon } from "@/components/ui/icons.gen";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { hourMinute } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { assignerOf, sentAt, spokenText, wakeOf, type MessageSource, type ReplyItem } from "@/lib/group-timeline";
import { peerName } from "@/lib/remote";
import { firstLine } from "@/lib/steps";
import { lineCount, splitMentions } from "@/lib/text";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { openDelegatedFrom, openPeerSession, openSession } from "@/state/actions";
import type { PluginTurn } from "@/state/session-reducer";
import { peerHostId, peerHostName, sessionHost, pluginName, titleOf, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { TextToggle } from "./brief";
import { LiveContext } from "./code-block";
import { useDelegatedTitle } from "./delegation-entries";
import { Markdown } from "./markdown";
import { MessageAttachments } from "./message-attachments";
import { InfoRow, WallNote } from "./row";
import { CopyButton } from "./sections";
import { ThreadContext, useExpanded } from "./scope";

function ReplyText({ message }: { message: AgentMessageItem }) {
  const text = useSmoothText(message.text, message.status === "running");
  const live = useContext(ThreadContext).liveTurns.includes(message.turnId);
  return <LiveContext value={live}><div data-reveal={message.id}><Markdown id={message.id} text={text} images /></div></LiveContext>;
}

/** 各段保留自己的 Markdown 和搜索定位。操作只在整轮结束后显示一次。 */
export function ReplyEntry({ item: { messages } }: { item: ReplyItem }) {
  return <div className="space-y-3">{messages.map(message => <ReplyText key={message.id} message={message} />)}</div>;
}

/** 插件唤醒轮的输入不是用户说的话，显示来源而不画成用户气泡。本轮 token 为本轮前后同一 Run 累计用量之差。 */
function PluginWake({ item, wake, sessionId, children }: {
  item: UserMessageItem; wake: Pick<PluginTurn, "pluginId" | "tokens">; sessionId: string; children: ReactNode;
}) {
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
      {children}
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
  return <WallNote icon={<><HostIcon hostId={hostId} className="size-icon" />{name && <LocalMark hostId={hostId} />}</>}>{name ? t("message.placeRemote", { name }) : t("message.placeLocal")}</WallNote>;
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

/** 来自其他对话的消息（话题首句、代回复、派出的任务首句、子 Agent 任务）。写明来源对话，可点击跳回。 */
function FromChat({ source, hostId, children }: { source: MessageSource; hostId?: string; children: ReactNode }) {
  const t = useT();
  const from = source.delegatedFrom;
  const sender = useApp((state) => state.sessions[source.sessionId]?.session);
  const delegated = useDelegatedTitle(from);
  const label = delegated ?? (sender ? t("message.chatInput", { name: titleOf(sender) })
    : t(source.remote ? "message.remoteInput" : "message.otherInput"));
  const open = from ? () => openDelegatedFrom(from, hostId)
    : !source.remote ? () => openSession(source.sessionId, hostId) : undefined;
  const title = from ? <>
    <LocalMark peerId={from.peerId} />
    <span className="min-w-0 truncate" title={label}>{label}</span>
  </> : label;
  return <InfoRow icon={from ? <ArrowBendUpLeftIcon /> : <GitBranchIcon />} title={title} onOpen={open}>{children}</InfoRow>;
}

/** 其他对话插进来的话，和派出的任务请求批准。查不到对方的名字时只写类别。 */
function ChatInput({ origin, sessionId, hostId, children }: {
  origin: NonNullable<UserMessageItem["origin"]>; sessionId: string; hostId?: string; children: ReactNode;
}) {
  const t = useT();
  const task = useSlice(sessionId, ({ items }) => {
    const item = items.find((entry) => entry.type === "delegation" && entry.delegation.id === origin.delegationId);
    return item?.type === "delegation" ? firstLine(item.task) : undefined;
  });
  const sender = useApp((state) => origin.sessionId && !origin.remote ? state.sessions[origin.sessionId]?.session : undefined);
  const label = origin.kind === "delegation"
    ? task ? t("message.approvalFrom", { name: task }) : t("message.approvalFromTask")
    : sender ? t("message.chatInput", { name: titleOf(sender) }) : t(origin.remote ? "message.remoteInput" : "message.otherInput");
  const open = origin.kind === "session" && sender ? () => openSession(sender.id, hostId) : undefined;
  return <InfoRow icon={<GitBranchIcon />} title={label} onOpen={open}>{children}</InfoRow>;
}

/** 正文很长时由虚拟列表按消息 ID 滚回，收起后原来的 DOM 可能已经卸载。 */
export const ReturnToMessage = createContext<(id: string) => void>(() => {});

function PartnerTag({ name }: { name: string }) {
  const t = useT();
  return <span data-partner title={t("pages.settings.partners")} className="rounded-sm bg-hover box-decoration-clone px-1 text-link">@{name}</span>;
}

function MessageText({ item, text, columns }: { item: UserMessageItem; text: string; columns: number }) {
  const { id, partners } = item;
  const key = `${id}/text`;
  const [open, setOpen] = useExpanded(key);
  const returnToMessage = useContext(ReturnToMessage);
  const long = useMemo(() => lineCount(text, columns, true) > 16, [text, columns]);
  const folded = long && !open;
  return (
    <>
      <span data-message-text data-folded={folded ? key : undefined} className={cn(long && "block", folded && "tn-clamp")}>
        {splitMentions(text, partners?.map(({ name }) => name) ?? []).map((part, at) => at % 2 ? <PartnerTag key={at} name={part} /> : part)}
      </span>
      {long && (
        <span className="flex flex-wrap items-center gap-1">
          <TextToggle open={open} onClick={() => {
            setOpen(!open);
            if (open) returnToMessage(id);
          }} />
          {folded && partners?.map(partner => <PartnerTag key={partner.id} name={partner.name} />)}
        </span>
      )}
    </>
  );
}

/** 消息内容：气泡和来源卡共用，保留附件、本机和远端引用与定位标记。 */
function MessageBody({ item, text, hostId, at, variant }: {
  item: UserMessageItem; text: string; hostId?: string; at?: number; variant: "bubble" | "card";
}) {
  const card = variant === "card";
  // 首次按最宽的消息估算。测可用宽度，避免短气泡因按钮出现和消失反复变宽变窄。
  const [columns, setColumns] = useState(card ? 52 : 35);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry!.contentRect.width;
      if (!width) return;
      // 气泡最宽为正文栏的七成，两边各有 14px 内边距。
      const available = card ? width : width * 0.7 - 28;
      setColumns(Math.max(1, Math.floor(available / parseFloat(getComputedStyle(node).fontSize))));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [card]);
  const hasBody = !!(text || item.references?.length || item.remoteReferences?.length || item.resourceReferences?.length);
  return (
    <div ref={measure} className={cn("flex flex-col gap-2 whitespace-normal", card ? "items-start" : "items-end")}>
      {!!item.attachments?.length && hostId && (
        <MessageAttachments hostId={hostId} attachments={item.attachments} align={card ? "start" : "end"} />
      )}
      {hasBody && (
        <div data-reveal={item.id} className={card ? "w-full" : "tn-mine-width"}>
          <div className={cn(
            "selectable break-words whitespace-pre-wrap",
            card ? "rounded-sm text-ui text-fg-subtle" : "rounded-lg rounded-br-sm bg-mine bg-linear-to-b from-mine-top to-mine px-3.5 py-2 text-fg shadow-mine",
          )}>
            {item.resourceReferences?.map(({ pluginId, kind, id, title }) => (
              pluginId === "artifacts" && kind === "artifact" && hostId
                ? <button type="button" key={id} onClick={() => openSnapshot(hostId, id, title)}
                    className="mr-1 inline-flex max-w-full items-center gap-1 rounded-full bg-card px-2 py-1 align-middle text-meta text-fg hover:bg-hover">
                    <StackIcon className="size-icon-sm shrink-0" /><span className="truncate">@{title}</span>
                  </button>
                : <span key={id} className="mr-1 text-meta">@{title}</span>
            ))}
            {item.references?.map((id) => <SessionLink hostId={hostId} key={id} id={id} />)}
            {item.remoteReferences?.map(({ peerId, sessionId: id, title }) => <RemoteLink hostId={hostId} key={peerId + id} peerId={peerId} id={id} title={title} />)}
            {text && <MessageText item={item} text={text} columns={columns} />}
          </div>
        </div>
      )}
      {!card && (text || at !== undefined) && (
        <div className="tn-message-meta tn-mine-meta -mt-1 ml-auto">
          {at !== undefined && <time dateTime={new Date(at).toISOString()}>{hourMinute(at)}</time>}
          {text && <CopyButton text={text} className="rounded-full" />}
        </div>
      )}
    </div>
  );
}

export function MessageEntry({ item, sessionId, wrapCard = node => node }: {
  item: UserMessageItem; sessionId: string; wrapCard?: (node: ReactNode) => ReactNode;
}) {
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  const session = useSlice(sessionId, (slice) => slice.session);
  const first = useSlice(sessionId, (slice) => slice.items.find((entry) => entry.type === "userMessage")?.id === item.id);
  const wake = useSlice(sessionId, (slice) => wakeOf(slice.items, slice.pluginTurns, item));
  const { origin } = item;
  // 其他电脑上派出它的对话后来补的话，来源和第一句一样写。
  const followUp = !!origin?.remote && origin.sessionId === session?.delegatedFrom?.sessionId;
  const assigner = assignerOf(session, !!first || followUp);
  const place = useSlice(sessionId, (slice) => (item.turnId ? slice.placeChanges[item.turnId] : undefined));
  const at = useSlice(sessionId, (slice) => sentAt(item, slice.items, slice.turnTimes));
  const pluginWake = origin?.kind === "plugin" ? { pluginId: origin.pluginId! } : origin ? undefined : wake;
  const text = spokenText(item);
  const hasCardBody = !!(text || item.references?.length || item.remoteReferences?.length || item.resourceReferences?.length || (item.attachments?.length && hostId));
  const cardBody = hasCardBody ? <MessageBody item={item} text={text} hostId={hostId} variant="card" /> : undefined;
  const incoming = pluginWake ? <PluginWake sessionId={sessionId} item={item} wake={pluginWake}>{cardBody}</PluginWake>
    : origin && !followUp ? <ChatInput origin={origin} sessionId={sessionId} hostId={hostId}>{cardBody}</ChatInput>
    : item.replyFrom ? <FromChat source={{ sessionId: item.replyFrom, remote: false }} hostId={hostId}>{cardBody}</FromChat>
    : assigner ? <FromChat source={assigner} hostId={hostId}>{cardBody}</FromChat>
    : undefined;
  // 来源卡的复制与时间放在卡片外部下方靠左，与 Agent 回复卡的 meta 行保持一致。
  const entry = incoming ? (
    <>
      {wrapCard(incoming)}
      {(text || at !== undefined) && (
        <div className="tn-message-meta mt-1">
          {text && <CopyButton text={text} className="rounded-full" />}
          {at !== undefined && <time dateTime={new Date(at).toISOString()}>{hourMinute(at)}</time>}
        </div>
      )}
    </>
  ) : <MessageBody item={item} text={text} hostId={hostId} at={at} variant="bubble" />;
  if (place === undefined) return entry;
  return (
    <div className="space-y-2">
      <PlaceChange sessionId={sessionId} peerId={place} />
      <div>{entry}</div>
    </div>
  );
}
