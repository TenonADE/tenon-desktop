// 添加项目和后续编辑共用表单。浏览头像分类本身不改变已保存的选择。
import type { Project, ProjectAvatarCandidate, ProjectPreview, ProjectSettings } from "@tenonade/protocol";
import { ArrowLeftIcon, ImageIcon, PencilSimpleIcon } from "@/components/ui/icons.gen";
import { useEffect, useState, type ReactNode } from "react";
import manifest from "@/assets/objects/manifest.json";
import { useImagePicker } from "@/components/crop";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogPopup } from "@/components/ui/dialog";
import { inputContent, inputRow } from "@/components/ui/field";
import { AvatarFace, objectImage } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { localized, useT } from "@/i18n";
import { encodeAvatar, imageUrl } from "@/lib/avatar-image";
import { RequestError } from "@/lib/client";
import { avatarColor, folderName, initials } from "@/lib/project-avatar";
import { graphemes } from "@/lib/text";
import { addProject, errorText, previewProject, updateDisplay } from "@/state/actions";
import { displayLocked, type HostState } from "@/state/store";
import { ImageBackground, LetterBackground, ShapePicker } from "./project-background";
import { preparePhoto, ProjectCrop, usePhotoPreview, useSavedPhoto, type ProjectPhoto } from "./project-photo";

const KINDS = ["auto", "icon", "custom"] as const;
type Panel = typeof KINDS[number];
type Look = { kind: "auto"; source: string } | { kind: "icon"; name: string } | { kind: "text"; text: string }
  | { kind: "image"; original?: { id: string; url: string }; upload?: ProjectPhoto; background?: Project["imageBackground"] }
  | { kind: "legacy"; emoji: string };

function lookOf({ avatarSource, avatar, icon, imageBackground }: Project, url?: string): Look {
  if (avatarSource) return { kind: "auto", source: avatarSource };
  if (avatar?.type === "image") return { kind: "image", original: url ? { id: avatar.id, url } : undefined, background: imageBackground };
  if (avatar?.type === "text") return { kind: "text", text: avatar.text };
  if (icon?.type === "emoji") return { kind: "legacy", emoji: icon.emoji };
  if (icon?.type === "builtin") return { kind: "icon", name: icon.name };
  return { kind: "auto", source: "auto" };
}

const labelOf = (item: ProjectAvatarCandidate) => {
  const label = manifest.projects.flatMap(group => group.items).find(icon => icon.name === item.icon?.name);
  return label ? localized(label) : item.source;
};

const fieldRow = `${inputRow} h-[calc(var(--tn-size-button)+4px)] gap-2.5 px-3`;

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

