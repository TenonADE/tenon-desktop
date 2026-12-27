import type { QuestionBatchItem } from "@tenonade/protocol";
import { CheckIcon, SkipForwardIcon } from "@phosphor-icons/react";
import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { cardFieldClass, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { isAnswered, resultOf, type Pick } from "@/lib/question-batch";
import { sendInput } from "@/state/actions";
import { setAnswers } from "@/state/outbox";
import { sessionHost, sessionOnline, uploads, useApp } from "@/state/store";
import { cardClass, WaitDot } from "./row";

type Props = { item: QuestionBatchItem; sessionId: string };

/** Agent 一次提的几个问题。等待时可以逐题选，处理后只留问题和回答。 */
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
    <section aria-label={t("batch.waiting", { count: questions.length })} className={cardClass}>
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
                <span className="font-semibold">{label}</span>{index === 0 && <span className="ml-2 text-meta whitespace-nowrap text-link">{t("batch.recommended")}</span>}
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

function Settled({ item: { questions, results } }: Props) {
  const t = useT();
  const skipped = questions.length - (results?.filter(isAnswered).length ?? 0);
  const Icon = results ? CheckIcon : SkipForwardIcon;
  return (
    <section className={cn(cardClass, "selectable p-3")}>
      <p className="flex items-center gap-2 font-medium text-fg">
        <Icon aria-hidden className="size-icon shrink-0 text-fg-subtle" />
        {!results ? t("batch.skipped", { count: skipped })
          : skipped ? t("batch.partial", { answered: questions.length - skipped, skipped }) : t("batch.answered")}
      </p>
      {results ? (
        <dl className="mt-2 ml-after-icon grid grid-cols-[fit-content(40%)_1fr] gap-x-4 gap-y-1 @max-[560px]:grid-cols-1 @max-[560px]:gap-y-0">
          {questions.map(({ question, title, options }, index) => {
            const { option, text } = results[index]!;
            const answer = option === undefined ? text : options[option]!.label;
            return (
              <div key={question} className="contents">
                <dt title={question} className="min-w-0 break-words text-fg-muted">{title}</dt>
                <dd className={cn("min-w-0 break-words @max-[560px]:mb-2", answer === undefined ? "text-fg-subtle" : "text-fg")}>{answer ?? t("batch.skip")}</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <ul className="mt-2 ml-after-icon space-y-1 text-fg-muted">{questions.map(({ question }) => <li key={question} className="break-words">{question}</li>)}</ul>
      )}
    </section>
  );
}
