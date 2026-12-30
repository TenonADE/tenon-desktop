// 输入框的附件：添加按钮、拖放落点和文字上方的列表。
import { ArrowClockwiseIcon, PaperclipIcon, XIcon } from "@/components/ui/icons.gen";
import { useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileIcon, formatSize, isImage } from "@/components/attachment";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { inputKey } from "@/state/actions";
import { attachFiles, canAttach, removeAttachment, retryAttachment, useAttachmentUrl, useUpload, type InputAttachment } from "@/state/attachments";
import { composerHost, useApp, type Upload } from "@/state/store";
import { ToolButton } from "./tool-button";

/** 给当前输入框加附件。不能加时 reason 是原因，add 会提示它。 */
export function useAttach() {
  const t = useT();
  const key = useApp(inputKey);
  const reason = useApp((state) => {
    if (!state.selectedId && state.draft.awayFrom) {
      const { hostId } = state.draft.awayFrom;
      return t("workbench.away", { name: state.hosts[hostId]?.name ?? hostId });
    }
    if (state.selectedId && state.sessions[state.selectedId]?.session?.readOnly) return t("composer.placeholderReadOnly");
    if (composerHost(state).connection.status !== "open") return t("attach.offline");
    if (composerHost(state).relayTier === "ordinary") return t("attach.ordinary");
    return canAttach(state, key) ? undefined : t("attach.unsupported");
  });
  return {
    reason,
    add(files: File[]) {
      if (reason) toastError(t("attach.blocked"), reason);
      else attachFiles(key, files);
    },
  };
}

/** 剪贴板里要当附件的文件。同时有文字时按文字粘贴；访达复制文件会附带文件名，那不算文字。 */
export function pastedFiles(data: DataTransfer): File[] {
  const files = [...data.files];
  const names = new Set(files.flatMap(({ name }) => [name, name.replace(/\.[^.]+$/, "")]).map((name) => name.normalize()));
  const lines = data.getData("text/plain").split(/[\r\n]+/).filter(Boolean);
  return lines.every((line) => names.has(line.normalize())) ? files : [];
}

export function AttachButton({ onAdded }: { onAdded(): void }) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  const { reason, add } = useAttach();
  return (
    <>
      {/* 不用 disabled：要能聚焦和悬停，才看得到原因。 */}
      <Tooltip content={reason ?? t("attach.add")}>
        <ToolButton
          aria-label={t("attach.add")} aria-disabled={!!reason} aria-description={reason}
          className="px-1.5 aria-disabled:opacity-45" onClick={() => reason ? add([]) : picker.current!.click()}
        >
          <PaperclipIcon />
        </ToolButton>
      </Tooltip>
      <input
        ref={picker} type="file" multiple hidden
        onChange={({ currentTarget }) => {
          add([...currentTarget.files!]);
          // 清空后才能再次选同一个文件。
          currentTarget.value = "";
          onAdded();
        }}
      />
    </>
  );
}

/** 首页和任务页面整块都能放文件，拖入时盖一层提示。 */
export function DropArea({ children }: { children: ReactNode }) {
  const t = useT();
  const [over, setOver] = useState(false);
  const { reason, add } = useAttach();
  const onDrag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setOver(event.type !== "drop");
    if (event.type === "drop") add([...event.dataTransfer.files]);
  };
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col" onDragEnter={onDrag} onDragOver={onDrag} onDrop={onDrag}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-30 bg-app p-3">
          <div className={cn(
            "flex h-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-8 text-center text-title",
            reason ? "border-line-strong text-fg-muted" : "border-link bg-tint text-fg",
          )}>
            <PaperclipIcon aria-hidden className={cn("size-6", !reason && "text-link")} />
            {reason ?? t("attach.drop")}
          </div>
        </div>
      )}
    </div>
  );
}

export type UploadStatus = "uploading" | "failed" | undefined;

