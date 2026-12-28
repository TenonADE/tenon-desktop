// 选 Domo 的头像：内置形象、底色，或上传图片。Domo 设置和新建弹窗共用，先在弹窗里预览，点“保存”才交给 onPick。
import { Tabs } from "@base-ui/react/tabs";
import type { Avatar, AvatarUpdate, BuiltinIcon } from "@tenonade/protocol";
import { PencilSimpleIcon, UploadSimpleIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import manifest from "@/assets/domo/manifest.json";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { localized, useT } from "@/i18n";
import { backgroundOf, figureOf, type AvatarFigure } from "@/lib/avatar";
import { centerOf, encodeAvatar, imageUrl } from "@/lib/avatar-image";
import { capitalize } from "@/state/store";
import { CropArea, useImagePicker, ZoomSlider } from "./crop";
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
      {/* 关上后不留没保存的选择、裁到一半的图片和报错。 */}
      {open && <Popup {...value} locked={locked} onSave={(avatar) => { setOpen(false); onPick(avatar); }} />}
    </Dialog>
  );
}

function Popup({ locked, onSave, ...value }: Value & { locked?: string; onSave: OnPick }) {
  const t = useT();
  /** 选了还没保存的，null 表示恢复默认。 */
  const [draft, setDraft] = useState<AvatarUpdate | null>();
  const shown = draft === undefined ? value : { id: value.id, avatar: draft, image: draft?.type === "image" ? imageUrl(draft.data) : undefined };
  const [source, setSource] = useState<ImageBitmap>();
  const picker = useImagePicker({ disabled: !!locked, onImage: setSource });
  const pick: OnPick = (avatar) => {
    setSource(undefined);
    picker.clearError();
    setDraft(avatar);
  };
  return (
    <div className="contents" {...picker.drop}>
      <DialogPopup title={t("avatar.title")} className="w-[min(440px,calc(100vw-48px))]">
        <fieldset disabled={!!locked} className="min-w-0 text-ui">
          {locked && <p role="status" className="mb-3 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{locked}</p>}
          {source ? <Crop image={source} onBack={() => setSource(undefined)} onDone={(data) => pick({ type: "image", data })} />
            : <Choices {...shown} error={picker.error} onUpload={picker.open} onPick={pick} />}
          {picker.input}
        </fieldset>
        {!source && (
          <div className="mt-5 flex items-center gap-2">
            <Button variant="ghost" className="-ml-3" disabled={!!locked || !shown.avatar} onClick={() => pick(null)}>{t("avatar.reset")}</Button>
            <span className="flex-1" />
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button variant="primary" disabled={!!locked || draft === undefined} onClick={() => onSave(draft!)}>{t("display.save")}</Button>
          </div>
        )}
      </DialogPopup>
    </div>
  );
}

function Choices({ error, onUpload, onPick, ...value }: Value & { error?: string; onUpload(): void; onPick: OnPick }) {
  const t = useT();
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
          <Button autoFocus className="mt-2" onClick={onUpload}><UploadSimpleIcon />{t("avatar.upload")}</Button>
          {error ? <p role="alert" className="mt-2 text-meta text-status-error">{error}</p> : <p className="mt-2 text-meta text-fg-subtle">{t("avatar.uploadHint")}</p>}
        </div>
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

function Crop({ image, onBack, onDone }: { image: ImageBitmap; onBack(): void; onDone(data: string): void }) {
  const t = useT();
  const [view, setView] = useState(() => centerOf(image));
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col items-center gap-3">
      <CropArea autoFocus image={image} view={view} width={400} height={240} onChange={setView} />
      <ZoomSlider image={image} view={view} className="w-60" onChange={setView} />
      <p className="text-meta text-fg-subtle">{t("avatar.cropHint")}</p>
      <div className="flex w-full justify-end gap-2">
        <Button onClick={onBack}>{t("avatar.back")}</Button>
        <Button variant="primary" disabled={busy} onClick={() => { setBusy(true); void encodeAvatar(image, view).then(({ data }) => onDone(data)); }}>{t("avatar.use")}</Button>
      </div>
    </div>
  );
}
