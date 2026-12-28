// 项目设置：名称、头像和对它生效的插件。点头像才展开选择。头像有文字、图标、表情、图片四种，规则见 ../design/SPEC.md 的“项目头像”。
import type { Project, UpdateProject } from "@tenonade/protocol";
import { ImageIcon, PencilSimpleIcon } from "@/components/ui/icons.gen";
import { useEffect, useState, type ReactNode } from "react";
import manifest from "@/assets/objects/manifest.json";
import { CropArea, useImagePicker, ZoomSlider } from "@/components/crop";
import { AvatarFace } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogPopup } from "@/components/ui/dialog";
import { objectImage } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import { localized, useT } from "@/i18n";
import { centerOf, encodeAvatar, imageUrl, type CropView } from "@/lib/avatar-image";
import { isCoordinator, pluginPurpose } from "@/lib/plugins";
import { avatarColor, folderName, initials } from "@/lib/project-avatar";
import { firstEmoji, graphemes } from "@/lib/text";
import { errorText, setPluginEnabled, updateDisplay } from "@/state/actions";
import { displayLocked, LOCAL_HOST, type HostState } from "@/state/store";

const EMOJI = [..."📊📝📚💰🛒📷🎨🎮🎵🌐📱🤖🧪🔧🚀🏠🔒🌱💡⭐🐳🍀🔥🎯"];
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
    icon: builtin ? icon.name : manifest.projects[0]!.items[0]!.name,
    emoji: icon?.type === "emoji" ? icon.emoji : EMOJI[0]!,
  };
}

const fieldRow = "flex h-[calc(var(--tn-size-button)+4px)] items-center gap-2.5 rounded-md bg-field px-3 focus-within:inset-ring-2 focus-within:inset-ring-focus";
const fieldInput = "selectable h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-subtle";

function Choice({ label, on, onPick, children }: { label: string; on: boolean; onPick(): void; children: ReactNode }) {
  return (
    <button
      type="button" aria-label={label} title={label} aria-pressed={on} onClick={onPick}
      className="grid aspect-square place-items-center rounded-md text-title text-fg-muted outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:inset-ring-2 aria-pressed:inset-ring-link"
    >
      {children}
    </button>
  );
}

/** 能对一个项目生效的插件：给对话提供工具或说明的，Domo 除外。 */
const projectPlugins = ({ features, plugins }: HostState) => !features.projectPlugins || !features.plugins ? []
  : plugins.filter((plugin) => !plugin.manifest.activation && !isCoordinator(plugin));

/** 记忆等插件，打开后对这个项目的所有对话生效。 */
export function ProjectPlugins({ host, value, onChange }: { host: HostState; value: string[]; onChange(pluginIds: string[]): void }) {
  const t = useT();
  const plugins = projectPlugins(host);
  if (!plugins.length) return null;
  return (
    <div className="mt-4 rounded-lg bg-sunken px-3 py-0.5">
      {plugins.map(({ manifest: plugin, enabled, builtin, autoBind }) => {
        // 其他电脑上只能启用内置插件。
        const startable = enabled || builtin || host.id === LOCAL_HOST;
        return (
          <Toggle
            key={plugin.id} label={localized(plugin.name)}
            description={autoBind ? t("project.pluginEverywhere") : startable ? pluginPurpose(plugin) : t("project.pluginOff")}
            checked={autoBind || value.includes(plugin.id)} disabled={autoBind || !startable}
            onChange={(on) => onChange(on ? [...value, plugin.id] : value.filter((id) => id !== plugin.id))}
          />
        );
      })}
    </div>
  );
}

