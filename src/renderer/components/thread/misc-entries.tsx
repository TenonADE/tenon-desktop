import {
  canRespondToItem,
  type CompactionItem,
  type ErrorItem,
  type ItemStatus,
  type NoticeItem,
  type PlanItem,
  type PluginActivityItem,
  type QuestionItem,
  type ReasoningItem,
  type SubagentItem,
} from "@tenonade/protocol";
import { Bot, Brain, Check, ListTodo, MessageCircleQuestion, Minimize2, Puzzle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { answerQuestion } from "@/state/actions";
import { pluginName, useApp } from "@/state/store";
import { ElicitationCard } from "./elicitation-card";
import { useT } from "@/i18n";
import type { Translate } from "../../../shared/i18n";

export function NoticeRow({ item }: { item: NoticeItem | ErrorItem }) {
  const error = item.type === "error";
  return (
    <div className={cn("selectable py-1.5 text-center text-xs", error ? "text-status-error" : "text-fg-subtle")}>
      {error ? item.message : item.text}
    </div>
  );
}

/** 思考、子 agent、压缩等次要条目共用的一小块：图标 + 一行标题，下面可选一段弱化正文。 */
function InfoRow({ icon, title, children }: { icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="py-0.5 text-fg-muted">
      <div className="flex h-7 min-w-0 items-center gap-2 px-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
        {icon}
        <span className="min-w-0 truncate text-xs">{title}</span>
      </div>
      {children && <div className="selectable ml-7 text-xs whitespace-pre-wrap text-fg-subtle">{children}</div>}
    </div>
  );
}

/** 插件在准备工作区或轮次钩子里的活动：一行显示插件名、阶段、状态和最新进度。 */
export function PluginActivityRow({ item }: { item: PluginActivityItem }) {
  const t = useT();
  const name = useApp((state) => pluginName(state.plugins, item.pluginId));
  const parts = [name, t(`pluginActivity.${item.phase}`), t(`pluginActivity.${item.status}`), item.message].filter(Boolean);
  return (
    <InfoRow icon={<Puzzle className={item.status === "failed" ? "text-status-error" : undefined} />} title={parts.join(" · ")} />
  );
}

export function ReasoningRow({ item }: { item: ReasoningItem }) {
  const t = useT();
  return (
    <InfoRow icon={<Brain />} title={t(item.status === "running" ? "reasoning.running" : "reasoning.done")}>
      {item.text}
    </InfoRow>
  );
}

const STEP_MARK: Record<ItemStatus, string> = { pending: "○", running: "◐", completed: "●", failed: "✕", cancelled: "–" };

export function PlanBlock({ item }: { item: PlanItem }) {
  const t = useT();
  return (
    <InfoRow icon={<ListTodo />} title={item.text ? t("plan.titleWithText", { text: item.text }) : t("plan.title")}>
      {item.steps.length > 0 && item.steps.map((step) => `${STEP_MARK[step.status]} ${step.text}`).join("\n")}
    </InfoRow>
  );
}

export function SubagentRow({ item }: { item: SubagentItem }) {
  const t = useT();
  // 取不到任务原文时只有失败原因。
  const summary = item.task.split("\n", 1)[0] || item.reason;
  return <InfoRow icon={<Bot />} title={t("subagent.title", { status: t(`item.${item.status}`), summary: summary ?? "" })} />;
}

export function CompactionRow({ item }: { item: CompactionItem }) {
  const t = useT();
  const tokens =
    item.beforeTokens !== undefined && item.afterTokens !== undefined
      ? ` · ${item.beforeTokens} → ${item.afterTokens} tokens`
      : "";
  return (
    <InfoRow icon={<Minimize2 />} title={`${t(item.status === "running" ? "compaction.running" : "compaction.done")}${tokens}`}>
      {item.summary}
    </InfoRow>
  );
}

function answerText(item: QuestionItem, t: Translate): string {
  if (item.secret || !item.answer) return t("question.answered");
  const labels = item.answer.selected.map((id) => item.options.find((option) => option.id === id)?.label ?? id);
  return t("question.answeredWith", { answer: [...labels, item.answer.text].filter(Boolean).join(t("common.sep")) });
}

/** 提问卡：选项（单选或多选）和自由输入可以同时使用。密文问题用密码框，提交后不再保留输入。MCP 表单和网址另行渲染。 */
export function QuestionCard({ item, sessionId }: { item: QuestionItem; sessionId: string }) {
  if (item.elicitation) return <ElicitationCard item={item} sessionId={sessionId} />;
  return <PlainQuestion item={item} sessionId={sessionId} />;
}

function PlainQuestion({ item, sessionId }: { item: QuestionItem; sessionId: string }) {
  const t = useT();
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  // 密文原样提交，不裁剪空白。
  const answer = { selected, text: item.secret ? text : text.trim() };
  const valid = canRespondToItem(item, { type: "AnswerQuestion", sessionId, questionId: item.id, answer });
  // 只有单选、不能自填时，点选项即提交。
  const direct = !item.multiSelect && !item.allowFreeText;

  const submit = (value = answer) => {
    void answerQuestion(sessionId, item.id, value);
    setSelected([]);
    setText("");
  };
  const toggle = (id: string) => {
    if (direct) return submit({ selected: [id], text: "" });
    if (selected.includes(id)) return setSelected(selected.filter((other) => other !== id));
    setSelected(item.multiSelect ? [...selected, id] : [id]);
  };

  return (
    <div className="py-1.5">
      <div className="rounded-lg border border-line p-3">
        <div className="flex items-center gap-1.5">
          <MessageCircleQuestion className="size-3.5 shrink-0 text-fg-muted" />
          <span className="selectable">{item.prompt}</span>
        </div>
        {item.status !== "pending" ? (
          <div className="selectable mt-1.5 text-xs text-fg-muted">{item.status === "expired" ? t("common.expired") : answerText(item, t)}</div>
        ) : (
          <>
            {item.options.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {item.options.map((option) => (
                  <Button
                    key={option.id}
                    size="sm"
                    variant={selected.includes(option.id) ? "primary" : "secondary"}
                    aria-pressed={direct ? undefined : selected.includes(option.id)}
                    title={option.description}
                    onClick={() => toggle(option.id)}
                  >
                    {selected.includes(option.id) && <Check />}
                    {option.label}
                  </Button>
                ))}
              </div>
            )}
            {!direct && (
              <div className="mt-2 flex items-center gap-1.5">
                {item.allowFreeText && (
                  <input
                    type={item.secret ? "password" : "text"}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing && valid) submit();
                    }}
                    aria-label={t("question.answerLabel")}
                    autoComplete="off"
                    placeholder={t(item.secret ? "question.secretPlaceholder" : "question.placeholder")}
                    className="selectable h-6 min-w-0 flex-1 rounded-md border border-line bg-raised px-2 text-xs outline-none focus:border-line-strong placeholder:text-fg-subtle"
                  />
                )}
                <Button size="sm" variant="primary" className="ml-auto" disabled={!valid} onClick={() => submit()}>
                  {t("common.submit")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
