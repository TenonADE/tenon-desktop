import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { GitBranch, Laptop, Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { peerName } from "@/lib/remote";
import { formatTokens } from "@/lib/runtime-status";
import { useSmoothText } from "@/lib/use-smooth-text";
import { forkSession } from "@/state/actions";
import type { PluginTurn } from "@/state/session-reducer";
import { pluginName, useApp, useSlice } from "@/state/store";
import { Markdown } from "./markdown";

/** 可写、空闲的会话可以从已完成的回复处分叉。 */
function ForkButton({ item, sessionId }: { item: AgentMessageItem; sessionId: string }) {
  const allowed = useApp((state) => {
    const slice = state.sessions[sessionId];
    return !!slice?.session && !slice.session.readOnly && slice.activeTurnId === undefined && !slice.sending;
  });
  if (!allowed || item.status !== "completed") return null;
  return (
    <Button
      size="sm" variant="ghost" aria-label="从这里分叉"
      className="absolute -bottom-2 right-0 bg-app opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      onClick={() => void forkSession(sessionId, { kind: "item", id: item.id })}
    >
      <GitBranch />从这里分叉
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
  const name = useApp((state) => pluginName(state.plugins, wake.pluginId));
  const { tokens } = wake;
  return (
    <div className="py-1.5 text-fg-muted">
      <div className="flex h-7 items-center gap-2 px-1.5 text-xs [&_svg]:size-3.5">
        <Puzzle />
        <span>{name} 唤醒</span>
        {tokens && (
          <span className="tabular-nums text-fg-subtle">
            · 本轮输入 {formatTokens(tokens.inputTokens)} · 输出 {formatTokens(tokens.outputTokens)} tokens
          </span>
        )}
      </div>
      <div className="selectable ml-7 rounded-md border border-line-subtle px-3 py-2 text-xs whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}

/** 这一轮换了运行的机器：在其他电脑上，或回到本机。 */
function PlaceChange({ peerId }: { peerId: string | null }) {
  const name = useApp((state) => (peerId ? peerName(peerId, state.peers, state.remoteRuntimes) : undefined));
  return (
    <div className="flex h-7 items-center gap-2 px-1.5 text-xs text-fg-muted [&_svg]:size-3.5">
      <Laptop />
      <span>{name ? `以下在 ${name} 上运行 · 镜像` : "以下回到本机运行"}</span>
    </div>
  );
}

export function MessageEntry({ item, sessionId }: { item: UserMessageItem | AgentMessageItem; sessionId: string }) {
  const wake = useSlice(sessionId, (slice) => (item.turnId ? slice.pluginTurns[item.turnId] : undefined));
  const place = useSlice(sessionId, (slice) => (item.turnId ? slice.placeChanges[item.turnId] : undefined));
  if (item.type === "agentMessage") return <AgentMessage item={item} sessionId={sessionId} />;
  const entry = wake ? <PluginWake item={item} wake={wake} /> : (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">{item.text}</div>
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
