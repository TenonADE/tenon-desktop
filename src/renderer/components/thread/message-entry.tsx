import { useSmoothText } from "@/lib/use-smooth-text";
import type { MessageEntry as Entry } from "@/state/session-reducer";
import { Markdown } from "./markdown";

function AssistantMessage({ item }: { item: Entry }) {
  const text = useSmoothText(item.text, item.streaming);
  return (
    <div className="py-1.5">
      <Markdown text={text} />
      {item.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-fg-subtle align-middle" />}
    </div>
  );
}

export function MessageEntry({ item }: { item: Entry }) {
  if (item.role === "assistant") return <AssistantMessage item={item} />;
  return (
    <div className="flex justify-end py-1.5">
      <div className="selectable max-w-[85%] rounded-xl bg-hover px-3 py-2 whitespace-pre-wrap">{item.text}</div>
    </div>
  );
}
