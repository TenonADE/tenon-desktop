// 提问：待回答时是输入框上方的表单，回答后在消息流里收成一行，点开看原问题。
import { Collapsible } from "@base-ui/react/collapsible";
import { canRespondToItem, type QuestionItem } from "@tenonade/protocol";
import { CheckCircleIcon, CheckIcon, ClockIcon, SkipForwardIcon, XCircleIcon } from "@/components/ui/icons.gen";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { answerQuestion, skipQuestion } from "@/state/actions";
import { answeredElsewhere, sessionHost, sessionLive, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { elicitationAnswer } from "./elicitation-card";
import { cardClass, IconChip, OpenCaret, openRowClass, WaitingRow } from "./row";
import { Fold, useExpanded } from "./scope";
import type { Translate } from "../../../shared/i18n";

function answerText(item: QuestionItem, t: Translate): string {
  if (item.elicitation) return elicitationAnswer(item, t);
  const answer = item.answer ?? item.submission?.answer;
  if (item.secret || !answer) return "";
  const labels = answer.selected.map((id) => item.options.find((option) => option.id === id)?.label ?? id);
  return [...labels, answer.text].filter(Boolean).join(t("common.sep"));
}

export function SkipQuestionButton({ sessionId, id }: { sessionId: string; id: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const supported = useApp(state => sessionHost(state, sessionId)?.features.questionSkipping);
  const online = useApp(state => sessionLive(state, sessionId));
  if (!supported) return null;
  return (
    <Button size="sm" variant="ghost" className="-my-1 ml-auto text-fg-muted" disabled={busy || !online} onClick={async () => {
      setBusy(true);
      await skipQuestion(sessionId, id);
      setBusy(false);
    }}>
      {t("question.skip")}
    </Button>
  );
}

/** 处理过的提问收成一行，点开看原题。 */
export function AnsweredRow({ id, label, answer = "", children, skipped, sending }: {
  id: string; label: string; answer?: string; children: ReactNode; skipped?: boolean; sending?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useExpanded(id);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} className="text-ui text-fg-muted">
      <Collapsible.Trigger className={cn(openRowClass, "transition-colors hover:text-fg")}>
        <IconChip>{skipped ? <SkipForwardIcon /> : sending ? <ClockIcon /> : <CheckCircleIcon className="text-status-success" />}</IconChip>
        <span className="min-w-0 truncate group-data-[panel-open]:py-1 group-data-[panel-open]:break-words group-data-[panel-open]:whitespace-pre-wrap">
          {answer && !(skipped && open) ? t("question.answer", { label, answer }) : label}
        </span>
        <OpenCaret />
      </Collapsible.Trigger>
      <Fold><div className="selectable ml-after-chip pb-1">{children}</div></Fold>
    </Collapsible.Root>
  );
}

export function QuestionCard({ item }: { item: QuestionItem }) {
  const t = useT();
  const device = useApp((state) => answeredElsewhere(state, item.answeredOn));
  if (item.status === "pending" && !item.submission) return <WaitingRow question={!item.elicitation} />;
  if (item.skipped) return (
    <AnsweredRow id={item.id} label={t("question.skipped")} answer={item.prompt} skipped>
      <p className="whitespace-pre-wrap">{item.prompt}</p>
    </AnsweredRow>
  );
  const expired = item.status === "expired";
  const answer = answerText(item, t);
  const from = item.elicitation && t("mcp.from", { name: item.elicitation.serverName });
  if (!item.submission && !expired) {
    return (
      <AnsweredRow id={item.id} label={device ? t("question.answeredOn", { name: device }) : t("question.answered")} answer={answer}>
        {from && <p className="text-fg-subtle">{from}</p>}
        <p className="whitespace-pre-wrap">{item.prompt}</p>
      </AnsweredRow>
    );
  }
  return (
    <div className={cn(cardClass, "selectable p-3")}>
      <div className="flex items-center gap-2 font-medium text-fg [&_svg]:size-icon [&_svg]:shrink-0">
        {item.submission ? <ClockIcon className="text-fg-subtle" /> : <XCircleIcon className="text-fg-subtle" />}
        <span>{item.submission ? t(expired ? "question.unconfirmed" : "question.sending") : t("common.expired")}</span>
        {from && <span className="min-w-0 truncate font-normal text-fg-subtle">{from}</span>}
      </div>
      <div className="pt-1 pl-after-icon">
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
    <div data-keep-window={text || selected.length ? "" : undefined} className="mt-2">
      <div className="selectable whitespace-pre-wrap text-fg">{item.prompt}</div>
      {item.options.some(({ description }) => description) ? (
        <div className="mt-2 space-y-0.5">
          {item.options.map(({ id, label, description }) => (
            <button
              key={id} type="button" aria-label={label} aria-description={description}
              aria-pressed={direct ? undefined : selected.includes(id)} onClick={() => toggle(id)}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 aria-pressed:bg-selected"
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
        <div className="mt-3 flex flex-wrap gap-2">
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
        <div className="mt-3 flex items-center gap-2">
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
              className={cn(inputClass, "flex-1")}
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
