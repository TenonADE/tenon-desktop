// 电脑和项目的图标：用户选的表情或内置图标，没选时是电脑和文件夹图标。
import type { DisplayIcon, Project } from "@tenonade/protocol";
import {
  BookOpenIcon, CameraIcon, ChartBarIcon, CloudIcon, CodeIcon, CubeIcon, DatabaseIcon, DesktopTowerIcon, DeviceMobileIcon, FileTextIcon, FlaskIcon,
  FolderIcon, FolderOpenIcon, GameControllerIcon, GlobeIcon, HardDrivesIcon, HeartIcon, HouseIcon, LaptopIcon, LightbulbIcon, MapPinIcon, MonitorIcon,
  MusicNotesIcon, PaletteIcon, RocketLaunchIcon, ShieldCheckIcon, ShoppingBagIcon, TerminalWindowIcon, WrenchIcon, type Icon as IconType,
} from "@phosphor-icons/react";
import { createElement } from "react";
import { t, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { LOCAL_HOST, peerHostId, useApp } from "@/state/store";

/** 可选的内置图标。键写进协议，其他端按同一个名称查找，不能改。 */
export const BUILTIN_ICONS = {
  code: CodeIcon, terminal: TerminalWindowIcon, globe: GlobeIcon, phone: DeviceMobileIcon, desktop: MonitorIcon, server: HardDrivesIcon,
  database: DatabaseIcon, cube: CubeIcon, cloud: CloudIcon, chart: ChartBarIcon, shield: ShieldCheckIcon, wrench: WrenchIcon, book: BookOpenIcon,
  document: FileTextIcon, palette: PaletteIcon, camera: CameraIcon, music: MusicNotesIcon, game: GameControllerIcon, shop: ShoppingBagIcon,
  flask: FlaskIcon, lightbulb: LightbulbIcon, rocket: RocketLaunchIcon, heart: HeartIcon, house: HouseIcon, laptop: LaptopIcon,
  "mini-pc": DesktopTowerIcon,
} satisfies Record<string, IconType>;

/** 还没有电脑类型的数据，本机按笔记本、其他电脑按服务器显示。 */
export const defaultComputer = (hostId: string | undefined) => hostId === LOCAL_HOST ? LaptopIcon : HardDrivesIcon;

/** 内置图标的颜色，同样按名称写进协议。所在的行会给图标定色，这里要盖过它。 */
export const ICON_COLORS = {
  blue: "text-status-running!", green: "text-status-success!", orange: "text-status-waiting!", red: "text-status-error!",
};

const own = <T extends object>(map: T, key = ""): T[keyof T] | undefined => Object.hasOwn(map, key) ? map[key as keyof T] : undefined;

export const builtinIcon = (name: string | undefined): IconType | undefined => own(BUILTIN_ICONS, name);

/** 不认识的内置图标显示 fallback。 */
function PlaceIcon({ icon, fallback, className }: { icon?: DisplayIcon; fallback: IconType; className?: string }) {
  if (icon?.type === "emoji") {
    return <span aria-hidden className={cn("flex size-icon-toolbar shrink-0 items-center justify-center text-ui leading-none", className)}>{icon.emoji}</span>;
  }
  return createElement(builtinIcon(icon?.name) ?? fallback, { "aria-hidden": true, className: cn("size-icon-toolbar shrink-0", className, own(ICON_COLORS, icon?.color)) });
}

export function HostIcon({ hostId, className }: { hostId: string | undefined; className?: string }) {
  const icon = useApp((state) => state.hosts[hostId ?? ""]?.icon);
  return <PlaceIcon icon={icon} fallback={defaultComputer(hostId)} className={className} />;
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

/** 单行列表里的项目：表情和图标直接显示，图片显示成小圆图，文字头像和没改过的显示文件夹。图标不上色。 */
export function ProjectIcon({ project, open, className }: { project?: Pick<Project, "icon" | "avatar">; open?: boolean; className?: string }) {
  const { icon, avatar } = project ?? {};
  // 图片 ID 按内容算，哪台电脑上读到的都一样。
  const image = useApp((state) => avatar?.type === "image" ? Object.values(state.hosts).find(({ avatars }) => avatars[avatar.id])?.avatars[avatar.id] : undefined);
  if (image) return <img src={image} alt="" draggable={false} className={cn("size-icon-toolbar shrink-0 rounded-full object-cover", className)} />;
  const shown = avatar ? undefined : icon?.type === "builtin" ? { type: icon.type, name: icon.name } : icon;
  return <PlaceIcon icon={shown} fallback={open ? FolderOpenIcon : FolderIcon} className={className} />;
}
