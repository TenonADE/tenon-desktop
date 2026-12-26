// 设计版的反馈：截下当前窗口，画红线、写字、加图，连同圈中元素的代码位置一起发送。
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { ArrowCounterClockwiseIcon, ChatCenteredTextIcon, ImageSquareIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useEffectEvent, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import type { Feedback, FeedbackImage } from "../../shared/design";
import { effectiveAppearance } from "../../shared/theme";
import { railButton } from "@/components/rail-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { toastError, toastManager } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { intlLocale } from "@/i18n";
import { imageType } from "@/lib/attachments";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { errorText } from "@/state/actions";
import { useShell } from "@/state/shell";
import { titleOf, useApp } from "@/state/store";
import { useTheme } from "@/theme";
import { useDemo } from "./demo";
import { matchMarks, overlayNames, snapshotElements, type SnapshotElement, type Stroke } from "./marks";
import { showBar } from "./states/kit/bar";
import { currentState } from "./states/kit/run";

const MAX_IMAGES = 6;
/** 云端每个文件的上限。 */
const MAX_BYTES = 15 * 1024 * 1024;
/** 红线的粗细，窗口里的像素。 */
const LINE = 4;

/** 触发反馈那一刻的窗口。 */
interface Shot { image: HTMLImageElement; elements: SnapshotElement[]; context: Feedback["context"] }
type AddedImage = FeedbackImage & { url: string };

function readContext(): Feedback["context"] {
  const { page, selectedId, sessions } = useApp.getState();
  const theme = useTheme.getState();
  const appearance = effectiveAppearance(theme);
  const state = currentState();
  const dark = appearance === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : appearance === "dark";
  return {
    page: page === "settings" ? `settings/${useShell.getState().settings}` : page ?? (selectedId ? "session" : "draft"),
    ...(selectedId && { sessionTitle: titleOf(sessions[selectedId]?.session) }),
    overlays: overlayNames(), demo: useDemo.getState(), language: intlLocale(),
    appearance: dark ? "dark" : "light", theme: theme.themeId, size: theme.size,
    window: { width: innerWidth, height: innerHeight },
    ...(state && { state: { id: state.id, title: state.title } }),
  };
}

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
    return image;
  } catch (error) {
    URL.revokeObjectURL(image.src);
    throw error;
  }
}

/** 去掉 Electron 给主进程错误加的前缀。 */
const reasonOf = (error: unknown) => errorText(error).replace(/^Error invoking remote method '.*?': (Error: )?/, "");

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** 按原分辨率导出 PNG，draw 在图上接着画。 */
async function toPng(image: HTMLImageElement, draw?: (context: OffscreenCanvasRenderingContext2D) => void): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  draw?.(context);
  return bytesOf(await canvas.convertToBlob({ type: "image/png" }));
}

/** PNG 和 JPEG 用原文件，其他格式转成 PNG。不是图片或太大时抛错。 */
async function readImage(file: File): Promise<AddedImage> {
  const image = await loadImage(file);
  const original = await bytesOf(file);
  const mime = imageType(original);
  const [type, data] = mime === "image/png" || mime === "image/jpeg" ? [mime, original] as const : ["image/png", await toPng(image)] as const;
  if (data.length > MAX_BYTES) throw new Error("too large");
  return { type, data, url: image.src };
}

/** 只点一下时起点和终点相同，圆头画出一个点。 */
const pathOf = (stroke: Stroke) => "M" + [stroke[0]!, ...stroke].map(({ x, y }) => `${x} ${y}`).join("L");

