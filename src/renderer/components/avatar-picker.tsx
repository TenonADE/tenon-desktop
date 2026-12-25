// 选 Domo 的头像：内置形象、底色，或上传图片。Domo 设置和新建页共用，每次选择都立即交给 onPick。
import { Tabs } from "@base-ui/react/tabs";
import type { Avatar, AvatarUpdate, BuiltinIcon } from "@tenonade/protocol";
import { PencilSimpleIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import manifest from "@/assets/domo/manifest.json";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { localized, useT } from "@/i18n";
import { backgroundOf, figureOf, type AvatarFigure } from "@/lib/avatar";
import { centerOf, drawCrop, encodeAvatar, fitView, MAX_ZOOM, sideOf, type CropView } from "@/lib/avatar-image";
import { capitalize } from "@/state/store";
import { DomoAvatar } from "./domo-avatar";

const CATEGORIES = ["geo", "wood"] as const;
const COLORS = Object.keys(manifest.backgrounds) as (keyof typeof manifest.backgrounds)[];

const figureName = ({ name, nameZh }: AvatarFigure) => localized({ zh: nameZh, en: capitalize(name) });

interface Value {
  /** 会话 ID，草稿用固定的。 */
  id: string;
  /** 没设时用默认形象。 */
  avatar?: Avatar | AvatarUpdate | null;
  /** 上传的图片的 data URL。 */
  image?: string;
}

type OnPick = (avatar: AvatarUpdate | null) => void;

/** 当前头像，点开选择。locked 是不能改的原因，打开期间断线时也显示。 */
export function AvatarPicker({ size, disabled, locked, onPick, ...value }: Value & { size: string; disabled?: boolean; locked?: string; onPick: OnPick }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        disabled={disabled || !!locked} aria-label={t("avatar.change")} title={locked ?? t("avatar.change")}
        className="group relative shrink-0 rounded-full outline-offset-2 outline-focus focus-visible:outline-2 disabled:opacity-45"
      >
        <DomoAvatar {...value} mood="idle" size={size} />
        <span aria-hidden className="absolute -right-1 -bottom-1 grid size-icon-nav place-items-center rounded-full border border-line-strong bg-raised text-fg-muted group-enabled:group-hover:text-fg">
          <PencilSimpleIcon className="size-2.5" />
        </span>
      </DialogTrigger>
      {/* 关上后不留裁到一半的图片和报错。 */}
      {open && <Popup {...value} locked={locked} onPick={onPick} />}
    </Dialog>
  );
}

