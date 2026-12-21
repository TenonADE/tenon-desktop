import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { GitBranch, Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSmoothText } from "@/lib/use-smooth-text";
import { forkSession } from "@/state/actions";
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

/** 插件唤醒轮的输入不是用户说的话，显示来源而不画成用户气泡。 */
function PluginWake({ item, pluginId }: { item: UserMessageItem; pluginId: string }) {
  const name = useApp((state) => pluginName(state.plugins, pluginId));
  return (
    <div className="py-1.5 text-fg-muted">
      <div className="flex h-7 items-center gap-2 px-1.5 text-xs [&_svg]:size-3.5">
        <Puzzle />
        <span>{name} 唤醒</span>
      </div>
      <div className="selectable ml-7 rounded-md border border-line-subtle px-3 py-2 text-xs whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}

export function MessageEntry({ item, sessionId }: { item: UserMessageItem | AgentMessageItem; sessionId: string }) {
  const wakeBy = useSlice(sessionId, (slice) => (item.turnId ? slice.pluginTurns[item.turnId] : undefined));
  if (item.type === "agentMessage") return <AgentMessage item={item} sessionId={sessionId} />;
  if (wakeBy) return <PluginWake item={item} pluginId={wakeBy} />;
  return (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}