/** 截图和上面的红线，拖动画线。 */
function Canvas({ image, size: { width, height }, strokes, onChange }: {
  image: HTMLImageElement; size: { width: number; height: number }; strokes: Stroke[]; onChange(change: (strokes: Stroke[]) => Stroke[]): void;
}) {
  const pointOf = ({ currentTarget, clientX, clientY }: PointerEvent) => {
    const box = currentTarget.getBoundingClientRect();
    const scale = (value: number, max: number) => Math.round(Math.min(1, Math.max(0, value)) * max);
    return { x: scale((clientX - box.left) / box.width, width), y: scale((clientY - box.top) / box.height, height) };
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    onChange((before) => [...before, [point]]);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const point = pointOf(event);
    onChange((before) => [...before.slice(0, -1), [...before.at(-1)!, point]]);
  };
  return (
    // 右边一栏 288、中间 16、两侧内边距 32。
    <div
      className="relative shrink-0 self-start overflow-hidden rounded-lg ring ring-line"
      style={{ width: `min(90vw - 336px, (85vh - 32px) * ${width / height})`, aspectRatio: width / height }}
    >
      <img src={image.src} alt="" className="size-full" />
      <svg
        role="img" aria-label="窗口截图，拖动画红线" viewBox={`0 0 ${width} ${height}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        fill="none" stroke="currentColor" strokeWidth={LINE} strokeLinecap="round" strokeLinejoin="round"
        className="absolute inset-0 size-full cursor-crosshair touch-none text-status-error"
      >
        {strokes.map((stroke, index) => <path key={index} d={pathOf(stroke)} />)}
      </svg>
    </div>
  );
}

function FeedbackDialog({ shot, open, onClose, onClosed }: { shot: Shot; open: boolean; onClose(): void; onClosed(): void }) {
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [text, setText] = useState("");
  const [images, setImages] = useState<AddedImage[]>([]);
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const filled = !!text.trim() || strokes.length > 0 || images.length > 0;
  const undo = () => setStrokes((before) => before.slice(0, -1));

  const add = async (list: FileList) => {
    if (sending) return;
    const picked = [...list];
    const results = await Promise.allSettled(picked.map(readImage));
    const added = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const failed = picked.filter((_, index) => results[index]!.status === "rejected").map(({ name }) => name);
    setError(failed.length ? `不是图片或超过 15 MB：${failed.join("、")}` : images.length + added.length > MAX_IMAGES ? `最多加 ${MAX_IMAGES} 张图片` : undefined);
    setImages((before) => [...before, ...added].slice(0, MAX_IMAGES));
  };

  const send = async () => {
    if (!filled || sending) return;
    setSending(true);
    setError(undefined);
    const now = new Date().toISOString();
    try {
      const { width, height } = shot.context.window;
      const screenshot = await toPng(shot.image, (context) => {
        context.scale(shot.image.naturalWidth / width, shot.image.naturalHeight / height);
        context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--tn-status-error");
        context.lineWidth = LINE;
        context.lineCap = context.lineJoin = "round";
        for (const stroke of strokes) context.stroke(new Path2D(pathOf(stroke)));
      });
      const { uploaded } = await window.tenonDesign!.send({
        id: `${now.replace(/\D/g, "").slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}`, createdAt: now,
        text: text.trim(), marks: matchMarks(strokes, shot.elements), context: shot.context,
      }, [{ type: "image/png", data: screenshot }, ...images.map(({ type, data }) => ({ type, data }))]);
      toastManager.add({ title: uploaded ? "已发送，谢谢" : "已存在这台电脑上，联网后自动发送" });
      onClose();
    } catch (failure) {
      setError(`没发出去：${reasonOf(failure)}`);
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.metaKey && !event.ctrlKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void send();
    } else if (event.key === "z" && event.target !== input.current) {
      event.preventDefault();
      if (!sending) undo();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    void add(event.clipboardData.files);
  };
  /** 打开期间窗口里任何位置都能放图片，不会落到后面的输入框里。 */
  const onDrag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "drop") void add(event.dataTransfer.files);
  };

  return (
    <div className="contents" onDragEnter={onDrag} onDragOver={onDrag} onDrop={onDrag}>
      <Dialog
        open={open} onOpenChangeComplete={(next) => { if (!next) onClosed(); }}
        onOpenChange={() => {
          if (sending) return;
          if (filled) setDiscarding(true);
          else onClose();
        }}
      >
        {/* 整个弹窗在一层里，盖住已经打开的弹窗和菜单。 */}
        <BaseDialog.Portal className="relative z-60">
          <BaseDialog.Backdrop forceRender className="no-drag fixed inset-0 z-40 bg-overlay transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <BaseDialog.Popup
            initialFocus={input} onKeyDown={onKeyDown} onPaste={onPaste}
            className="no-drag fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-16px)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-raised p-4 shadow-2 outline-none transition-[opacity,transform] data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0"
          >
            <Canvas image={shot.image} size={shot.context.window} strokes={strokes} onChange={(change) => { if (!sending) setStrokes(change); }} />
            <fieldset disabled={sending} className="flex w-72 min-w-0 shrink-0 flex-col">
              <div className="flex items-center justify-between">
                <BaseDialog.Title className="text-title font-semibold">反馈</BaseDialog.Title>
                <BaseDialog.Close render={<Button variant="ghost" size="icon-sm" aria-label="关闭" />}><XIcon /></BaseDialog.Close>
              </div>
              <BaseDialog.Description className="mt-1 text-fg-muted">在截图上拖动，圈出要改的地方。</BaseDialog.Description>
              <div className="mt-2 flex gap-2">
                <Button size="sm" disabled={!strokes.length} onClick={undo}><ArrowCounterClockwiseIcon />撤销</Button>
                <Button size="sm" disabled={!strokes.length} onClick={() => setStrokes([])}><TrashIcon />清空</Button>
              </div>
              <textarea
                ref={input} aria-label="哪里需要改？" placeholder="哪里需要改？" value={text} onChange={(event) => setText(event.target.value)}
                className={cn(fieldClass, "selectable quiet-scroll mt-4 min-h-24 w-full flex-1 resize-none py-2")}
              />
              {images.length > 0 && (
                <ul className="mt-2 grid grid-cols-6 gap-2">
                  {images.map((image, index) => (
                    <li key={image.url} className="group relative">
                      <img src={image.url} alt={`加的图片 ${index + 1}`} className="aspect-square w-full rounded-md bg-sunken object-cover ring ring-line-subtle" />
                      <button
                        type="button" aria-label={`删除图片 ${index + 1}`} onClick={() => setImages((before) => before.filter((item) => item !== image))}
                        className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-tooltip text-fg-tooltip outline-none focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        <XIcon className="size-2.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <input
                ref={files} type="file" accept="image/*" multiple hidden
                onChange={({ currentTarget }) => {
                  void add(currentTarget.files!);
                  // 清空后才能再次选同一个文件。
                  currentTarget.value = "";
                }}
              />
              {error && <p role="alert" className="selectable mt-2 max-h-24 overflow-y-auto text-meta wrap-break-word text-status-error">{error}</p>}
              <div className="mt-4 flex justify-between gap-2">
                <Button title="也可以粘贴或拖进来" disabled={images.length >= MAX_IMAGES} onClick={() => files.current!.click()}><ImageSquareIcon />加图片</Button>
                <Button variant="primary" disabled={!filled} onClick={() => void send()}>{sending && <Spinner />}发送<Kbd>{shortcut("↩")}</Kbd></Button>
              </div>
            </fieldset>
          </BaseDialog.Popup>
          <Dialog open={discarding} onOpenChange={setDiscarding}>
            <DialogPopup title="放弃这条反馈？" description="画的线、写的字和加的图都不会保留。" className="ring ring-line">
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button />}>继续编辑</DialogClose>
                <Button variant="danger" onClick={() => { setDiscarding(false); onClose(); }}>放弃</Button>
              </div>
            </DialogPopup>
          </Dialog>
        </BaseDialog.Portal>
      </Dialog>
    </div>
  );
}

/** 图标栏底部的反馈按钮。菜单里的快捷键 ⇧⌘F 也走这里。 */
export function FeedbackButton() {
  const [shot, setShot] = useState<Shot>();
  const [open, setOpen] = useState(false);
  const busy = useRef(false);

  const start = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await showBar(false);
      // 先记位置再截图，这期间不动焦点，打开着的菜单和弹窗才会留在图里。
      const [elements, context] = [snapshotElements(), readContext()];
      const image = await loadImage(new Blob([await window.tenonDesign!.capture() as BlobPart]));
      setShot({ image, elements, context });
      setOpen(true);
    } catch (error) {
      busy.current = false;
      void showBar(true);
      toastError("没截到窗口画面", reasonOf(error));
    }
  };
  const onOpen = useEffectEvent(() => void start());
  useEffect(() => window.tenonDesign?.onOpenFeedback(() => onOpen()), []);

  const closed = () => {
    URL.revokeObjectURL(shot!.image.src);
    setShot(undefined);
    busy.current = false;
    void showBar(true);
  };
  return (
    <>
      <Tooltip content="反馈" shortcut={"⇧" + shortcut("F")} side="right">
        <button type="button" aria-label="反馈" onClick={() => void start()} className={railButton}><ChatCenteredTextIcon /></button>
      </Tooltip>
      {shot && <FeedbackDialog shot={shot} open={open} onClose={() => setOpen(false)} onClosed={closed} />}
    </>
  );
}
