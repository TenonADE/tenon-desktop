import { DownloadSimpleIcon, ImageBrokenIcon } from "@/components/ui/icons.gen";
import { useEffect, useRef, useState } from "react";
import { FileIcon, formatSize, isImage } from "@/components/attachment";
import { openImage, save } from "@/components/lightbox";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useAttachmentUrl, type InputAttachment } from "@/state/attachments";

/** 图片框大小固定，读取前后不改变布局。滚到附近才读取。 */
function ImageTile({ hostId, image, single, onOpen }: { hostId: string; image: InputAttachment; single: boolean; onOpen(): void }) {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { scrollMargin: "300px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const { url, error } = useAttachmentUrl(hostId, image, near);
  return (
    <button
      ref={ref} type="button" aria-label={t("attach.view", { name: image.name })} title={error ?? image.name} onClick={onOpen}
      className={cn(
        "grid max-w-full shrink-0 place-items-center overflow-hidden rounded-lg bg-sunken shadow-card in-[.tn-card]:shadow-none text-fg-subtle outline-none focus-visible:ring-2 focus-visible:ring-focus",
        single ? "h-40 w-56" : "size-28",
      )}
    >
      {error || broken ? (
        <span className="flex flex-col items-center gap-1.5 px-2 text-meta"><ImageBrokenIcon className="size-icon-nav" />{t("attach.readFailed")}</span>
      ) : url ? <img src={url} alt="" draggable={false} onError={() => setBroken(true)} className="size-full object-cover" /> : <Spinner />}
    </button>
  );
}

function FileTile({ hostId, file }: { hostId: string; file: InputAttachment }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  return (
    <button
      type="button" aria-label={t("attach.saveOf", { name: file.name })} title={file.name} disabled={saving}
      onClick={() => {
        setSaving(true);
        void save(hostId, file).finally(() => setSaving(false));
      }}
      className="flex h-13 w-60 max-w-full items-center gap-2 rounded-lg bg-card px-3 shadow-card in-[.tn-card]:bg-raised in-[.tn-card]:shadow-none text-left text-meta outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
    >
      <FileIcon file={file} className="size-icon-nav shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-fg">{file.name}</span>
        <span className="block text-fg-subtle">{formatSize(file.size)}</span>
      </span>
      {saving ? <Spinner className="text-fg-subtle" /> : <DownloadSimpleIcon aria-hidden className="size-icon shrink-0 text-fg-subtle" />}
    </button>
  );
}

export function MessageAttachments({ hostId, attachments, align = "end" }: {
  hostId: string; attachments: InputAttachment[]; align?: "start" | "end";
}) {
  const t = useT();
  const images = attachments.filter(isImage);
  const files = attachments.filter((item) => !isImage(item));
  const end = align === "end";
  return (
    <div role="group" aria-label={t("attach.list")} className={cn("flex flex-col gap-2", end ? "tn-mine-width items-end" : "max-w-full items-start")}>
      {images.length > 0 && (
        <div className={cn("flex max-w-full flex-wrap gap-2", end && "justify-end")}>
          {images.map((image, index) => (
            <ImageTile key={image.id} hostId={hostId} image={image} single={images.length === 1} onOpen={() => openImage(hostId, images, index)} />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className={cn("flex max-w-full flex-wrap gap-2", end && "justify-end")}>
          {files.map((file) => <FileTile key={file.id} hostId={hostId} file={file} />)}
        </div>
      )}
    </div>
  );
}
