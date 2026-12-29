import type { QuestionBatchItem } from "@tenonade/protocol";
import { SkipForwardIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { cardFieldClass, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { isAnswered, resultOf, type Pick } from "@/lib/question-batch";
import { sendInput } from "@/state/actions";
import { setAnswers } from "@/state/outbox";
import { sessionHost, sessionOnline, uploads, useApp } from "@/state/store";
import { AnsweredRow } from "./question-card";
import { cardClass, WaitDot } from "./row";

type Props = { item: QuestionBatchItem; sessionId: string };

/** Agent 一次提的几个问题。等待时可以逐题选，回答后收成一行，跳过的只留问题。 */
export function QuestionBatchCard(props: Props) {
  return <div data-reveal={props.item.id} className="@container">{props.item.status === "pending" ? <Waiting {...props} /> : <Settled {...props} />}</div>;
}

const optionClass = "grid grid-cols-[var(--tn-size-icon)_minmax(0,1fr)] items-start gap-x-2 rounded-sm px-2 py-2 group-enabled:hover:bg-hover has-[[type=radio]:checked]:bg-selected";
const radioClass = "mt-[calc((1lh-var(--tn-size-icon))/2)] size-icon appearance-none rounded-full border-[1.5px] border-fg-subtle outline-none checked:border-[4.5px] checked:border-link focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-code-surface";

function Waiting({ item: { id, questions }, sessionId }: Props) {
  const t = useT();
  const host = useApp((state) => sessionHost(state, sessionId));
  const online = useApp((state) => sessionOnline(state, sessionId));
  const input = host?.inputs[sessionId];
  // 交出去还没确认的回答仍显示在卡上，不能再改。
  const posted = host?.outbox[sessionId]?.items.find((entry) => entry.answers?.itemId === id);
  const draft = posted?.answers ?? input?.answers;
  const picks = questions.map((_, index): Pick => (draft?.itemId === id ? draft.picks[index] : undefined) ?? {});
  const uploading = uploads((state) => !!input?.attachments?.some((file) => state[file.id]));

  const answered = picks.map((pick) => isAnswered(resultOf(pick)));
  const count = answered.filter(Boolean).length;
  const left = questions.length - count;
  const save = (next: Pick[]) => setAnswers(sessionId, { itemId: id, picks: next });
  const set = (at: number, change: Pick) => save(picks.map((pick, index) => (index === at ? { ...pick, ...change } : pick)));

  const radio = (at: number, choice: number | "own") => {
    const checked = picks[at]!.choice === choice;
    const clear = () => set(at, { choice: undefined });
    return {
      type: "radio", name: `${id}:${at}`, checked, className: radioClass,
      onChange: () => set(at, { choice }),
      // 已选中的再点一次或按空格取消，浏览器这时不触发 change。
      onClick: checked ? clear : undefined,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== " " || !checked) return;
        event.preventDefault();
        clear();
      },
    } as const;
  };

  return (
    <section aria-label={t("batch.waiting", { count: questions.length })} className={cn(cardClass, "tn-pending")}>
      <div className="flex items-center gap-2 px-3 pt-3 text-ui font-medium text-status-waiting">
        <WaitDot />{t("batch.waiting", { count: questions.length })}
      </div>
      {questions.map(({ question, options }, at) => (
        <fieldset key={question} disabled={!!posted || !host?.features.questionBatches} className="group min-w-0 px-1 pt-4">
          <legend className="selectable float-left w-full px-2 pb-2 text-title break-words text-fg">{at + 1}. {question}</legend>
          {options.map(({ label, description }, index) => (
            <label key={label} className={cn(optionClass, "clear-both")}>
              <input {...radio(at, index)} />
              <span className="min-w-0 break-words text-fg">
                <span className="font-semibold">{label}</span>{index === 0 && <span className="ml-2 text-meta font-medium whitespace-nowrap text-fg-muted">{t("batch.recommended")}</span>}
                <span className="mt-1 block text-fg-muted leading-(--tn-type-body-line)">{description}</span>
              </span>
            </label>
          ))}
          <div className={cn(optionClass, "items-center")}>
            <input {...radio(at, "own")} aria-label={t("batch.own")} />
            <input
              type="text" aria-label={t("batch.ownOf", { question })} placeholder={t("batch.own")} maxLength={2000} value={picks[at]!.text ?? ""}
              onClick={() => set(at, { choice: "own" })}
              onChange={(event) => set(at, { choice: "own", text: event.target.value })}
              className={cn(fieldClass, cardFieldClass, "selectable h-button-sm w-full bg-raised")}
            />
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2 p-3">
        <span className="min-w-0 flex-1 text-ui text-fg-muted @max-[560px]:basis-full @max-[560px]:empty:hidden">
          {posted ? !posted.sent && t("batch.queued") : uploading ? t("attach.wait") : count > 0 && left > 0 && t("batch.left", { count: left })}
        </span>
        {!posted && (
          <>
            <Button variant="primary" disabled={!online || uploading || count === 0} onClick={() => void sendInput(sessionId)}>
              {count && left ? t("batch.send", { count }) : t("composer.send")}
            </Button>
            {left > 0 && (
              <Button variant="raised" disabled={!online || uploading || !host?.features.questionBatches} onClick={() => {
                save(picks.map((pick, index) => (answered[index] ? pick : { ...pick, choice: 0 })));
                void sendInput(sessionId);
              }}>
                {t(count ? "batch.rest" : "batch.all")}
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Settled({ item: { id, questions, results } }: Props) {
  const t = useT();
  if (!results) {
    return (
      <section className={cn(cardClass, "selectable p-3")}>
        <p className="flex items-center gap-2 font-medium text-fg">
          <SkipForwardIcon aria-hidden className="size-icon shrink-0 text-fg-subtle" />{t("batch.skipped", { count: questions.length })}
        </p>
        <ul className="mt-2 ml-after-icon space-y-1 text-fg-muted">{questions.map(({ question }) => <li key={question} className="break-words">{question}</li>)}</ul>
      </section>
    );
  }
  const answers = results.map(({ option, text }, index) => (option === undefined ? text : questions[index]!.options[option]!.label));
  const given = answers.filter((answer) => answer !== undefined);
  const skipped = questions.length - given.length;
  return (
    <AnsweredRow id={id} label={skipped ? t("batch.partial", { answered: given.length, skipped }) : t("question.answered")} answer={given.join(t("common.sep"))}>
      <dl className="grid grid-cols-[fit-content(60%)_1fr] gap-x-4 gap-y-1 @max-[560px]:grid-cols-1 @max-[560px]:gap-y-0">
        {questions.map(({ question }, index) => (
          <div key={question} className="contents">
            <dt className="min-w-0 break-words">{question}</dt>
            <dd className={cn("min-w-0 break-words @max-[560px]:mb-2", answers[index] === undefined ? "text-fg-subtle" : "text-fg")}>{answers[index] ?? t("batch.skip")}</dd>
          </div>
        ))}
      </dl>
    </AnsweredRow>
  );
}
