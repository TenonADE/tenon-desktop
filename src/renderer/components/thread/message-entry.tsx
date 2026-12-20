import type { AgentMessageItem, UserMessageItem } from "@tenonade/protocol";
import { useSmoothText } from "@/lib/use-smooth-text";
import { Markdown } from "./markdown";

function AgentMessage({ item }: { item: AgentMessageItem }) {
  const streaming = item.status === "running";
  const text = useSmoothText(item.text, streaming);
  return (
    <div className="py-1.5">
      <Markdown text={text} />
      {streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-fg-subtle align-middle" />}
    </div>
  );
}

export function MessageEntry({ item }: { item: UserMessageItem | AgentMessageItem }) {
  if (item.type === "agentMessage") return <AgentMessage item={item} />;
  return (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}