/** 一个附件。没有缩略图、named 或失败时写出名字和大小，处理时底部显示进度。反馈表单也用它。 */
export function AttachmentTile({ file, preview, named, upload, busyLabel, onRemove, onRetry }: {
  file: InputAttachment; preview?: ReactNode; named?: boolean; upload?: Upload["status"]; busyLabel: string; onRemove(): void; onRetry?(): void;
}) {
  const t = useT();
  const failed = !!upload?.error;
  return (
    <li className={cn("relative flex h-13 items-center rounded-md bg-field", failed && "inset-ring inset-ring-status-error")} title={file.name}>
      <span className="grid size-12.5 shrink-0 place-items-center overflow-hidden rounded-[7px] text-fg-muted">
        {preview ?? <FileIcon file={file} className="size-icon-nav" />}
      </span>
      {(!preview || named || failed) && (
        <span className={cn("w-36 min-w-0 pr-3 text-meta", preview && "pl-2")}>
          <span className="block truncate text-fg">{file.name}</span>
          <span className={cn("block truncate", failed ? "text-status-error" : "text-fg-subtle")} title={upload?.error}>
            {upload?.error ?? formatSize(file.size)}
          </span>
        </span>
      )}
      {failed && (
        <button
          type="button" aria-label={t("attach.retryOf", { name: file.name })} onClick={onRetry}
          className="mr-3 flex h-button-sm shrink-0 items-center gap-1 rounded-md px-1.5 text-meta text-fg-body outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ArrowClockwiseIcon className="size-icon-sm" />{t("attach.retry")}
        </button>
      )}
      {upload && !failed && (
        <span
          role="progressbar" aria-label={busyLabel} aria-valuenow={Math.round(upload.progress * 100)}
          className="absolute inset-x-1.5 bottom-1 h-1 overflow-hidden rounded-full bg-field"
        >
          <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${upload.progress * 100}%` }} />
        </span>
      )}
      <button
        type="button" aria-label={t("attach.remove", { name: file.name })} onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 grid size-icon-nav place-items-center rounded-full border border-line-strong bg-raised text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        <XIcon className="size-icon-sm" />
      </button>
    </li>
  );
}

function Attachment({ item, hostId, onStatus, onRemove, onRetry }: {
  item: InputAttachment; hostId: string; onStatus(id: string, status: UploadStatus): void; onRemove(): void; onRetry(): void;
}) {
  const t = useT();
  const upload = useUpload(item.id);
  const status: UploadStatus = upload && (upload.error ? "failed" : "uploading");
  // 在绘制前告诉输入框，刚加上时发送按钮不会闪一下可用。
  useLayoutEffect(() => {
    onStatus(item.id, status);
    return () => onStatus(item.id, undefined);
  }, [item.id, status, onStatus]);
  const image = isImage(item);
  const { url } = useAttachmentUrl(hostId, item, image && !upload);
  const [broken, setBroken] = useState(false);
  const preview = !image || broken ? undefined
    : url ? <img src={url} alt={item.name} draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />
    : status === "failed" ? undefined : <Spinner />;
  return <AttachmentTile file={item} preview={preview} upload={upload} busyLabel={t("attach.uploading", { name: item.name })} onRemove={onRemove} onRetry={onRetry} />;
}

export function AttachmentList({ inputKey: key, attachments, onStatus, onRemoved }: {
  inputKey: string; attachments: InputAttachment[]; onStatus(id: string, status: UploadStatus): void; onRemoved(): void;
}) {
  const t = useT();
  const hostId = useApp((state) => composerHost(state).id);
  return (
    <ul aria-label={t("attach.list")} className="-mt-1.5 mb-2 flex max-h-[min(188px,30vh)] flex-wrap gap-2.5 overflow-y-auto px-1 pt-2 pr-2">
      {attachments.map((item) => (
        <Attachment
          key={item.id} item={item} hostId={hostId} onStatus={onStatus} onRetry={() => retryAttachment(key, item.id)}
          onRemove={() => { removeAttachment(key, item.id); onRemoved(); }}
        />
      ))}
    </ul>
  );
}
