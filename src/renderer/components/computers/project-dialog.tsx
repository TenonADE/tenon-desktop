// 编辑项目：名称和头像。头像有文字、图标、表情、图片四种，背景色单独保存，规则见 ../design/SPEC.md 的“项目头像”。
import type { Project, UpdateProject } from "@tenonade/protocol";
import { ImageIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { CropArea, useImagePicker, ZoomSlider } from "@/components/crop";
import { AvatarFace } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogPopup } from "@/components/ui/dialog";
import { BUILTIN_ICONS } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { useT } from "@/i18n";
import { centerOf, encodeAvatar, imageUrl, type CropView } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { AVATAR_COLORS, avatarColor, folderName, initials, type AvatarColor } from "@/lib/project-avatar";
import { firstEmoji, graphemes } from "@/lib/text";
import { errorText, updateDisplay } from "@/state/actions";
import { displayLocked, type HostState } from "@/state/store";

const EMOJI = [..."📊📝📚💰🛒📷🎨🎮🎵🌐📱🤖🧪🔧🚀🏠🔒🌱💡⭐🐳🍀🔥🎯"];
type IconName = keyof typeof BUILTIN_ICONS;
/** 电脑专用的两个不列。 */
const ICONS = (Object.keys(BUILTIN_ICONS) as IconName[]).filter((name): name is Exclude<IconName, "laptop" | "mini-pc"> => name !== "laptop" && name !== "mini-pc");
const KINDS = ["text", "icon", "emoji", "image"] as const;

/** 四种头像各自选了什么，切换种类时都留着。 */
interface Look {
  kind: (typeof KINDS)[number];
  text: string;
  icon: string;
  emoji: string;
}

/** 两个都有时用 avatar。 */
function lookOf({ avatar, icon }: Project): Look {
  const builtin = icon?.type === "builtin";
  return {
    kind: avatar?.type ?? (!icon ? "text" : builtin ? "icon" : "emoji"),
    text: avatar?.type === "text" ? avatar.text : "",
    icon: builtin ? icon.name : ICONS[0]!,
    emoji: icon?.type === "emoji" ? icon.emoji : EMOJI[0]!,
  };
}

const fieldRow = "flex h-[calc(var(--tn-size-button)+4px)] items-center gap-2.5 rounded-md bg-field px-3 focus-within:inset-ring-2 focus-within:inset-ring-focus";
const fieldInput = "selectable h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-subtle";

function Choice({ label, on, onPick, children }: { label: string; on: boolean; onPick(): void; children: ReactNode }) {
  return (
    <button
      type="button" aria-label={label} title={label} aria-pressed={on} onClick={onPick}
      className="grid aspect-square place-items-center rounded-md text-title text-fg-muted outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:text-link aria-pressed:inset-ring-2 aria-pressed:inset-ring-link"
    >
      {children}
    </button>
  );
}

function Colors({ value, disabled, onPick }: { value: AvatarColor | undefined; disabled: boolean; onPick(color: AvatarColor | null): void }) {
  const t = useT();
  return (
    <fieldset disabled={disabled} aria-label={t("project.background")} className={cn(disabled && "opacity-40")}>
      <p aria-hidden className="mb-2 text-meta font-semibold text-fg-subtle">{t("project.background")}</p>
      <div className="flex items-center gap-3">
        <button
          type="button" aria-pressed={!value} onClick={() => onPick(null)}
          className="h-7 rounded-full bg-field px-3.5 font-medium text-fg-muted outline-none focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-link"
        >
          {t("project.backgroundAuto")}
        </button>
        {AVATAR_COLORS.map((color) => (
          <button
            key={color} type="button" aria-label={t(`project.color.${color}`)} title={t(`project.color.${color}`)} aria-pressed={value === color} onClick={() => onPick(color)}
            style={{ background: `linear-gradient(var(--tn-avatar-${color}-from), var(--tn-avatar-${color}-to))`, outlineColor: `var(--tn-avatar-${color}-to)` }}
            className="size-6.5 rounded-full outline-offset-2 focus-visible:outline-2 aria-pressed:outline-2"
          />
        ))}
      </div>
    </fieldset>
  );
}

