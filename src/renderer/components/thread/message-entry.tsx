import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSmoothText } from "@/lib/use-smooth-text";
import { forkSession } from "@/state/actions";
import { useApp } from "@/state/store";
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

export function MessageEntry({ item, sessionId }: { item: UserMessageItem | AgentMessageItem; sessionId: string }) {
  if (item.type === "agentMessage") return <AgentMessage item={item} sessionId={sessionId} />;
  return (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}
