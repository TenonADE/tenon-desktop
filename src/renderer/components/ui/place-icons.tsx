// 电脑和项目的图标：用户选的表情或彩色图标，没选时是电脑和文件夹图标。规则见 ../design/SPEC.md 的“图标”。
import type { DisplayIcon, Project } from "@tenonade/protocol";
import { MapPinIcon } from "@/components/ui/icons.gen";
import { t, useT } from "@/i18n";
import { avatarColor, avatarGradient, initials } from "@/lib/project-avatar";
import { cn } from "@/lib/cn";
import { LOCAL_HOST, peerHostId, useApp } from "@/state/store";

const files = import.meta.glob<string>("../../assets/objects/*.png", { import: "default", eager: true });

/** 彩色图标的图片。名字存在用户数据里，不认识的没有图片。 */
export const objectImage = (name: string) => files[`../../assets/objects/${name}.png`];

/** 还没有电脑类型的数据，本机按笔记本、其他电脑按服务器显示。 */
export const defaultComputer = (hostId: string | undefined) => hostId === LOCAL_HOST ? "laptop" : "server";

/** className 定占位，只管对齐；glyph 定画出来的大小，在占位里居中，可以超出。不认识的图标显示 fallback。 */
function PlaceIcon({ icon, image, fallback, glyph, className }: { icon?: DisplayIcon; image?: string; fallback: string; glyph: string; className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-icon-toolbar shrink-0 items-center justify-center text-ui leading-none", className)}>
      {icon?.type === "emoji" && !image ? <span>{icon.emoji}</span>
        : <img src={image ?? (icon?.type === "builtin" ? objectImage(icon.name) : undefined) ?? objectImage(fallback)} alt="" draggable={false} className={cn("max-w-none shrink-0", image ? "rounded-full object-cover" : "object-contain", glyph)} />}
    </span>
  );
}

export function HostIcon({ hostId, glyph = "size-glyph-computer", className }: { hostId: string | undefined; glyph?: string; className?: string }) {
  const icon = useApp((state) => state.hosts[hostId ?? ""]?.icon);
  return <PlaceIcon icon={icon} fallback={defaultComputer(hostId)} glyph={glyph} className={className} />;
}

/** 自带 aria-label 的按钮会盖住里面的标识，用它补上给读屏的说明。 */
export const localNote = (hostId: string | undefined) => hostId === LOCAL_HOST ? t("common.localHost") : undefined;

/** 这个 App 所在电脑的标识，紧挨电脑名，其他电脑不显示。和用户自选的电脑图标无关。只有 peerId 时传 peerId。 */
export function LocalMark({ hostId, peerId, className }: { hostId?: string | undefined; peerId?: string | undefined; className?: string }) {
  useT();
  const note = localNote(useApp((state) => peerId ? peerHostId(state, peerId) : hostId));
  return note && <span role="img" aria-label={note} title={note} className={cn("shrink-0 self-center text-fg-muted", className)}><MapPinIcon className="size-icon-sm!" /></span>;
}

/** 一行小字里的“电脑 · 项目”，rest 自带分隔符。放不下时先截项目，再截电脑名，标识不受影响。 */
export function HostPlace({ hostId, name, rest, className }: { hostId: string | undefined; name: string; rest: string; className?: string }) {
  return (
    <span title={name + rest} className={cn("flex min-w-0 items-center", className)}>
      <span className="truncate">{name}</span><LocalMark hostId={hostId} className="ml-1" />
      {rest && <span className="min-w-12 shrink-[9999] truncate whitespace-pre">{rest}</span>}
    </span>
  );
}

/** 单行列表里的项目：表情和图标直接显示，图片、固定首字母显示成小圆图，文字头像和未识别到图标时显示文件夹。 */
export function ProjectIcon({ project, open, className }: { project?: Pick<Project, "icon" | "avatar" | "avatarSource"> & Partial<Pick<Project, "path" | "name">>; open?: boolean; className?: string }) {
  const { icon, avatar } = project ?? {};
  // 图片 ID 按内容算，哪台电脑上读到的都一样。
  const image = useApp((state) => avatar?.type === "image" ? Object.values(state.hosts).find(({ avatars }) => avatars[avatar.id])?.avatars[avatar.id] : undefined);
  if (project?.avatarSource === "initials" && project.path && project.name) {
    return <span aria-hidden className={cn("grid size-icon-toolbar shrink-0 place-items-center", className)}>
      <span className="grid size-glyph place-items-center rounded-full leading-none font-semibold text-white"
        style={{ background: avatarGradient(avatarColor(project.path)), fontSize: "calc(var(--tn-size-glyph) * .44)" }}>
        {initials(project.name)}
      </span>
    </span>;
  }
  return <PlaceIcon icon={avatar ? undefined : icon} image={image} fallback={open ? "folder-open" : "folder"} glyph="size-glyph" className={className} />;
}