export function EditProject({ host, project, onDone }: { host: HostState; project: Project; onDone(): void }) {
  const t = useT();
  // 只记改过的项，没改的随其他端的修改更新。
  const [edits, setEdits] = useState<{ name?: string; look?: Look; color?: AvatarColor | null }>({});
  const [photo, setPhoto] = useState<{ image: ImageBitmap; view: CropView }>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof encodeAvatar>>>();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const locked = displayLocked(host);
  const disabled = !!locked || busy;
  // 旧版本会忽略 avatar 和 color 却回答成功，不能发。
  const rich = !!host.features.projectAvatars;

  const look = edits.look ?? lookOf(project);
  const change = (next: Partial<Look>) => setEdits((before) => ({ ...before, look: { ...before.look ?? lookOf(project), ...next } }));
  const saved = project.avatar?.type === "image" ? host.avatars[project.avatar.id] : undefined;
  const picked = edits.color === undefined ? AVATAR_COLORS.find((color) => color === project.color) : edits.color ?? undefined;
  const name = edits.name ?? project.name;
  const shownName = name.trim() || folderName(project.path);
  // 对方不支持文字头像时，没选图标就是默认头像，仍列出图标供选择。
  const panel = rich || look.kind !== "text" ? look.kind : "icon";
  const encoded = photo && result;
  const noImage = look.kind === "image" && !photo && project.avatar?.type !== "image";

  const picker = useImagePicker({
    disabled: disabled || !rich,
    onImage: (image) => {
      setPhoto({ image, view: centerOf(image) });
      change({ kind: "image" });
    },
  });
  useEffect(() => {
    if (!photo) return;
    let current = true;
    void encodeAvatar(photo.image, photo.view).then((next) => { if (current) setResult(next); });
    return () => { current = false; };
  }, [photo]);

  const avatarChange = async (): Promise<Pick<UpdateProject, "icon" | "avatar">> => {
    if (!edits.look) return {};
    if (look.kind === "icon") return { icon: { type: "builtin", name: look.icon } };
    if (look.kind === "emoji") return { icon: { type: "emoji", emoji: look.emoji } };
    if (look.kind === "image") return photo ? { avatar: { type: "image", data: (await encodeAvatar(photo.image, photo.view)).data } } : {};
    const text = look.text.trim();
    return text ? { avatar: { type: "text", text } } : { icon: null, ...(rich && { avatar: null }) };
  };
  const save = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const update = {
        ...(edits.name !== undefined && name.trim() !== project.name && { name: name.trim() || null }),
        ...await avatarChange(),
        ...(rich && edits.color !== undefined && { color: edits.color }),
      };
      if (Object.keys(update).length) await updateDisplay(host.id, project.id, update);
      onDone();
    } catch (error) {
      setEdits({});
      setPhoto(undefined);
      setTyped("");
      setFailed(t("display.failed", { reason: errorText(error) }));
      setBusy(false);
    }
  };
  const clampText = (value: string) => change({ text: graphemes(value.trimStart()).slice(0, 2).join("") });

  return (
    <div className="contents" {...picker.drop}>
      <DialogPopup title={t("project.edit")}>
        <form className="text-ui" onSubmit={(event) => { event.preventDefault(); if (!noImage) void save(); }}>
          {locked && <p role="status" className="mb-3 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{t(locked)}</p>}
          <fieldset disabled={disabled} className="min-w-0">
            <div className="mb-4 flex items-center gap-4.5">
              <AvatarFace
                name={shownName} color={avatarColor({ path: project.path, ...(picked && { color: picked }) })} size="80px"
                {...look.kind === "icon" ? { icon: { type: "builtin", name: look.icon } } as const
                  : look.kind === "emoji" ? { icon: { type: "emoji", emoji: look.emoji } } as const
                    : look.kind === "image" ? { avatar: { type: "image", id: "" }, image: encoded ? imageUrl(encoded.data) : saved } as const
                      : look.text.trim() ? { avatar: { type: "text", text: look.text.trim() } } as const : {}}
              />
              <div className="min-w-0 flex-1">
                <label className={fieldRow}>
                  <span className="shrink-0 text-fg-subtle">{t("display.name")}</span>
                  <input
                    value={name} maxLength={200} placeholder={t("display.nameHintProject")} className={fieldInput}
                    onChange={(event) => setEdits({ ...edits, name: event.target.value })}
                  />
                </label>
                <p title={project.path} className="selectable truncate px-3 pt-1.75 font-mono text-code text-fg-subtle">{project.path}</p>
              </div>
            </div>
            <Segmented
              wide label={t("project.avatarKind")} value={panel} disabled={disabled}
              options={KINDS.filter((kind) => rich || kind === "icon" || kind === "emoji").map((kind) => ({ value: kind, label: t(`project.kind.${kind}`) }))}
              onChange={(kind) => change({ kind })}
            />
            <div className="h-35 pt-3">
              {panel === "text" && (
                <>
                  <label className={fieldRow}>
                    <span className="shrink-0 text-fg-subtle">{t("project.text")}</span>
                    <input
                      value={look.text} placeholder={initials(shownName)} autoComplete="off" spellCheck={false} className={fieldInput}
                      onChange={(event) => (event.nativeEvent as InputEvent).isComposing ? change({ text: event.target.value }) : clampText(event.target.value)}
                      onCompositionEnd={(event) => clampText(event.currentTarget.value)}
                    />
                  </label>
                  <p className="mt-2 px-0.5 text-meta text-fg-subtle">{t("project.textHint", { text: initials(shownName) })}</p>
                </>
              )}
              {panel === "icon" && (
                <div role="group" aria-label={t("project.kind.icon")} className="grid grid-cols-12 gap-0.5">
                  {ICONS.map((icon) => {
                    const Icon = BUILTIN_ICONS[icon];
                    const on = look.kind === "icon" && look.icon === icon;
                    return (
                      <Choice key={icon} label={t(`display.icon.${icon}`)} on={on} onPick={() => change({ kind: "icon", icon })}>
                        <Icon aria-hidden weight={on ? "fill" : "regular"} className="size-5" />
                      </Choice>
                    );
                  })}
                </div>
              )}
              {panel === "emoji" && (
                <>
                  <div role="group" aria-label={t("project.kind.emoji")} className="mb-2 grid grid-cols-12 gap-0.5">
                    {EMOJI.map((emoji) => <Choice key={emoji} label={emoji} on={look.emoji === emoji} onPick={() => { setTyped(""); change({ emoji }); }}>{emoji}</Choice>)}
                  </div>
                  <label className={fieldRow}>
                    <span className="shrink-0 text-fg-subtle">{t("project.otherEmoji")}</span>
                    <input
                      value={typed} placeholder={t("project.otherEmojiHint")} autoComplete="off" className={fieldInput}
                      onChange={({ target: { value } }) => {
                        setTyped(value);
                        const emoji = firstEmoji(value);
                        if (emoji) change({ emoji });
                      }}
                    />
                  </label>
                </>
              )}
              {panel === "image" && (photo ? (
                <div className="flex items-center gap-5">
                  <CropArea {...photo} width={190} height={116} onChange={(view) => setPhoto({ ...photo, view })} />
                  <div className="min-w-0 flex-1">
                    <div className="mb-2 flex items-center gap-3 text-fg-muted">
                      <span aria-hidden className="shrink-0">{t("avatar.zoom")}</span>
                      <ZoomSlider {...photo} className="w-0 min-w-0 flex-1" onChange={(view) => setPhoto({ ...photo, view })} />
                    </div>
                    <div className="flex items-center gap-2">
                      <p className="min-w-0 flex-1 text-meta text-fg-subtle">
                        {t("project.cropHint")}
                        {encoded && <span className="block tabular-nums">{t("project.compressed", { size: encoded.size, kb: Math.max(1, Math.round(encoded.data.length * 0.75 / 1024)) })}</span>}
                      </p>
                      <Button onClick={picker.open}>{t("project.changeImage")}</Button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button" onClick={picker.open}
                  className="grid h-28 w-full place-content-center place-items-center gap-1 rounded-lg border-[1.5px] border-dashed border-fg-subtle text-fg-muted outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <ImageIcon aria-hidden className="size-6" />
                  <b className="font-semibold text-link">{t(saved ? "project.changeImage" : "project.pickImage")}</b>
                  <small className="text-meta text-fg-subtle">{t("project.dropHint")}</small>
                </button>
              ))}
            </div>
            {picker.input}
            {picker.error && <p role="alert" className="mb-2 text-meta text-status-error">{picker.error}</p>}
            {rich ? <Colors value={picked} disabled={look.kind === "image"} onPick={(color) => setEdits({ ...edits, color })} />
              : !locked && <p role="note" className="text-meta text-fg-muted">{t("project.outdated")}</p>}
          </fieldset>
          {failed && <p role="alert" className="mt-3 text-meta text-status-error">{failed}</p>}
          <div className="mt-5 flex items-center gap-2">
            <Button
              variant="ghost" className="-ml-3" disabled={disabled}
              onClick={() => { setPhoto(undefined); setTyped(""); picker.clearError(); setEdits({ ...edits, look: { ...lookOf(project), kind: "text", text: "" }, color: null }); }}
            >
              {t("project.resetAvatar")}
            </Button>
            <span className="flex-1" />
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button type="submit" variant="primary" disabled={disabled || noImage}>{t("display.save")}</Button>
          </div>
        </form>
      </DialogPopup>
    </div>
  );
}
