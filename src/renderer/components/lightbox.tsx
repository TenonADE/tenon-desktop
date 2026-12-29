// 看大图。放在消息流之外：列表滚动或更新时，打开的大图不会跟着消失。
import { Dialog } from "@base-ui/react/dialog";
import { CaretLeftIcon, CaretRightIcon, DownloadSimpleIcon, ImageBrokenIcon, XIcon } from "@/components/ui/icons.gen";
import type { KeyboardEvent } from "react";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { t as translate, useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { saveAttachment, useAttachmentUrl, type PreviewImage } from "@/state/attachments";

interface Shown { hostId: string; images: PreviewImage[]; index: number }

const useLightbox = create<{ open: boolean; shown?: Shown }>(() => ({ open: false }));
const setOpen = (open: boolean) => useLightbox.setState({ open });

export const openImage = (hostId: string, images: PreviewImage[], index: number) =>
  useLightbox.setState({ open: true, shown: { hostId, images, index } });

export const save = (hostId: string, attachment: PreviewImage) =>
  saveAttachment(hostId, attachment).catch((error) => toastError(translate("attach.saveFailed"), errorText(error)));

function Picture({ hostId, image }: { hostId: string; image: PreviewImage }) {
  const t = useT();
  const { url, error } = useAttachmentUrl(hostId, image);
  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 text-fg-muted">
        <ImageBrokenIcon className="size-6" />
        <p>{t("attach.readFailed")}</p>
        <p className="max-w-96 text-center text-meta text-fg-subtle">{error}</p>
      </div>
    );
  }
  return url ? <img src={url} alt={image.name} className="max-h-full max-w-full object-contain" /> : <Spinner className="size-icon-nav" />;
}

function Viewer({ hostId, images, index }: Shown) {
  const t = useT();
  const image = images[index]!;
  const many = images.length > 1;
  const move = (by: number) => openImage(hostId, images, (index + by + images.length) % images.length);
  const onKeyDown = (event: KeyboardEvent) => {
    if (many && event.key === "ArrowLeft") move(-1);
    if (many && event.key === "ArrowRight") move(1);
  };
  return (
    <Dialog.Popup
      onKeyDown={onKeyDown}
      className="no-drag fixed inset-8 z-50 flex flex-col overflow-hidden rounded-xl border border-line-strong bg-popover shadow-dialog outline-none transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line-subtle pr-2 pl-4">
        <Dialog.Title className="min-w-0 flex-1 truncate text-ui font-medium" title={image.name}>{image.name}</Dialog.Title>
        {many && <span className="px-2 text-meta text-fg-subtle tabular-nums">{index + 1} / {images.length}</span>}
        <Button variant="ghost" onClick={() => void save(hostId, image)}><DownloadSimpleIcon />{t("attach.save")}</Button>
        <Dialog.Close render={<Button variant="ghost" size="icon" aria-label={t("common.close")} />}><XIcon /></Dialog.Close>
      </div>
      <div className="flex min-h-0 flex-1 items-stretch bg-sunken">
        {many && <Turn label={t("attach.previous")} onClick={() => move(-1)}><CaretLeftIcon /></Turn>}
        {/* 点图片以外的空白关闭。 */}
        <div
          className="flex min-w-0 flex-1 items-center justify-center p-4"
          onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
        >
          <Picture key={image.id} hostId={hostId} image={image} />
        </div>
        {many && <Turn label={t("attach.next")} onClick={() => move(1)}><CaretRightIcon /></Turn>}
      </div>
    </Dialog.Popup>
  );
}

function Turn({ label, ...props }: { label: string; onClick(): void; children: React.ReactNode }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} className="mx-2 size-9 self-center rounded-full [&_svg]:size-icon-nav" {...props} />;
}

export function Lightbox() {
  const { open, shown } = useLightbox();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={(visible) => {
      if (!visible && !useLightbox.getState().open) useLightbox.setState({ shown: undefined });
    }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="no-drag fixed inset-0 z-40 bg-backdrop transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        {shown && <Viewer {...shown} />}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