export function EditProject({ host, project, setup, onDone }: {
  host: HostState; project: Project; setup?: { preview: ProjectPreview; back(): void }; onDone(): void;
}) {
  const t = useT();
  // 只记改过的项，没改的随其他端的修改更新。
  const [edits, setEdits] = useState<{ name?: string; look?: Look } & Pick<ProjectSettings, "avatarShape" | "avatarNoBackground" | "letterColor">>({});
  const [choosing, setChoosing] = useState(true);
  const [tab, setTab] = useState<Panel>();
  const [candidates, setCandidates] = useState(setup?.preview.candidates);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const locked = displayLocked(host);
  const disabled = !!locked || busy;
  // 旧版本会忽略 avatar 却回答成功，不能发。
  const rich = !!host.features.projectAvatars;


  const saved = project.avatar?.type === "image" ? host.avatars[project.avatar.id] : undefined;
  const look = edits.look ?? lookOf(project, saved);
  const change = (next: Look) => setEdits(before => ({ ...before, look: next }));
  // 第一次修改时留住原图，其他设备换图后仍能显示草稿，但不能写到新图上。
  const { original, upload, background } = look.kind === "image" ? look : {};
  const imageChanged = !!original && (!!project.avatarSource || project.avatar?.type !== "image" || original.id !== project.avatar.id);
  const stored = useSavedPhoto(original?.url);
  const photo = upload ?? stored;
  const preview = usePhotoPreview(upload);
  const savedShape = project.avatarShape ?? "circle";
  const shape = edits.avatarShape ?? savedShape;
  const savedNoBackground = !!project.avatarNoBackground;
  const noBackground = edits.avatarNoBackground ?? savedNoBackground;
  const automaticColor = avatarColor(project.path);
  const letterColor = edits.letterColor === undefined ? project.letterColor : edits.letterColor ?? undefined;
  const color = letterColor ?? automaticColor;
  const name = edits.name ?? project.name;
  const shownName = name.trim() || folderName(project.path);
  const panel = tab ?? (look.kind === "text" || look.kind === "image" ? "custom" : look.kind === "icon" ? "icon" : "auto");
  const automatic = look.kind === "auto";
  const source = automatic ? look.source : undefined;
  const selected = source === "auto" ? candidates?.[0] : candidates?.find(item => item.source === source);
  const initialsLabel = t("project.initials", { text: initials(shownName) });
  const showingLetters = automatic && (source === "initials" || !!candidates && !selected);
  const invalidText = look.kind === "text" && (!look.text.trim() || [...look.text.trim()].length > 32);
  const canInspect = host.features.projectSetup && rich && host.features.projectDirectories && host.features.displaySettings;
  useEffect(() => {
    if (setup || !canInspect || locked) return;
    const controller = new AbortController();
    previewProject(host.id, project.path, controller.signal).then(result => {
      if (!controller.signal.aborted) { setCandidates(result.candidates); setUnavailable(false); }
    }, () => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, [setup, host.id, project.path, locked, canInspect]);

  const face = (): Pick<Project, "icon" | "avatar" | "imageBackground"> & { image?: string } => {
    if (look.kind === "legacy") return { icon: { type: "emoji", emoji: look.emoji } };
    if (look.kind === "icon") return { icon: { type: "builtin", name: look.name } };
    if (look.kind === "image") return { avatar: { type: "image", id: "" }, image: preview ?? original?.url, imageBackground: background };
    if (look.kind === "text") return look.text.trim() ? { avatar: { type: "text", text: look.text.trim() } } : {};
    if (!candidates && !edits.look) return { icon: project.icon, avatar: project.avatar, image: saved };
    if (selected?.image) return { avatar: { type: "image", id: selected.image.id }, image: imageUrl(selected.image.data) };
    return { icon: selected?.icon };
  };

  const current = face();
  const showColors = panel === "auto" && showingLetters || panel === "custom" && look.kind === "text" && !!look.text.trim();
  const showShape = showColors || panel === look.kind && current.icon?.type === "builtin";

  const picker = useImagePicker({
    disabled: disabled || !rich,
    onImage: (image) => {
      change({ kind: "image", upload: preparePhoto(image) });
      setTab("custom");
      setChoosing(true);
    },
  });
  const bitmap = original ? undefined : upload?.image;
  useEffect(() => () => bitmap?.close(), [bitmap]);
  const reset = (next: "initials" | "auto") => {
    picker.clearError();
    change({ kind: "auto", source: next });
    setTab("auto");
  };

  const avatarChange = async (): Promise<ProjectSettings> => {
    if (!edits.look) return {};
    switch (look.kind) {
      case "auto": return canInspect ? { avatarSource: look.source } : { icon: null, ...(rich && { avatar: null }) };
      case "icon": return { icon: { type: "builtin", name: look.name } };
      case "text": return { avatar: { type: "text", text: look.text.trim() } };
      case "image": return {
        ...(upload && { avatar: { type: "image", data: (await encodeAvatar(upload.image, upload.view)).data } }),
        ...(canInspect && photo?.transparent && { imageBackground: background ?? null }),
      };
      case "legacy": return {};
    }
  };
  const save = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const update = {
        ...(edits.name !== undefined && name.trim() !== project.name && { name: name.trim() || null }),
        ...await avatarChange(),
        ...(shape !== savedShape && { avatarShape: shape }),
        ...(noBackground !== savedNoBackground && { avatarNoBackground: noBackground }),
        ...(edits.letterColor !== undefined && letterColor !== project.letterColor && { letterColor: edits.letterColor }),
        ...(!setup && edits.look && original && canInspect && { expectedAvatarId: original.id }),
      };
      if (setup) await addProject(host.id, project.path, update);
      else if (Object.keys(update).length) await updateDisplay(host.id, project.id, update);
      onDone();
    } catch (error) {
      setFailed(error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "ProjectAvatarChanged"
        ? t("project.imageChanged") : t("display.failed", { reason: errorText(error) }));
      setBusy(false);
    }
  };
  const clampText = (value: string) => change({ kind: "text", text: graphemes(value.trimStart()).slice(0, 2).join("") });

  return (
    <div className="contents" {...picker.drop}>
      <DialogPopup title={t("project.edit")} className="quiet-scroll max-h-[calc(100vh-40px)] overflow-y-auto"
        leading={setup && <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={t("directory.back")} onClick={setup.back}><ArrowLeftIcon /></Button>}>
        <form className="text-ui" onSubmit={(event) => { event.preventDefault(); if (!invalidText && !imageChanged && !disabled) void save(); }}>
          {locked && <p role="status" className="mb-3 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{t(locked)}</p>}
          <fieldset disabled={disabled} className="min-w-0">
            <div className="flex items-center gap-4.5">
              <button
                type="button" aria-label={t("project.avatar")} title={t("project.avatar")} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}
                className="group relative shrink-0 rounded-lg outline-offset-2 outline-focus focus-visible:outline-2"
              >
                <AvatarFace name={shownName} color={color} product={automatic} avatarShape={shape} avatarNoBackground={noBackground} size="64px" {...current} />
                <span aria-hidden className="absolute -right-1 -bottom-1 grid size-icon-nav place-items-center rounded-full border border-line-strong bg-raised text-fg-muted group-enabled:group-hover:text-fg">
                  <PencilSimpleIcon className="size-2.5" />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <label className={fieldRow}>
                  <span className="shrink-0 text-fg-subtle">{t("display.name")}</span>
                  <input
                    value={name} maxLength={200} placeholder={t("display.nameHintProject")} className={inputContent}
                    onChange={(event) => setEdits({ ...edits, name: event.target.value })}
                  />
                </label>
                <p title={project.path} dir="rtl" className="selectable truncate px-3 pt-1.75 text-left font-mono text-code text-fg-subtle"><bdi>{project.path}</bdi></p>
              </div>
            </div>
            {choosing && (
              <div className="mt-4">
                <Segmented<Panel>
                  wide label={t("project.avatarKind")} value={panel} disabled={disabled}
                  options={KINDS.filter(kind => rich || kind !== "custom").map(kind => ({ value: kind, label: t(`project.kind.${kind}`) }))}
                  onChange={setTab}
                />
                <div className="pt-3">
                  {panel === "auto" && (
                    <>
                      <div role="group" aria-label={t("project.kind.auto")} className="grid grid-cols-9 gap-1">
                        {candidates?.filter(item => item.icon || item.image).map(item => (
                          <Choice key={item.source} label={labelOf(item)} on={item === selected} onPick={() => change({ kind: "auto", source: item.source })}>
                            <img src={item.image ? imageUrl(item.image.data) : objectImage(item.icon!.name)} data-object={item.icon?.name}
                              alt="" draggable={false} className={item.image ? "size-8 object-contain" : "size-7 object-contain"} />
                          </Choice>
                        ))}
                        <Choice label={initialsLabel} on={showingLetters || automatic && !canInspect}
                          onPick={() => change({ kind: "auto", source: "initials" })}>
                          <AvatarFace name={shownName} color={color} avatarShape={shape} size="32px" />
                        </Choice>
                      </div>
                      <div className="mt-2 flex items-center gap-2 text-meta text-fg-subtle">
                        <span className="min-w-0 flex-1 truncate" title={selected && labelOf(selected)}>
                          {look.kind === "legacy" ? t("project.legacy") : unavailable ? t("project.autoFailed") :
                            canInspect && !candidates ? t("project.autoLoading") :
                            source && source !== "auto" ? source === "initials" ? initialsLabel :
                              selected ? t("project.lockedSource", { name: labelOf(selected) }) : t("project.missingSource") :
                            selected ? t("project.follow") + " · " + labelOf(selected) : t("project.autoHint")}
                        </span>
                        {source !== "auto" && <Button size="sm" variant="ghost" className="text-link"
                          onClick={() => reset("auto")}>{t("project.follow")}</Button>}
                      </div>
                    </>
                  )}
                  {panel === "icon" && (
                    <div className="quiet-scroll -mr-3 flex h-52 flex-col gap-3 overflow-y-auto pr-3">
                      {manifest.projects.map(({ items, ...group }) => (
                        <div key={group.en} role="group" aria-label={localized(group)}>
                          <p aria-hidden className="mb-1 text-meta font-semibold text-fg-subtle">{localized(group)}</p>
                          <div className="grid grid-cols-12 gap-0.5">
                            {items.map(({ name: icon, ...label }) => (
                              <Choice key={icon} label={localized(label)} on={look.kind === "icon" && look.name === icon} onPick={() => change({ kind: "icon", name: icon })}>
                                <img src={objectImage(icon)} data-object={icon} alt="" draggable={false} className="size-6" />
                              </Choice>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {panel === "custom" && <div className="flex flex-col gap-3">
                    <label className={fieldRow}>
                      <span className="shrink-0 text-fg-subtle">{t("project.text")}</span>
                      <input
                        value={look.kind === "text" ? look.text : ""} placeholder={t("project.textHint")} autoComplete="off" spellCheck={false} className={inputContent}
                        onChange={event => (event.nativeEvent as InputEvent).isComposing ? change({ kind: "text", text: event.target.value }) : clampText(event.target.value)}
                        onCompositionEnd={event => clampText(event.currentTarget.value)}
                      />
                    </label>
                    {look.kind === "image" && photo ? (
                      <ProjectCrop photo={photo} background={background} onPick={picker.open} onRemove={() => reset("initials")}
                        onView={view => change({ ...look, upload: { ...photo, view } })} />
                    ) : (
                      <button
                        type="button" onClick={picker.open}
                        className="grid h-22 w-full place-content-center place-items-center gap-1 rounded-lg border-[1.5px] border-dashed border-fg-subtle text-fg-muted outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        <ImageIcon aria-hidden className="size-6" />
                        <b className="font-semibold text-link">{t(saved && !automatic ? "project.changeImage" : "project.pickImage")}</b>
                        <small className="text-meta text-fg-subtle">{t("project.dropHint")}</small>
                      </button>
                    )}
                  </div>}
                </div>
                {canInspect && showShape && (() => {
                  const allowNone = current.icon?.type === "builtin" && !!host.features.avatarNoBackground;
                  return (
                    <ShapePicker
                      value={allowNone && noBackground ? "none" : shape}
                      allowNone={allowNone}
                      onChange={next => setEdits(before => next === "none"
                        ? { ...before, avatarNoBackground: savedNoBackground ? undefined : true }
                        : {
                            ...before,
                            avatarShape: next === savedShape ? undefined : next,
                            // 仅在图标页签切换回有底形状时关闭无背景；文字页签不改无背景设置。
                            ...(allowNone && { avatarNoBackground: !savedNoBackground ? undefined : false }),
                          })}
                    >
                      {option => <AvatarFace name={shownName} color={color} size="30px"
                        avatarShape={option === "none" ? shape : option} avatarNoBackground={option === "none"} {...current} />}
                    </ShapePicker>
                  );
                })()}
                {canInspect && showColors && (
                  <LetterBackground value={letterColor} automatic={automaticColor}
                    onChange={next => setEdits(before => ({ ...before, letterColor: next }))} />
                )}
                {canInspect && panel === "custom" && look.kind === "image" && photo?.transparent && (
                  <ImageBackground value={background} onChange={next => change({ ...look, background: next ?? undefined })} />
                )}
              </div>
            )}
            {picker.input}
            {picker.error && <p role="alert" className="mb-2 text-meta text-status-error">{picker.error}</p>}
            {choosing && !rich && !locked && <p role="note" className="text-meta text-fg-muted">{t("project.outdated")}</p>}
          </fieldset>
          {(imageChanged || failed) && <p role="alert" className="mt-3 text-meta text-status-error">{imageChanged ? t("project.imageChanged") : failed}</p>}
          <div className="mt-5 flex items-center gap-2">
            {source !== "auto" && <Button disabled={disabled} variant="ghost" className="-ml-3" onClick={() => reset("auto")}>
              {t("project.resetAvatar")}
            </Button>}
            <span className="flex-1" />
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button type="submit" variant="primary" disabled={disabled || invalidText || imageChanged}>{t(setup ? "project.add" : "display.save")}</Button>
          </div>
        </form>
      </DialogPopup>
    </div>
  );
}
