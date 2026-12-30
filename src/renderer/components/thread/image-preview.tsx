import { FileArrowRightIcon, ImageBrokenIcon, ImageSquareIcon } from "@/components/ui/icons.gen";
import { useContext, useEffect, useRef, useState } from "react";
import { openImage } from "@/components/lightbox";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { RequestError } from "@/lib/client";
import { cn } from "@/lib/cn";
import { loadWebImage, readOriginal, readThumbnail, type ImageTarget } from "@/state/session-images";
import { useSlice } from "@/state/store";
import { FileLink } from "./file-link";
import { ThreadContext } from "./scope";

function imageError(reason: unknown) {
  if (reason instanceof RequestError && reason.error.type === "CommandError") {
    if (reason.error.code === "ImageChanged") return "attach.imageChanged";
    if (reason.error.code === "PermissionDenied") return "attach.imageDenied";
  }
  return "attach.readFailed";
}

type Preview = { blob: Blob; url: string; version?: string };

export function ImagePreview({ name, path, replyId, itemId, contentIndex, remote, filePath, link }: ImageTarget & {
  name: string; remote?: string; filePath?: string; link?: boolean;
}) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const hostId = useSlice(sessionId, slice => slice.hostId);
  const button = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState<ReturnType<typeof imageError>>();
  const [attempt, retry] = useState(0);
  const [opening, setOpening] = useState(false);
  const external = remote && URL.parse(remote);

  useEffect(() => {
    if (link || !hostId || (remote && !attempt)) return;
    let current = true;
    let url: string | undefined;
    const load = async () => {
      try {
        const data = remote ? await loadWebImage(remote) : await readThumbnail(hostId, sessionId, { path, replyId, itemId, contentIndex });
        if (!current) return;
        url = URL.createObjectURL(data.blob);
        setPreview({ ...data, url });
      } catch (reason) {
        if (current) setError(imageError(reason));
      }
    };
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(button.current!);
    return () => {
      current = false;
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [hostId, sessionId, path, replyId, itemId, contentIndex, remote, attempt, link]);

  const show = async () => {
    if (!hostId || opening) return;
    if (!link && (error || !preview)) {
      setPreview(undefined);
      setError(undefined);
      retry(a => a + 1);
      return;
    }
    setOpening(true);
    setError(undefined);
    try {
      const blob = remote ? preview?.blob ?? (await loadWebImage(remote)).blob :
        await readOriginal(hostId, sessionId, { path, replyId, itemId, contentIndex }, preview?.version);
      if (!button.current) return;
      const filename = path?.split("/").at(-1) ?? (external ? external.pathname.split("/").at(-1) : undefined) ?? name;
      openImage(hostId, [{ id: crypto.randomUUID(), name: filename || name, size: blob.size, mimeType: blob.type, source: blob }], 0);
    } catch (reason) {
      setError(imageError(reason));
    } finally { setOpening(false); }
  };

  const ask = external && !link && !attempt;
  const denied = error === "attach.imageDenied";
  const caption = ask ? t("attach.loadExternal", { host: external.hostname }) :
    error ? t(error) + (denied ? "" : " · " + t("common.retry")) : undefined;
  // [文字](图片) 留在句子里，![](图片) 才显示插图。两种入口都打开原图。
  if (link) return (
    <span className="tn-image-link inline-flex w-max max-w-full items-center gap-1 align-baseline">
      <button type="button" ref={button} title={remote ?? path} disabled={opening || denied}
        aria-label={caption ?? (external ? t("attach.loadExternal", { host: external.hostname }) : t("attach.view", { name }))}
        onClick={() => void show()}
        className="min-w-0 rounded-sm text-left wrap-anywhere outline-none enabled:cursor-zoom-in focus-visible:ring-2 focus-visible:ring-focus">
        {opening && <Spinner className="mr-1 align-middle" />}
        {name}
        {caption && <span role="status" className="ml-1 text-meta text-fg-muted">{caption}</span>}
      </button>
      {filePath && <FileLink target={{ type: "file", path: filePath }} label={t("steps.openFile")} title={filePath} className="shrink-0">
        <FileArrowRightIcon className="size-icon-sm" />
      </FileLink>}
      {external && <a href={external.href} target="_blank" rel="noreferrer" className="min-w-0 truncate text-meta">{external.hostname}</a>}
    </span>
  );

  return (
    <span className={cn("max-w-full flex-col gap-1 text-meta text-fg-muted",
      itemId ? "my-1 mr-2 inline-flex align-top" : "my-2 flex w-fit items-start")}>
      <button type="button" ref={button} aria-label={caption ?? t("attach.view", { name })}
        title={caption ?? name} onClick={() => void show()} disabled={denied || opening || (!caption && !preview)}
        className={cn("relative flex max-w-full items-center justify-center overflow-hidden rounded-lg border border-line-subtle bg-sunken text-fg-muted outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-focus enabled:cursor-zoom-in",
          (itemId || caption || !preview) && "h-32 w-48")}>
        {caption ? <span className="flex flex-col items-center gap-1.5 px-2 text-meta break-all">
          {error ? <ImageBrokenIcon className="size-icon-nav" /> : <ImageSquareIcon className="size-icon-nav" />}{caption}
        </span> : preview ? <img src={preview.url} draggable={false} alt={name}
          onError={() => setError("attach.readFailed")} className={itemId ? "size-full object-contain" : "max-h-56 max-w-full object-contain"} /> : <Spinner />}
        {opening && <span className="absolute inset-0 grid place-items-center bg-overlay"><Spinner /></span>}
      </button>
      <span className={cn("truncate", itemId ? "max-w-48" : "max-w-full")} title={remote ?? path ?? name}>
        {filePath ? <FileLink target={{ type: "file", path: filePath }}>{name}</FileLink> :
          external ? <a href={external.href} target="_blank" rel="noreferrer">{name}</a> : name}
      </span>
    </span>
  );
}
