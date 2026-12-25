// 提问：待回答时是输入框上方的表单，回答后在消息流里留一张卡，保留问题和答案。
import { canRespondToItem, type QuestionItem } from "@tenonade/protocol";
import { CheckCircleIcon, CheckIcon, ClockIcon, XCircleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { answerQuestion } from "@/state/actions";
import { answeredElsewhere, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { elicitationAnswer } from "./elicitation-card";
import { cardClass, WaitingRow } from "./row";
import type { Translate } from "../../../shared/i18n";

function answerText(item: QuestionItem, t: Translate): string {
  if (item.elicitation) return elicitationAnswer(item, t);
  const answer = item.answer ?? item.submission?.answer;
  if (item.secret || !answer) return "";
  const labels = answer.selected.map((id) => item.options.find((option) => option.id === id)?.label ?? id);
  return [...labels, answer.text].filter(Boolean).join(t("common.sep"));
}

export function QuestionCard({ item }: { item: QuestionItem }) {
  const t = useT();
  const device = useApp((state) => answeredElsewhere(state, item.answeredOn));
  if (item.status === "pending" && !item.submission) return <WaitingRow />;
  const expired = item.status === "expired";
  const answer = answerText(item, t);
  return (
    <div className={cn(cardClass, "selectable px-4 pt-3 pb-3.5")}>
      <div className="flex items-center gap-2.5 font-medium text-fg [&_svg]:size-icon-toolbar [&_svg]:shrink-0">
        {item.submission ? <ClockIcon className="text-fg-subtle" /> : expired ? <XCircleIcon className="text-fg-subtle" /> : <CheckCircleIcon className="text-status-success" />}
        <span>{item.submission ? t(expired ? "question.unconfirmed" : "question.sending") : expired ? t("common.expired") : device ? t("question.answeredOn", { name: device }) : t("question.answered")}</span>
        {item.elicitation && (
          <span className="min-w-0 truncate font-normal text-fg-subtle">{t("mcp.from", { name: item.elicitation.serverName })}</span>
        )}
      </div>
      <div className="pt-1.5 pl-6.5">
        <div className="text-ui whitespace-pre-wrap text-fg-subtle">{item.prompt}</div>
        {answer && <div className="whitespace-pre-wrap text-fg">{answer}</div>}
      </div>
    </div>
  );
}

/** 选项（单选或多选）和自由输入可以同时使用。密文问题用密码框，提交后不再保留输入。 */
export function PlainQuestion({ item, sessionId }: { item: QuestionItem; sessionId: string }) {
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
    <div className="mt-1.5">
      <div className="selectable whitespace-pre-wrap text-fg">{item.prompt}</div>
      {item.options.some(({ description }) => description) ? (
        <div className="mt-2 space-y-0.5">
          {item.options.map(({ id, label, description }) => (
            <button
              key={id} type="button" aria-label={label} aria-description={description}
              aria-pressed={direct ? undefined : selected.includes(id)} onClick={() => toggle(id)}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 aria-pressed:bg-selected"
            >
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-medium text-fg">{label}</span>
                {description && <span className="block text-fg-muted">{description}</span>}
              </span>
              {selected.includes(id) && <CheckIcon className="mt-0.5 size-icon shrink-0 text-link" />}
            </button>
          ))}
        </div>
      ) : item.options.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {item.options.map((option) => (
            <Button
              key={option.id}
              variant={selected.includes(option.id) ? "primary" : "secondary"}
              aria-pressed={direct ? undefined : selected.includes(option.id)}
              onClick={() => toggle(option.id)}
            >
              {selected.includes(option.id) && <CheckIcon />}
              {option.label}
            </Button>
          ))}
        </div>
      )}
      {!direct && (
        <div className="mt-2.5 flex items-center gap-1.5">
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
              className="selectable h-button min-w-0 flex-1 rounded-md bg-raised px-2.5 text-ui outline-none placeholder:text-fg-subtle focus:inset-ring-2 focus:inset-ring-focus"
            />
          )}
          <Button variant="primary" className="ml-auto" disabled={!valid} onClick={() => submit()}>
            {t("common.submit")}
          </Button>
        </div>
      )}
    </div>
  );
}