/** 打开期间窗口里任何位置都能放图片，不会落到后面的输入框里。 */
function Popup({ locked, onPick, ...value }: Value & { locked?: string; onPick: OnPick }) {
  const t = useT();
  const [source, setSource] = useState<ImageBitmap>();
  const [error, setError] = useState<"avatar.notImage" | "avatar.unreadable">();
  const read = async (file: File | undefined) => {
    if (!file || locked) return;
    setError(undefined);
    try {
      setSource(await createImageBitmap(file));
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
  const pick: OnPick = (avatar) => {
    setSource(undefined);
    setError(undefined);
    onPick(avatar);
  };
  return (
    <div className="contents" onDragEnter={onDrag} onDragOver={onDrag} onDrop={onDrag}>
      <DialogPopup title={t("avatar.title")} className="w-[min(440px,calc(100vw-48px))]">
        <fieldset disabled={!!locked} className="min-w-0 text-ui">
          {locked && <p role="status" className="mb-3 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{locked}</p>}
          {source ? <Crop image={source} onBack={() => setSource(undefined)} onDone={(data) => pick({ type: "image", data })} />
            : <Choices {...value} error={error && t(error)} onFile={(file) => void read(file)} onPick={pick} />}
        </fieldset>
      </DialogPopup>
    </div>
  );
}

function Choices({ error, onFile, onPick, ...value }: Value & { error?: string; onFile(file: File | undefined): void; onPick: OnPick }) {
  const t = useT();
  const files = useRef<HTMLInputElement>(null);
  const { avatar } = value;
  const uploaded = avatar?.type === "image";
  const { name, color } = avatar?.type === "builtin" ? avatar : {};
  const current = figureOf(name);
  const pick = (next: Omit<BuiltinIcon, "type">) => onPick({ type: "builtin", ...next });
  return (
    <>
      <div className="flex items-center gap-4">
        <DomoAvatar {...value} mood={uploaded ? "idle" : "working"} size="96px" />
        <div className="min-w-0 flex-1">
          <p aria-live="polite" className="font-medium text-fg">{uploaded ? t("avatar.image") : figureName(current)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button autoFocus onClick={() => files.current!.click()}><UploadSimpleIcon />{t("avatar.upload")}</Button>
            <Button variant="ghost" disabled={!avatar} onClick={() => onPick(null)}>{t("avatar.reset")}</Button>
          </div>
          {error ? <p role="alert" className="mt-2 text-meta text-status-error">{error}</p> : <p className="mt-2 text-meta text-fg-subtle">{t("avatar.uploadHint")}</p>}
        </div>
        <input
          ref={files} type="file" accept="image/*" hidden
          onChange={({ currentTarget }) => {
            onFile(currentTarget.files![0]);
            // 清空后才能再次选同一个文件。
            currentTarget.value = "";
          }}
        />
      </div>
      <Tabs.Root defaultValue={current.category} className="mt-4">
        <Tabs.List aria-label={t("avatar.title")} className="flex w-fit rounded-full bg-field p-0.75 text-ui">
          {CATEGORIES.map((category) => (
            <Tabs.Tab
              key={category} value={category}
              className="h-6.5 rounded-full px-3.5 font-medium text-fg-muted outline-none focus-visible:ring-2 focus-visible:ring-focus aria-selected:bg-raised aria-selected:font-semibold aria-selected:text-fg aria-selected:shadow-1 dark:aria-selected:bg-selected"
            >
              {t(`avatar.${category}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {CATEGORIES.map((category) => (
          <Tabs.Panel key={category} value={category} tabIndex={-1} className="mt-3 grid grid-cols-6 justify-items-center gap-y-2">
            {manifest.items.filter((item) => item.category === category).map((figure) => (
              <button
                key={figure.name} type="button" aria-label={figureName(figure)} title={figureName(figure)} aria-pressed={!uploaded && figure === current}
                onClick={() => pick({ name: figure.name, color })}
                className="rounded-md p-1.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:shadow-[inset_0_0_0_2px_var(--tn-accent-link)] disabled:opacity-45"
              >
                <DomoAvatar id={figure.name} avatar={{ type: "builtin", name: figure.name, color }} mood="idle" size="48px" />
              </button>
            ))}
          </Tabs.Panel>
        ))}
      </Tabs.Root>
      {/* 图片没有底色可选。 */}
      <fieldset disabled={uploaded} aria-label={t("avatar.background")} className="mt-4 disabled:opacity-45">
        <p aria-hidden className="mb-1.5 text-meta text-fg-muted">{t("avatar.background")}</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button" aria-pressed={!uploaded && !color} onClick={() => pick({ name: current.name })}
            className="h-button-sm rounded-full bg-field px-3 text-meta font-medium text-fg-muted outline-none enabled:hover:text-fg focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:text-link"
          >
            {t("avatar.backgroundDefault")}
          </button>
          {COLORS.map((item) => (
            <button
              key={item} type="button" aria-label={t(`avatar.color.${item}`)} title={t(`avatar.color.${item}`)} aria-pressed={color === item}
              onClick={() => pick({ name: current.name, color: item })} style={{ background: backgroundOf(current, item) }}
              className="size-icon-nav rounded-full outline-offset-2 outline-focus focus-visible:outline-2 aria-pressed:ring-2 aria-pressed:ring-link aria-pressed:ring-offset-2 aria-pressed:ring-offset-raised"
            />
          ))}
        </div>
      </fieldset>
    </>
  );
}

/** 裁剪框的边长，像素。 */
const FRAME = 240;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };

/** 移动和缩放图片，框里就是成品。 */
function Crop({ image, onBack, onDone }: { image: ImageBitmap; onBack(): void; onDone(data: string): void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number }>(undefined);
  const [view, setView] = useState(() => centerOf(image));
  const [busy, setBusy] = useState(false);
  const pixels = FRAME * devicePixelRatio;
  useEffect(() => canvas.current!.focus(), []);
  useLayoutEffect(() => drawCrop(canvas.current!.getContext("2d")!, image, view, pixels), [image, view, pixels]);

  const change = (next: (view: CropView) => Partial<CropView>) => setView((before) => fitView(image, { ...before, ...next(before) }));
  /** 选取范围移动多少，屏幕上的像素。 */
  const move = (x: number, y: number) => change((before) => {
    const scale = sideOf(image, before) / FRAME;
    return { x: before.x + x * scale, y: before.y + y * scale };
  });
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
    <div className="flex flex-col items-center gap-3">
      <canvas
        ref={canvas} role="img" aria-label={t("avatar.crop")} tabIndex={0} width={pixels} height={pixels}
        style={{ width: FRAME, height: FRAME, borderRadius: "50%" }}
        className="cursor-grab touch-none bg-sunken shadow-[0_0_0_1px_var(--tn-border-strong)] outline-offset-3 outline-focus focus-visible:outline-2 active:cursor-grabbing"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          last.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={onPointerMove} onPointerUp={release} onPointerCancel={release} onKeyDown={onKeyDown}
        onWheel={({ deltaY }) => change(({ zoom }) => ({ zoom: zoom * Math.exp(-deltaY / 200) }))}
      />
      <input
        type="range" aria-label={t("avatar.zoom")} min={1} max={MAX_ZOOM} step={0.01} value={view.zoom}
        onChange={(event) => change(() => ({ zoom: event.target.valueAsNumber }))} className="w-60 accent-link"
      />
      <p className="text-meta text-fg-subtle">{t("avatar.cropHint")}</p>
      <div className="flex w-full justify-end gap-2">
        <Button onClick={onBack}>{t("avatar.back")}</Button>
        <Button variant="primary" disabled={busy} onClick={() => { setBusy(true); void encodeAvatar(image, view).then(onDone); }}>{t("avatar.use")}</Button>
      </div>
    </div>
  );
}
