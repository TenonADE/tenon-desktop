// 反馈表单。设置、命令面板、错误卡和连接提示都打开这一个。
import { useEffect, useRef, useState, type DragEvent } from "react";
import { CaretRightIcon, CheckCircleIcon, PaperclipIcon } from "@/components/ui/icons.gen";
import { formatSize } from "@/components/attachment";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { fieldClass, inputClass } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { saveAttachment } from "@/state/attachments";
import {
  addFiles, loadLogs, logTail, logText, removeFile, retryFiles, skipFiles, submitFeedback, useFeedback, type FeedbackAttachment, type LogFile,
} from "@/state/feedback";
import { LOCAL_HOST, useApp } from "@/state/store";
import { AttachmentTile, pastedFiles } from "./composer/attachments";
import { ComputerSelect } from "./settings/group";

const labelClass = "mb-1 block text-meta font-medium text-fg-muted";

function Tile({ item: { id, kind, file, progress, url } }: { item: FeedbackAttachment }) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  const busy = progress !== undefined;
  const preview = busy ? <Spinner /> : broken ? undefined
    : kind === "video" ? <video src={url} muted preload="metadata" onError={() => setBroken(true)} className="size-full object-cover" />
    : <img src={url} alt={file.name} draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />;
  return (
    <AttachmentTile
      file={{ id, name: file.name, mimeType: file.type, size: file.size }} preview={preview} named={busy || kind === "video"}
      upload={busy ? { progress } : undefined} busyLabel={t("feedback.preparing", { name: file.name })} onRemove={() => removeFile(id)}
    />
  );
}

function Attachments() {
  const t = useT();
  const files = useFeedback((state) => state.files);
  const notice = useFeedback((state) => state.notice);
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div>
      {files.length > 0 && (
        <ul aria-label={t("attach.list")} className="mb-2 flex flex-wrap gap-2.5 pt-2 pr-2">
          {files.map((item) => <Tile key={item.id} item={item} />)}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => picker.current!.click()}><PaperclipIcon />{t("feedback.add")}</Button>
        <span className="text-meta text-fg-subtle">{t("feedback.addHint")}</span>
      </div>
      <input
        ref={picker} type="file" multiple hidden accept="image/*,video/mp4,video/quicktime,video/webm"
        onChange={({ currentTarget }) => {
          addFiles([...currentTarget.files!]);
          // 清空后才能再次选同一个文件。
          currentTarget.value = "";
        }}
      />
      {notice && <p role="alert" className="mt-2 text-meta text-status-error">{notice}</p>}
    </div>
  );
}

function LogPreview({ log }: { log: LogFile }) {
  const t = useT();
  const [text, setText] = useState<string>();
  useEffect(() => {
    let active = true;
    void logTail(log).then((tail) => { if (active) setText(tail); });
    return () => { active = false; };
  }, [log]);
  return (
    <section aria-label={t(`feedback.log.${log.source}`)} className="not-first:mt-3">
      <h3 className={labelClass}>{t(`feedback.log.${log.source}`)} · {formatSize(log.blob.size)}</h3>
      <pre className="selectable max-h-60 overflow-auto rounded-md bg-code-surface p-3 font-mono text-meta">{text ?? <Spinner />}</pre>
    </section>
  );
}

function Logs() {
  const t = useT();
  const withLogs = useFeedback((state) => state.withLogs);
  const logs = useFeedback((state) => state.logs);
  const logHost = useFeedback((state) => state.logHost);
  const hosts = useApp((state) => state.hosts);
  const files = logs?.files ?? [];
  const save = async () => {
    const source = await logText(files);
    await saveAttachment(LOCAL_HOST, { id: "", name: "tenon-logs.txt", mimeType: source.type, size: source.size, source });
  };
  return (
    <div>
      <Toggle label={t("feedback.logs")} description={t("feedback.logsDesc")} checked={withLogs} onChange={(checked) => useFeedback.setState({ withLogs: checked })} />
      {withLogs && (
        <>
          <div className="flex items-center gap-2">
            <ComputerSelect hosts={Object.values(hosts)} value={logHost} label={t("feedback.logHost")} className="min-w-0 flex-1 p-0" onChange={loadLogs} />
            <Dialog>
              <DialogTrigger render={<Button size="sm" disabled={!files.length} />}>{t("feedback.preview")}</DialogTrigger>
              <DialogPopup title={t("feedback.previewTitle")} description={t("feedback.previewDesc")} className="w-[min(720px,calc(100vw-48px))]">
                {files.map((log) => <LogPreview key={log.id} log={log} />)}
              </DialogPopup>
            </Dialog>
            <Button size="sm" disabled={!files.length} onClick={() => void save()}>{t("feedback.save")}</Button>
            {!logs && <Spinner className="text-fg-muted" />}
          </div>
          {logs?.missing ? <p className="mt-2 text-meta text-fg-muted">{t(`feedback.logs.${logs.missing}`, { name: hosts[logHost]?.name ?? "" })}</p>
            : logs && !files.length && <p className="mt-2 text-meta text-fg-muted">{t("feedback.logs.empty")}</p>}
        </>
      )}
    </div>
  );
}

