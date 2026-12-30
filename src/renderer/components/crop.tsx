// 选头像图片和选取范围，Domo 头像和项目头像共用。
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { useT } from "@/i18n";
import { drawFrame, fitView, MAX_ZOOM, sideOf, type CropView } from "@/lib/avatar-image";

/** 选文件或拖进来。drop 放在最外层，打开期间窗口里任何位置都能放图片，不会落到后面的输入框里。 */
export function useImagePicker({ disabled, onImage }: { disabled: boolean; onImage(image: ImageBitmap): void }) {
  const t = useT();
  const files = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<"avatar.notImage" | "avatar.unreadable">();
  const read = async (file: File | undefined) => {
    if (!file || disabled) return;
    setError(undefined);
    try {
      onImage(await createImageBitmap(file));
    } catch {
      setError(file.type.startsWith("image/") ? "avatar.unreadable" : "avatar.notImage");
    }
  };
  const onDrag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "drop") void read(event.dataTransfer.files[0]);
  };
  return {
    error: error && t(error),
    clearError: () => setError(undefined),
    open: () => files.current!.click(),
    drop: { onDragEnter: onDrag, onDragOver: onDrag, onDrop: onDrag },
    input: (
      <input
        ref={files} type="file" accept="image/*" hidden
        onChange={({ currentTarget }) => {
          void read(currentTarget.files![0]);
          // 清空后才能再次选同一个文件。
          currentTarget.value = "";
        }}
      />
    ),
  };
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };

/** 移动和缩放图片，圆里就是成品，圆外压暗。 */
export function CropArea({ image, view, width, height, background, autoFocus, onChange }: {
  image: ImageBitmap; view: CropView; width: number; height: number; background?: string; autoFocus?: boolean; onChange(view: CropView): void;
}) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number }>(undefined);
  const [pixelWidth, pixelHeight] = [width * devicePixelRatio, height * devicePixelRatio];
  useEffect(() => { if (autoFocus) canvas.current!.focus(); }, [autoFocus]);
  useLayoutEffect(() => drawFrame(canvas.current!.getContext("2d")!, image, view, pixelWidth, pixelHeight), [image, view, pixelWidth, pixelHeight]);

  const change = (next: Partial<CropView>) => onChange(fitView(image, { ...view, ...next }));
  /** 选取范围移动多少，屏幕上的像素。 */
  const move = (x: number, y: number) => {
    const scale = sideOf(image, view) / height;
    change({ x: view.x + x * scale, y: view.y + y * scale });
  };
  const onPointerMove = ({ clientX: x, clientY: y }: PointerEvent) => {
    if (!last.current) return;
    move(last.current.x - x, last.current.y - y);
    last.current = { x, y };
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = ARROWS[event.key];
    if (!step) return;
    event.preventDefault();
    move(...step);
  };
  const release = () => { last.current = undefined; };
  return (
    <canvas
      ref={canvas} role="img" aria-label={t("avatar.crop")} tabIndex={0} width={pixelWidth} height={pixelHeight} style={{ width, height, background }}
      className="shrink-0 cursor-grab touch-none rounded-md bg-code-surface inset-ring inset-ring-line-subtle outline-offset-3 outline-focus focus-visible:outline-2 active:cursor-grabbing"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        last.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMove={onPointerMove} onPointerUp={release} onPointerCancel={release} onKeyDown={onKeyDown}
      onWheel={({ deltaY }) => change({ zoom: view.zoom * Math.exp(-deltaY / 200) })}
    />
  );
}

export function ZoomSlider({ image, view, className, onChange }: { image: ImageBitmap; view: CropView; className: string; onChange(view: CropView): void }) {
  const t = useT();
  return (
    <input
      type="range" aria-label={t("avatar.zoom")} min={view.minZoom ?? 1} max={MAX_ZOOM} step={0.01} value={view.zoom} className={`accent-link ${className}`}
      onChange={(event) => onChange(fitView(image, { ...view, zoom: event.target.valueAsNumber }))}
    />
  );
}
