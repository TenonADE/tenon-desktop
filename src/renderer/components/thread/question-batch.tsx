import type { QuestionBatchItem } from "@tenonade/protocol";
import { Check, SkipForward } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { isAnswered, resultOf, type Pick } from "@/lib/question-batch";
import { sendInput } from "@/state/actions";
import { setAnswers } from "@/state/outbox";
import { sessionHost, sessionOnline, uploads, useApp } from "@/state/store";
import { WaitDot } from "./row";

type Props = { item: QuestionBatchItem; sessionId: string };

/** 助手一次提的几个问题。等待时可以逐题选，处理后只留问题和回答。 */
export function QuestionBatchCard(props: Props) {
  return <div data-reveal={props.item.id} className="@container">{props.item.status === "pending" ? <Waiting {...props} /> : <Settled {...props} />}</div>;
}

const optionClass = "grid grid-cols-[14px_fit-content(60%)_1fr] items-baseline gap-x-2.5 rounded-md px-2 py-1 @max-[560px]:grid-cols-[14px_1fr] group-enabled:hover:bg-hover has-[[type=radio]:checked]:bg-selected";
const radioClass = "size-3.5 appearance-none self-center rounded-full border-[1.5px] border-fg-subtle outline-none checked:border-[4.5px] checked:border-accent focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-raised";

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
    <section aria-label={t("batch.waiting", { count: questions.length })} className="rounded-xl border border-line-strong bg-raised text-[13.5px] leading-normal text-fg-body">
      <div className="flex items-center gap-2 px-4 pt-3 text-[12.5px] font-medium text-status-waiting">
        <WaitDot />{t("batch.waiting", { count: questions.length })}
      </div>
      {questions.map(({ question, options }, at) => (
        <fieldset key={question} disabled={!!posted || !host?.features.questionBatches} className="group min-w-0 px-2 pt-3">
          <legend className="selectable float-left w-full px-2 pb-1 text-sm font-medium break-words text-fg">{at + 1}. {question}</legend>
          {options.map(({ label, description }, index) => (
            <label key={label} className={cn(optionClass, "clear-both")}>
              <input {...radio(at, index)} />
              <span className="min-w-0 break-words text-fg">
                {label}{index === 0 && <span className="ml-2 text-xs whitespace-nowrap text-accent">{t("batch.recommended")}</span>}
              </span>
              <span className="min-w-0 text-[12.5px] break-words text-fg-muted @max-[560px]:col-start-2">{description}</span>
            </label>
          ))}
          <div className={optionClass}>
            <input {...radio(at, "own")} aria-label={t("batch.own")} />
            <input
              type="text" aria-label={t("batch.ownOf", { question })} placeholder={t("batch.own")} maxLength={2000} value={picks[at]!.text ?? ""}
              onClick={() => set(at, { choice: "own" })}
              onChange={(event) => set(at, { choice: "own", text: event.target.value })}
              className="selectable col-start-2 -col-end-1 w-full min-w-0 bg-transparent text-fg outline-none placeholder:text-fg-subtle"
            />
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <span className="min-w-0 flex-1 text-[12.5px] text-fg-muted @max-[560px]:basis-full @max-[560px]:empty:hidden">
          {posted ? !posted.sent && t("batch.queued") : uploading ? t("attach.wait") : count > 0 && left > 0 && t("batch.left", { count: left })}
        </span>
        {!posted && (
          <>
            {left > 0 && (
              <Button disabled={!online || uploading || !host?.features.questionBatches} onClick={() => {
                save(picks.map((pick, index) => (answered[index] ? pick : { ...pick, choice: 0 })));
                void sendInput(sessionId);
              }}>
                {t(count ? "batch.rest" : "batch.all")}
              </Button>
            )}
            <Button variant="primary" disabled={!online || uploading || count === 0} onClick={() => void sendInput(sessionId)}>
              {count && left ? t("batch.send", { count }) : t("composer.send")}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

function Settled({ item: { questions, results } }: Props) {
  const t = useT();
  const skipped = questions.length - (results?.filter(isAnswered).length ?? 0);
  const Icon = results ? Check : SkipForward;
  return (
    <section className="selectable rounded-xl border border-line px-4 py-3 text-[13.5px] leading-normal">
      <p className="flex items-center gap-2 font-medium text-fg">
        <Icon aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
        {!results ? t("batch.skipped", { count: skipped })
          : skipped ? t("batch.partial", { answered: questions.length - skipped, skipped }) : t("batch.answered")}
      </p>
      {results ? (
        <dl className="mt-2 ml-5.5 grid grid-cols-[fit-content(40%)_1fr] gap-x-5 gap-y-1 @max-[560px]:grid-cols-1 @max-[560px]:gap-y-0">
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
        <ul className="mt-2 ml-5.5 space-y-1 text-fg-muted">{questions.map(({ question }) => <li key={question} className="break-words">{question}</li>)}</ul>
      )}
    </section>
  );
}
