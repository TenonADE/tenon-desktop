// 电脑和项目的图标：用户选的表情或彩色图标，没选时是电脑和文件夹图标。规则见 ../design/SPEC.md 的“图标”。
import type { DisplayIcon, ManagedRemoteProject, Project, ProjectAvatarShape, ProjectLetterColor } from "@tenonade/protocol";
import type { CSSProperties } from "react";
import { ChatCircleIcon, MapPinIcon } from "@/components/ui/icons.gen";
import { t, useT } from "@/i18n";
import { avatarColor, avatarGradient, OCTAGON, imageFill, initials } from "@/lib/project-avatar";
import { graphemes } from "@/lib/text";
import { cn } from "@/lib/cn";
import { LOCAL_HOST, peerHostId, useApp } from "@/state/store";

const files = import.meta.glob<string>("../../assets/objects/*.png", { import: "default", eager: true });

/** 彩色图标的图片。名字存在用户数据里，不认识的没有图片。 */
export const objectImage = (name: string) => files[`../../assets/objects/${name}.png`];

/** 还没有电脑类型的数据，本机按笔记本、其他电脑按服务器显示。 */
export const defaultComputer = (hostId: string | undefined) => hostId === LOCAL_HOST ? "laptop" : "server";

/** className 定占位，只管对齐；glyph 定画出来的大小，在占位里居中，可以超出。不认识的图标显示 fallback。 */
function PlaceIcon({ icon, fallback, glyph, className }: { icon?: DisplayIcon; fallback: string; glyph: string; className?: string }) {
  const image = icon?.type === "builtin" ? objectImage(icon.name) : undefined;
  return (
    <span aria-hidden className={cn("flex size-icon-toolbar shrink-0 items-center justify-center text-ui leading-none", className)}>
      {icon?.type === "emoji" ? <span>{icon.emoji}</span>
        : <img src={image ?? objectImage(fallback)} data-object={image ? icon?.name : undefined}
            alt="" draggable={false} className={cn("max-w-none shrink-0 object-contain", glyph)} />}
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

const octagonPoints = OCTAGON.join(" ");
const octagonClip = `polygon(${OCTAGON.map(([x, y]) => `${x}% ${y}%`).join(", ")})`;

// SVG 保留小于一个像素的描边。三种形状的轮廓都向内缩进半个线宽。
function IconBackground({ shape }: { shape: Exclude<ProjectAvatarShape, "none"> }) {
  const side = "calc(100% - var(--tn-avatar-outline-width))";
  return (
    <svg className="absolute" viewBox="0 0 100 100" style={{ width: side, height: side }} fill="var(--tn-surface-field)"
      stroke="var(--tn-avatar-outline)" strokeWidth="var(--tn-avatar-outline-width)" strokeOpacity="var(--tn-avatar-outline-opacity)">
      {shape === "octagon" ? <polygon points={octagonPoints} vectorEffect="non-scaling-stroke" />
        : shape === "roundedSquare" ? <rect width="100" height="100" rx="20.5" vectorEffect="non-scaling-stroke" />
        : <circle cx="50" cy="50" r="50" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** 项目设置、单行图标和带角标的头像共用。识别出的产品图保留原图轮廓，不额外裁圆角。 */
export function AvatarFace({ name, color, icon, avatar, avatarShape, image, imageBackground, product, size, style }:
  Pick<Project, "icon" | "avatar" | "avatarShape" | "imageBackground"> & {
    name?: string; color: ProjectLetterColor; image?: string; product?: boolean; size: string; style?: CSSProperties;
  }) {
  const picture = avatar?.type === "image" && image;
  const shown = avatar ? undefined : icon;
  const emoji = shown?.type === "emoji" ? shown.emoji : undefined;
  const object = shown?.type === "builtin" ? objectImage(shown.name) : undefined;
  const shape: ProjectAvatarShape = avatar?.type === "image" || emoji ? "circle"
    : !object && avatarShape === "none" ? "circle" : avatarShape ?? "circle";
  const text = avatar?.type === "text" ? avatar.text : picture || object || emoji ? "" : initials(name ?? "");
  const scale = emoji ? 0.55 : avatar?.type === "text" && /\P{ASCII}/u.test(text) && graphemes(text).length > 1 ? 0.32 : 0.38;
  return (
    <span
      aria-hidden data-color={color}
      className={cn("relative flex shrink-0 items-center justify-center overflow-hidden leading-none font-semibold whitespace-nowrap text-white",
        !object && !(picture && product) && (shape === "roundedSquare" ? "rounded-[20.5%]" : shape === "circle" && "rounded-full"))}
      style={{
        width: size, height: size, fontSize: `calc(${size} * ${scale})`,
        clipPath: !object && !(picture && product) && shape === "octagon" ? octagonClip : undefined,
        background: picture ? imageFill(product ? undefined : imageBackground) : object ? undefined
          : emoji ? `var(--tn-avatar-${color}-tint)` : avatarGradient(color), ...style,
      }}
    >
      {picture ? <img src={picture} alt="" draggable={false} className={cn("size-full", product ? "object-contain" : "object-cover")} />
        : object ? <>
          {shape !== "none" && <IconBackground shape={shape} />}
          <img src={object} data-object={shown?.type === "builtin" ? shown.name : undefined}
            alt="" draggable={false} className={cn("relative object-contain", shape === "none" ? "size-[88%]" : "size-[62%]")} />
        </>
        : emoji ?? (name === undefined ? <ChatCircleIcon weight="fill" className="size-1/2" /> : text)}
    </span>
  );
}

type IconProject = Pick<Project, "icon" | "avatar" | "avatarSource" | "letterColor" | "imageBackground"> & Partial<Pick<Project, "path" | "name">>;

/** 单行列表直接画图标，固定首字母、自定义文字和上传的图片显示小圆图。 */
export function ProjectIcon({ project, open, className }: { project?: IconProject; open?: boolean; className?: string }) {
  const { icon, avatar } = project ?? {};
  // 图片 ID 按内容算，哪台电脑上读到的都一样。
  const image = useApp((state) => avatar?.type === "image" ? Object.values(state.hosts).find(({ avatars }) => avatars[avatar.id])?.avatars[avatar.id] : undefined);
  // 跟随推荐未命中时仍画文件夹。用户固定的来源暂时失效时，用项目名首字母。
  const initialsOnly = project?.avatarSource && project.avatarSource !== "auto" && !avatar && !icon;
  if (project && (image || avatar?.type === "text" || initialsOnly)) {
    return <span aria-hidden className={cn("grid size-icon-toolbar shrink-0 place-items-center", className)}>
      <AvatarFace name={project.name ?? ""} color={project.letterColor ?? avatarColor(project.path ?? "")} size="var(--tn-size-glyph)"
        avatar={avatar} image={image} product={!!project.avatarSource} imageBackground={project.imageBackground} />
    </span>;
  }
  return <PlaceIcon icon={avatar ? undefined : icon} fallback={open ? "folder-open" : "folder"} glyph="size-glyph" className={className} />;
}

/** 仅用已连接电脑的项目缓存。Domo 认识、当前客户端没有配对的电脑仍显示文件夹。 */
export function PeerProjectIcon({ peerId, projectId }: { peerId: string; projectId: string }) {
  const project = useApp((state) => state.hosts[peerHostId(state, peerId)]?.projects.find(({ id }) => id === projectId));
  return <ProjectIcon project={project} className="size-icon" />;
}

export function ManagedProjectIcon({ project }: { project?: Project | ManagedRemoteProject }) {
  return project && "peerId" in project
    ? <PeerProjectIcon {...project} />
    : <ProjectIcon project={project} className="size-icon" />;
}
