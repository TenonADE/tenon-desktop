import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { WorkbenchLink } from "../workbench-link";
import { ArrowBendUpLeftIcon, GitBranchIcon, PuzzlePieceIcon } from "@/components/ui/icons.gen";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { hourMinute } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { assignerOf, sentAt, spokenText, wakeOf, type MessageSource, type ReplyItem } from "@/lib/group-timeline";
import { peerName } from "@/lib/remote";
import { firstLine } from "@/lib/steps";
import { lineCount, sentMentionStarts, splitMentions } from "@/lib/text";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { openDelegatedFrom, openPeerSession, openSession } from "@/state/actions";
import type { Mention } from "@/state/outbox";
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

/** 跨机引用带着发送时的标题。本机只存了 ID，按输入时的规则从会话列表取标题。 */
function useSessionMentions(item: UserMessageItem, text: string) {
  const targets = useMemo<Mention[]>(() => [
    ...(item.references ?? []).map(id => ({ id, title: "" })),
    ...(item.remoteReferences ?? []).map(({ sessionId: id, peerId, title = "" }) => ({ id, peerId, title })),
  ], [item.references, item.remoteReferences]);
  const titles = useApp(useShallow(state => !targets.length ? undefined : targets.map(({ id, title }) => {
    const session = state.sessions[id]?.session;
    return title || (session?.title ? titleOf(session).replace(/\s+/g, " ").trim() : "");
  })));
  return useMemo(() => {
    if (!titles) return [];
    const starts = sentMentionStarts(text, titles, [
      ...(item.partners ?? []).map(p => p.name),
      ...(item.resourceReferences ?? []).map(r => r.title),
    ]);
    return targets.map((target, i) => ({ ...target, title: titles[i]!, start: starts[i] }))
      .sort((a, b) => (a.start ?? text.length) - (b.start ?? text.length));
  }, [targets, titles, text, item.partners, item.resourceReferences]);
}

function SessionLink({ mention: { id, peerId, title, start }, hostId, inline = false, hidden = false }: {
  mention: Mention; hostId?: string; inline?: boolean; hidden?: boolean;
}) {
  const t = useT();
  const computer = useApp(state => peerId ? peerHostName(state, peerId) : hostId && state.hosts[hostId]?.name);
  const label = "@" + (title || t("common.unnamedSession"));
  const name = peerId ? `${label} · ${computer}` : label;
  const hint = peerId && computer ? t("composer.remoteMention", { name: computer }) : computer;
  const open = () => openPeerSession(id, hostId, peerId);
  if (!inline) return (
    <button type="button" title={hint} onClick={open} className="block max-w-full truncate rounded-sm bg-hover px-2 text-left text-meta text-link hover:underline">
      {name}
    </button>
  );
  // 普通行内元素可以跟着前后文字换行，长标题也不会把整段挤到下一行。
  return <span data-reference={start} role="button" tabIndex={hidden ? -1 : 0} aria-hidden={hidden || undefined}
    aria-label={name} title={hint} className="cursor-pointer rounded-sm box-decoration-clone text-link hover:bg-hover focus-visible:bg-hover"
    onClick={() => { if (window.getSelection()?.isCollapsed !== false) open(); }}
    onKeyDown={event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    }}>{label}</span>;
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

function MessageText({ item, text, columns, hostId }: { item: UserMessageItem; text: string; columns: number; hostId?: string }) {
  const { id, partners } = item;
  const key = `${id}/text`;
  const [open, setOpen] = useExpanded(key);
  const returnToMessage = useContext(ReturnToMessage);
  const long = useMemo(() => lineCount(text, columns, true) > 16, [text, columns]);
  const folded = long && !open;
  const refs = useSessionMentions(item, text);
  const [hidden, setHidden] = useState<number[]>([]);
  // 以实际折行位置为准，只为被裁掉的链接补入口。
  const measure = useCallback((node: HTMLSpanElement | null) => {
    if (!node || !folded || !refs.length) return;
    const observer = new ResizeObserver(() => {
      const bottom = node.getBoundingClientRect().bottom;
      setHidden(Array.from(node.querySelectorAll<HTMLElement>("[data-reference]"))
        .filter(link => link.getBoundingClientRect().bottom > bottom)
        .map(link => Number(link.dataset.reference)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [folded, refs]);
  const partnerNames = partners?.map(({ name }) => name) ?? [];
  const plain = (value: string) => splitMentions(value, partnerNames)
    .map((part, at) => at % 2 ? <PartnerTag key={at} name={part} /> : part);
  const body: ReactNode[] = [];
  let offset = 0;
  for (const ref of refs) {
    const start = ref.start;
    if (start === undefined) continue;
    body.push(plain(text.slice(offset, start)), <SessionLink key={start} mention={ref} hostId={hostId} inline hidden={folded && hidden.includes(start)} />);
    offset = start + ref.title.length + 1;
  }
  body.push(plain(text.slice(offset)));
  const below = refs.filter(r => r.start === undefined || (folded && hidden.includes(r.start)));
  return (
    <>
      {text && <span ref={measure} data-message-text data-folded={folded ? key : undefined} className={cn(long && "block", folded && "tn-clamp")}>{body}</span>}
      {long && (
        <span className="flex flex-wrap items-center gap-1">
          <TextToggle open={open} onClick={() => {
            setOpen(!open);
            if (open) returnToMessage(id);
          }} />
          {folded && partners?.map(partner => <PartnerTag key={partner.id} name={partner.name} />)}
        </span>
      )}
      {below.length > 0 && (
        <span className={cn("flex flex-wrap gap-1", text && "mt-1")}>
          {below.map(ref => <SessionLink key={ref.peerId + "/" + ref.id} mention={ref} hostId={hostId} />)}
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
  const hasBody = !!(text || item.references?.length || item.remoteReferences?.length);
  return (
    <div ref={measure} className={cn("flex flex-col gap-2 whitespace-normal", card ? "items-start" : "items-end")}>
      {!!item.attachments?.length && hostId && (
        <MessageAttachments hostId={hostId} attachments={item.attachments} align={card ? "start" : "end"} />
      )}
      {item.resourceReferences?.map(({ pluginId, kind, id, title, source }) => (
        <div key={JSON.stringify([pluginId, kind, source?.deviceId, id])} className={cn("flex min-w-0 rounded-md bg-card px-3 py-2 text-fg", card ? "max-w-full" : "tn-mine-width shadow-card")}>
          {pluginId === "workbench" && hostId && (kind === "todo" || kind === "note" || kind === "artifact")
            ? <WorkbenchLink hostId={hostId} deviceId={source?.deviceId} name={source?.name} kind={kind} id={id} title={title} card={kind !== "artifact"} />
            : <span className="truncate text-meta">@{title}</span>}
        </div>
      ))}
      {hasBody && (
        <div data-reveal={item.id} className={card ? "w-full" : "tn-mine-width"}>
          <div className={cn(
            "selectable break-words whitespace-pre-wrap",
            card ? "rounded-sm text-ui text-fg-subtle" : "rounded-lg rounded-br-sm bg-mine bg-linear-to-b from-mine-top to-mine px-3.5 py-2 text-fg shadow-mine",
          )}>
            <MessageText item={item} text={text} columns={columns} hostId={hostId} />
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
