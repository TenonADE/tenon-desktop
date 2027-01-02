import { ClockIcon, LightningIcon, PaperclipIcon, PencilSimpleIcon, XIcon } from "@/components/ui/icons.gen";
import { attachmentLabel } from "@/components/attachment";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { answeredCount } from "@/lib/question-batch";
import { editQueued, resumeQueue, sendModeOf, sendQueuedNow } from "@/state/actions";
import { removeQueued, type Queued } from "@/state/outbox";
import { sessionHost, sessionOnline, useApp } from "@/state/store";

function Row({ id, item }: { id: string; item: Queued }) {
  const t = useT();
  const online = useApp((state) => sessionOnline(state, id));
  const mode = useApp((state) => sendModeOf(state, id, item));
  const answers = item.answers && t("batch.count", { count: answeredCount(item.answers.picks) });
  const text = [answers, item.text || item.mentions.find(m => m.card)?.title || attachmentLabel(item.attachments)].filter(Boolean).join(" · ");
  const count = item.attachments?.length ?? 0;
  const steering = item.sent?.type === "SteerTurn";
  return (
    <li className="flex h-8.5 items-center gap-2 border-line-subtle pr-1 pl-3 not-first:border-t">
      {!item.sent ? <ClockIcon className="size-icon shrink-0 text-fg-subtle" />
        : online ? <Spinner className="text-fg-subtle" /> : <LightningIcon className="size-icon shrink-0 text-fg-subtle" />}
      <span className="min-w-0 flex-1 truncate" title={text}>{text}</span>
      {item.text && count > 0 && (
        <span aria-label={t("attach.count", { count })} title={attachmentLabel(item.attachments)} role="img" className="flex shrink-0 items-center gap-1 text-fg-subtle">
          <PaperclipIcon className="size-icon-sm" />{count}
        </span>
      )}
      {item.sent ? (
        <span className="px-1.5 text-fg-subtle">{t(!online ? "queue.unconfirmed" : steering ? "queue.steering" : "queue.sending")}</span>
      ) : (
        <>
          {mode !== "queue" && (
            <Button size="sm" variant="ghost" disabled={!online} onClick={() => sendQueuedNow(id, item.id)}>
              {t(mode === "steer" ? "queue.now" : "queue.send")}
            </Button>
          )}
          <Tooltip content={t("queue.edit")}>
            <Button size="icon-sm" variant="ghost" aria-label={t("queue.edit")} onClick={() => editQueued(id, item)}><PencilSimpleIcon /></Button>
          </Tooltip>
          <Tooltip content={t("queue.remove")}>
            <Button size="icon-sm" variant="ghost" aria-label={t("queue.remove")} onClick={() => removeQueued(id, item.id)}><XIcon /></Button>
          </Tooltip>
        </>
      )}
    </li>
  );
}

/** 叠在输入框上方的待发内容。直接发送的和从卡片发出的，正在发时只在断线、结果不明时才显示。 */
export function QueueTray({ id }: { id: string }) {
  const t = useT();
  const box = useApp((state) => sessionHost(state, id)?.outbox[id]);
  const online = useApp((state) => sessionOnline(state, id));
  const items = box?.items.filter((item) => !(item.direct || (item.card && item.sent)) || !online) ?? [];
  if (items.length === 0) return null;
  return (
    <div className="mb-2 animate-[composer-rise_var(--tn-duration-slow)_cubic-bezier(0.22,1,0.36,1)] rounded-lg bg-card px-1 text-meta shadow-card">
      {box?.paused && (
        <div className="flex h-8.5 items-center gap-2 border-b border-line-subtle pr-1 pl-3 text-status-waiting">
          <span className="min-w-0 flex-1 truncate">{t("queue.paused")}</span>
          <Button size="sm" variant="ghost" disabled={!online} onClick={() => resumeQueue(id)}>{t("queue.resume")}</Button>
        </div>
      )}
      <ul aria-label={t("queue.title")} className="max-h-34 overflow-y-auto">
        {items.map((item) => <Row key={item.id} id={id} item={item} />)}
      </ul>
    </div>
  );
}