export function EditProject({ host, project, onDone }: { host: HostState; project: Project; onDone(): void }) {
  const t = useT();
  // 只记改过的项，没改的随其他端的修改更新。
  const [edits, setEdits] = useState<{ name?: string; look?: Look; pluginIds?: string[] }>({});
  const [choosing, setChoosing] = useState(false);
  const [photo, setPhoto] = useState<{ image: ImageBitmap; view: CropView }>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof encodeAvatar>>>();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const locked = displayLocked(host);
  const disabled = !!locked || busy;
  // 旧版本会忽略 avatar 却回答成功，不能发。
  const rich = !!host.features.projectAvatars;

  const plugins = projectPlugins(host);
  const pluginIds = edits.pluginIds ?? project.pluginIds?.filter((id) => plugins.some((plugin) => plugin.manifest.id === id)) ?? [];

  const look = edits.look ?? lookOf(project);
  const change = (next: Partial<Look>) => setEdits((before) => ({ ...before, look: { ...before.look ?? lookOf(project), ...next } }));
  const saved = project.avatar?.type === "image" ? host.avatars[project.avatar.id] : undefined;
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
      setChoosing(true);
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
        ...(edits.pluginIds && { pluginIds }),
      };
      // 给项目打开就是要用，还停用着的一起启用。
      const stopped = edits.pluginIds ? plugins.filter((plugin) => !plugin.enabled && pluginIds.includes(plugin.manifest.id)) : [];
      for (const plugin of stopped) await setPluginEnabled(host.id, plugin.manifest.id, true);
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
            <div className="flex items-center gap-4.5">
              <button
                type="button" aria-label={t("project.avatar")} title={t("project.avatar")} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}
                className="group relative shrink-0 rounded-lg outline-offset-2 outline-focus focus-visible:outline-2"
              >
                <AvatarFace
                  name={shownName} color={avatarColor(project.path)} size="64px"
                  {...look.kind === "icon" ? { icon: { type: "builtin", name: look.icon } } as const
                    : look.kind === "emoji" ? { icon: { type: "emoji", emoji: look.emoji } } as const
                      : look.kind === "image" ? { avatar: { type: "image", id: "" }, image: encoded ? imageUrl(encoded.data) : saved } as const
                        : look.text.trim() ? { avatar: { type: "text", text: look.text.trim() } } as const : {}}
                />
                <span aria-hidden className="absolute -right-1 -bottom-1 grid size-icon-nav place-items-center rounded-full border border-line-strong bg-raised text-fg-muted group-enabled:group-hover:text-fg">
                  <PencilSimpleIcon className="size-2.5" />
                </span>
              </button>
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
            {choosing && (
              <div className="mt-4">
                <Segmented
                  wide label={t("project.avatarKind")} value={panel} disabled={disabled}
                  options={KINDS.filter((kind) => rich || kind === "icon" || kind === "emoji").map((kind) => ({ value: kind, label: t(`project.kind.${kind}`) }))}
                  onChange={(kind) => change({ kind })}
                />
                <div className="mb-3 h-52 pt-3">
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
                    <div className="quiet-scroll -mr-3 flex h-full flex-col gap-3 overflow-y-auto pr-3">
                      {manifest.projects.map(({ items, ...group }) => (
                        <div key={group.en} role="group" aria-label={localized(group)}>
                          <p aria-hidden className="mb-1 text-meta font-semibold text-fg-subtle">{localized(group)}</p>
                          <div className="grid grid-cols-12 gap-0.5">
                            {items.map(({ name: icon, ...label }) => (
                              <Choice key={icon} label={localized(label)} on={look.kind === "icon" && look.icon === icon} onPick={() => change({ kind: "icon", icon })}>
                                <img src={objectImage(icon)} alt="" draggable={false} className="size-6" />
                              </Choice>
                            ))}
                          </div>
                        </div>
                      ))}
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
                <Button
                  variant="ghost" size="sm" className="-ml-2"
                  onClick={() => { setPhoto(undefined); setTyped(""); picker.clearError(); setEdits({ ...edits, look: { ...lookOf(project), kind: "text", text: "" } }); }}
                >
                  {t("project.resetAvatar")}
                </Button>
              </div>
            )}
            {picker.input}
            {picker.error && <p role="alert" className="mb-2 text-meta text-status-error">{picker.error}</p>}
            {choosing && !rich && !locked && <p role="note" className="text-meta text-fg-muted">{t("project.outdated")}</p>}
            <ProjectPlugins host={host} value={pluginIds} onChange={(next) => setEdits({ ...edits, pluginIds: next })} />
          </fieldset>
          {failed && <p role="alert" className="mt-3 text-meta text-status-error">{failed}</p>}
          <div className="mt-5 flex items-center gap-2">
            <span className="flex-1" />
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button type="submit" variant="primary" disabled={disabled || noImage}>{t("display.save")}</Button>
          </div>
        </form>
      </DialogPopup>
    </div>
  );
}
