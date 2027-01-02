// 回复里能操作的卡片：选择和小表单。点选和填写都只改草稿，按发送才作为普通消息发出。
import { useContext, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { CheckIcon } from "@/components/ui/icons.gen";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { askMessage, askSummary, canSendAsk, initialValues, type ReplyAsk } from "@/lib/reply-ask";
import type { ReplyData } from "@/lib/reply-card";
import { markSent } from "@/lib/request-keys";
import { cardBlock, sendCard, sendModeOf } from "@/state/actions";
import { askKey, askStatus, useAskDrafts, type AskStatus } from "@/state/asks";
import { useApp } from "@/state/store";
import { optionClass, radioClass } from "./question-batch";
import { AnsweredRow } from "./question-card";
import { ThreadContext } from "./scope";

/** 卡片在哪条回复里、是第几张。 */
export interface AskPlace {
  itemId: string;
  index: number;
  ask: ReplyAsk;
}

const Option = ({ data: { rows, recommended }, at }: { data: ReplyData; at: number }) => {
  const t = useT();
  const [label, description] = rows[at]!;
  return (
    <span className="min-w-0">
      <span className="font-medium text-fg">{label}</span>
      {at === recommended && <span className="ml-2 text-meta whitespace-nowrap text-fg-muted">{t("reply.recommended")}</span>}
      {description && <span className="block text-fg-muted">{description}</span>}
    </span>
  );
};

/** 只供查看的选项或字段。values 是给过的回答。 */
export function AskView({ data, values }: { data: ReplyData; values?: string[] | undefined }) {
  if (data.kind === "choice") return (
    <div className="py-1">
      {data.rows.map(([label], at) => (
        <div key={at} className="flex items-start gap-2 px-3 py-1.5">
          <span className="min-w-0 flex-1"><Option data={data} at={at} /></span>
          {values?.[0] === label && <CheckIcon className="mt-0.5 size-icon shrink-0 text-link" />}
        </div>
      ))}
    </div>
  );
  return (
    <div className="py-1">
      {data.fields.map(({ label, options, value, hint }, at) => (
        <div key={at} className="px-3 py-1.5">
          <div className="text-meta text-fg-muted">{label}</div>
          <div className="text-fg">{values ? values[at] || "—" : value || options.join(" / ") || hint || "—"}</div>
        </div>
      ))}
    </div>
  );
}

function Fields({ data, name, values, disabled, onChange }: {
  data: ReplyData; name: string; values: string[]; disabled: boolean; onChange?: (values: string[]) => void;
}) {
  const t = useT();
  if (data.kind === "choice") return (
    <fieldset disabled={disabled} className="group min-w-0 px-1 pt-1">
      <legend className="sr-only">{data.title}</legend>
      {data.rows.map(([label = ""], at) => (
        <label key={at} className={optionClass}>
          <input type="radio" name={name} checked={values[0] === label} onChange={() => onChange?.([label])} className={cn(radioClass, "focus-visible:ring-offset-raised")} />
          <Option data={data} at={at} />
        </label>
      ))}
    </fieldset>
  );
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3 px-3 pt-3">
      <legend className="sr-only">{data.title}</legend>
      {data.fields.map(({ label, options, hint, required }, at) => {
        const set = (value: string) => onChange?.(values.map((old, index) => index === at ? value : old));
        return (
          <label key={at} className="block space-y-1">
            <span className="block text-meta text-fg-muted">{label}{required && <span className="text-status-error"> *</span>}</span>
            {options.length ? (
              <Select label={label} value={values[at] || undefined} options={options.map(value => ({ value, label: value }))} placeholder={hint || t("reply.pick")}
                disabled={disabled} align="start" className="w-full" onChange={set} />
            ) : (
              <input type="text" value={values[at]} required={required} maxLength={2000} placeholder={hint} autoComplete="off"
                onChange={event => set(event.target.value)} className={cn(inputClass, "w-full bg-field")} />
            )}
          </label>
        );
      })}
    </fieldset>
  );
}

function Foot({ note, label, onSend }: { note?: string | undefined; label?: string; onSend?: (() => void) | undefined }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 p-3 pt-2">
      <span role="status" className="min-w-0 flex-1 text-meta text-fg-muted">{note}</span>
      <Button variant="primary" disabled={!onSend} onClick={onSend}>{label ?? t("composer.send")}</Button>
    </div>
  );
}

/** 生成中的骨架，写完的选项和字段先显示，按钮的位置先留着。 */
export function AskBlank({ data }: { data: ReplyData }) {
  return <>
    {data.rows.length ? <Fields data={data} name="" values={initialValues(data)} disabled />
      : <div className="space-y-3 px-3 pt-4 pb-2"><div className="h-3 w-3/5 rounded-sm bg-selected" /><div className="h-3 w-2/5 rounded-sm bg-selected" /></div>}
    <Foot />
  </>;
}

/** 能操作时是完整的卡片，答过、跳过或正在发送时收成一行。 */
export function AskCard({ itemId, index, ask, frame }: AskPlace & { frame: (body: ReactNode, name: string) => ReactNode }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const key = askKey(sessionId, itemId, index);
  const { data, name } = ask;
  // 状态随消息流变化，转成文字比较，内容没变就不重新渲染。
  const status = JSON.parse(useApp(state => JSON.stringify(askStatus(state, sessionId, itemId, index)))) as AskStatus;
  const values = useAskDrafts(drafts => drafts[key]) ?? initialValues(data);
  const block = useApp(state => cardBlock(state, sessionId));
  const ready = canSendAsk(ask, values);
  const message = ready ? askMessage(ask, values) : "";
  const mode = useApp(state => sendModeOf(state, sessionId, { text: message, mentions: [] }));

  if (status.type === "view") return frame(<AskView data={data} />, name);
  if (status.type === "open" || status.type === "writing") {
    const writing = status.type === "writing";
    return frame(<>
      <Fields data={data} name={key} values={values} disabled={writing} onChange={next => useAskDrafts.setState({ [key]: next })} />
      <Foot note={block && !writing ? t(block) : undefined} label={t(mode === "steer" ? "input.steer" : mode === "queue" ? "input.enqueue" : "composer.send")}
        onSend={ready && !block && !writing ? () => {
          markSent();
          sendCard(sessionId, itemId, message);
        } : undefined} />
    </>, name);
  }
  const given = "values" in status ? status.values : undefined;
  const text = given ? askSummary(ask, given, t("common.sep")) : name;
  return (
    <div className="rounded-md bg-code-surface px-3 py-0.5">
      <AnsweredRow id={`${itemId}/ask/${index}`} skipped={status.type === "skipped"} sending={status.type === "sending" || status.type === "queued"}
        label={status.type === "answered" ? text : t(`reply.${status.type}`, { text })}>
        <div className="-mx-3"><AskView data={data} values={given} /></div>
      </AnsweredRow>
    </div>
  );
}
