import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { GitBranch, Laptop, Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { peerName } from "@/lib/remote";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { forkSession, openSession } from "@/state/actions";
import type { PluginTurn } from "@/state/session-reducer";
import { pluginName, useApp, useSlice } from "@/state/store";
import { Markdown } from "./markdown";
import { useT } from "@/i18n";

/** 可写、空闲的会话可以从已完成的回复处分叉。 */
function ForkButton({ item, sessionId }: { item: AgentMessageItem; sessionId: string }) {
  const t = useT();
  const allowed = useApp((state) => {
    const slice = state.sessions[sessionId];
    return !!slice?.session && !slice.session.readOnly && slice.activeTurnId === undefined && !slice.sending;
  });
  if (!allowed || item.status !== "completed") return null;
  return (
    <Button
      size="sm" variant="ghost" aria-label={t("message.forkHere")}
      className="absolute -bottom-2 right-0 bg-app opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      onClick={() => void forkSession(sessionId, { kind: "item", id: item.id })}
    >
      <GitBranch />{t("message.forkHere")}
    </Button>
  );
}

function AgentMessage({ item, sessionId }: { item: AgentMessageItem; sessionId: string }) {
  const streaming = item.status === "running";
  const text = useSmoothText(item.text, streaming);
  return (
    <div className="group relative py-1.5">
      <Markdown text={text} />
      {streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-fg-subtle align-middle" />}
      <ForkButton item={item} sessionId={sessionId} />
    </div>
  );
}

/** 插件唤醒轮的输入不是用户说的话，显示来源而不画成用户气泡。本轮 token 为本轮前后同一 Run 累计用量之差。 */
function PluginWake({ item, wake }: { item: UserMessageItem; wake: PluginTurn }) {
  const t = useT();
  const name = useApp((state) => pluginName(state.plugins, wake.pluginId));
  const { tokens } = wake;
  return (
    <div className="py-1.5 text-fg-muted">
      <div className="flex h-7 items-center gap-2 px-1.5 text-xs [&_svg]:size-3.5">
        <Puzzle />
        <span>{t("message.pluginWake", { name })}</span>
        {tokens && (
          <span className="tabular-nums text-fg-subtle">
            · {t("message.wakeTokens", { input: formatTokens(tokens.inputTokens), output: formatTokens(tokens.outputTokens) })}
          </span>
        )}
      </div>
      <div className="selectable ml-7 rounded-md border border-line-subtle px-3 py-2 text-xs whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}

/** 这一轮换了运行的机器：在其他电脑上，或回到本机。 */
function PlaceChange({ peerId }: { peerId: string | null }) {
  const t = useT();
  const name = useApp((state) => (peerId ? peerName(peerId, state.peers, state.remoteRuntimes) : undefined));
  return (
    <div className="flex h-7 items-center gap-2 px-1.5 text-xs text-fg-muted [&_svg]:size-3.5">
      <Laptop />
      <span>{name ? t("message.placeRemote", { name }) : t("message.placeLocal")}</span>
    </div>
  );
}

function SessionLink({ id, reply = false }: { id: string; reply?: boolean }) {
  const t = useT();
  const title = useApp((state) => state.sessions[id]?.session?.title) || id;
  return (
    <button type="button" title={id} onClick={() => openSession(id)}
      className="block max-w-full truncate text-left text-xs text-accent hover:underline">
      {reply ? t("message.replyFrom", { title }) : "@" + title}
    </button>
  );
}

export function MessageEntry({ item, sessionId }: { item: UserMessageItem | AgentMessageItem; sessionId: string }) {
  const wake = useSlice(sessionId, (slice) => (item.turnId ? slice.pluginTurns[item.turnId] : undefined));
  const place = useSlice(sessionId, (slice) => (item.turnId ? slice.placeChanges[item.turnId] : undefined));
  if (item.type === "agentMessage") return <AgentMessage item={item} sessionId={sessionId} />;
  const entry = wake ? <PluginWake item={item} wake={wake} /> : (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">
        {item.references?.map((id) => <SessionLink key={id} id={id} />)}
        {item.replyFrom && <SessionLink id={item.replyFrom} reply />}
        <span>{item.text}</span>
      </div>
    </div>
  );
  if (place === undefined) return entry;
  return (
    <>
      <PlaceChange peerId={place} />
      {entry}
    </>
  );
}