/** 自动附带的信息，收成一行，点开看全部。 */
function Info() {
  const t = useT();
  const client = useFeedback((state) => state.client);
  const context = useFeedback((state) => state.context);
  const [open, setOpen] = useState(false);
  const { errorCode, page, connection, daemonVersion, harness } = context;
  const rows = ([
    ["version", client?.version], ["os", client?.os], ["daemonVersion", daemonVersion], ["page", page],
    ["connection", connection], ["errorCode", errorCode], ["harness", harness],
  ] as const).filter(([, value]) => value);
  return (
    <div className="text-meta text-fg-muted">
      <button
        type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex max-w-full items-center gap-1 rounded-sm outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        <CaretRightIcon aria-hidden className={cn("size-icon-sm shrink-0 transition-transform", open && "rotate-90")} />
        <span className="shrink-0">{t("feedback.info")}</span>
        {!open && <span className="truncate text-fg-subtle">{rows.map(([, value]) => value).join(" · ")}</span>}
      </button>
      {open && (
        <dl className="selectable mt-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pl-4">
          {rows.map(([key, value]) => (
            <div key={key} className="contents"><dt>{t(`feedback.info.${key}`)}</dt><dd className="break-all text-fg-body">{value}</dd></div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Sending() {
  const t = useT();
  const sending = useFeedback((state) => state.sending);
  return sending && (
    <span className="flex min-w-0 items-center gap-2 text-meta text-fg-muted">
      <Spinner /><span className="truncate">{sending.total ? t("feedback.uploading", sending) : t("feedback.sending")}</span>
    </span>
  );
}

function Form() {
  const t = useT();
  const { text, contact, files, withLogs, logs, error } = useFeedback();
  const sending = useFeedback((state) => !!state.sending);
  const [over, setOver] = useState(false);
  const attached = files.length > 0 || (withLogs && !!logs?.files.length);
  const ready = !sending && !!text.trim() && files.every(({ progress }) => progress === undefined);
  const onDrag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (sending) return;
    setOver(event.type !== "drop");
    if (event.type === "drop") addFiles([...event.dataTransfer.files]);
  };
  return (
    <form
      onSubmit={(event) => { event.preventDefault(); if (ready) void submitFeedback(); }}
      onDragEnter={onDrag} onDragOver={onDrag} onDrop={onDrag}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onPaste={(event) => {
        const pasted = pastedFiles(event.clipboardData);
        if (!pasted.length || sending) return;
        event.preventDefault();
        addFiles(pasted);
      }}
      className={cn("rounded-md", over && "bg-tint outline-2 outline-offset-4 outline-link outline-dashed")}
    >
      <fieldset disabled={sending} className="-mx-1 flex max-h-[calc(100vh-240px)] min-w-0 flex-col gap-4 overflow-y-auto px-1 pb-1">
        <label>
          <span className={labelClass}>{t("feedback.text")}</span>
          <textarea
            required rows={5} maxLength={10_000} value={text} placeholder={t("feedback.textHint")}
            onChange={(event) => useFeedback.setState({ text: event.target.value })}
            className={cn(fieldClass, "selectable block w-full resize-none py-2")}
          />
        </label>
        <Attachments />
        <label>
          <span className={labelClass}>{t("feedback.contact")}</span>
          <input
            maxLength={200} value={contact} placeholder={t("feedback.contactHint")}
            onChange={(event) => useFeedback.setState({ contact: event.target.value })} className={cn(inputClass, "w-full")}
          />
        </label>
        <Logs />
        <Info />
      </fieldset>
      <div className="mt-4 flex items-center justify-end gap-2">
        <div role="status" className="min-w-0 flex-1"><Sending /></div>
        {error && <p role="alert" className="min-w-0 flex-auto text-meta text-status-error">{t(`feedback.error.${error}`)}</p>}
        {error && attached && <Button disabled={!ready} onClick={() => void submitFeedback(true)}>{t("feedback.textOnly")}</Button>}
        <Button type="submit" variant="primary" disabled={!ready}>{t(error ? "common.retry" : "feedback.submit")}</Button>
      </div>
    </form>
  );
}

function Partial() {
  const t = useT();
  const partial = useFeedback((state) => state.partial)!;
  const sending = useFeedback((state) => !!state.sending);
  return (
    <>
      <p role="alert" className="font-medium text-fg">{t("feedback.partial", { count: partial.unsent.length })}</p>
      <ul className="selectable mt-2 text-meta text-fg-muted">
        {partial.unsent.map(({ id, name, blob }) => <li key={id} className="truncate">{name} · {formatSize(blob.size)}</li>)}
      </ul>
      <p className="mt-2 text-fg-muted">{t(`feedback.partial.${partial.reason}`)}</p>
      <div className="mt-4 flex items-center justify-end gap-2">
        <div role="status" className="min-w-0 flex-1"><Sending /></div>
        <Button disabled={sending} onClick={skipFiles}>{t("feedback.skipFiles")}</Button>
        <Button variant="primary" disabled={sending} onClick={() => void retryFiles()}>{t("feedback.retryFiles")}</Button>
      </div>
    </>
  );
}

function Done() {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-3 py-6">
      <CheckCircleIcon aria-hidden className="size-6 text-status-success" />
      <p role="status" className="text-fg">{t("feedback.done")}</p>
      <DialogClose render={<Button />}>{t("common.close")}</DialogClose>
    </div>
  );
}

export function FeedbackDialog() {
  const t = useT();
  const open = useFeedback((state) => state.open);
  const done = useFeedback((state) => !!state.done);
  const partial = useFeedback((state) => !!state.partial);
  return (
    <Dialog open={open} onOpenChange={(next) => useFeedback.setState({ open: next })}>
      <DialogPopup title={t("feedback.title")} description={done || partial ? undefined : t("feedback.desc")} className="w-[min(560px,calc(100vw-48px))]">
        {done ? <Done /> : partial ? <Partial /> : <Form />}
      </DialogPopup>
    </Dialog>
  );
}
