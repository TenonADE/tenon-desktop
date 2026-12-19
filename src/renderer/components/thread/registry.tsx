// 条目注册表：时间线条目类型 → 渲染组件。新增事件类型时在这里登记。
import type { ComponentType } from "react";
import type { ThreadItem } from "@/lib/group-timeline";
import { ApprovalCard } from "./approval-card";
import { MessageEntry } from "./message-entry";
import { NoticeRow, QuestionCard } from "./misc-entries";
import { ToolCard, ToolGroup } from "./tool-card";

type EntryProps<K extends ThreadItem["kind"]> = { item: Extract<ThreadItem, { kind: K }>; sessionId: string };

export const entryRegistry: { [K in ThreadItem["kind"]]: ComponentType<EntryProps<K>> } = {
  message: MessageEntry,
  tool: ToolCard,
  "tool-group": ToolGroup,
  approval: ApprovalCard,
  question: QuestionCard,
  notice: NoticeRow,
};

export function ThreadRow({ item, sessionId }: { item: ThreadItem; sessionId: string }) {
  const Entry = entryRegistry[item.kind] as ComponentType<{ item: ThreadItem; sessionId: string }>;
  return <Entry item={item} sessionId={sessionId} />;
}
