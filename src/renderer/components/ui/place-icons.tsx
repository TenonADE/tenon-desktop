// 电脑和项目的图标：用户选的表情或内置图标，没选时是电脑和文件夹图标。
// 自己画的画在 16 见方的画布上，1 像素线条落在半像素处，固定按 16 显示才不会发虚。颜色跟随文字。
import type { DisplayIcon } from "@tenonade/protocol";
import { BookOpen, Code, Globe, MapPin, Smartphone, SquareTerminal } from "lucide-react";
import { createElement, type ReactNode } from "react";
import { t, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { LOCAL_HOST, peerHostId, useApp } from "@/state/store";

function Icon({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      className={cn("size-icon-toolbar! shrink-0 stroke-1!", className)}
    >
      {children}
    </svg>
  );
}

/** 不描边的实心部分。 */
const solid = { fill: "currentColor", stroke: "none" };

const COMPUTERS = {
  laptop: (
    <>
      <path d="M2.5 11V5A1.5 1.5 0 0 1 4 3.5h8A1.5 1.5 0 0 1 13.5 5v6" />
      <rect x="1" y="11" width="14" height="2" rx="1" {...solid} />
    </>
  ),
  desktop: (
    <>
      <rect x="1.5" y="2.5" width="13" height="8" rx="1.5" />
      <rect x="7" y="11" width="2" height="2" {...solid} />
      <path d="M5 13.5h6" />
    </>
  ),
  "mini-pc": (
    <>
      <rect x="1.5" y="3.5" width="13" height="8" rx="2" />
      <path d="M4 9.5h2" />
      <circle cx="12" cy="9.5" r=".75" {...solid} />
      <path d="M3 12h2v1H3zM11 12h2v1h-2z" {...solid} />
    </>
  ),
  server: (
    <>
      <rect x="1.5" y="2.5" width="13" height="4" rx="1.5" />
      <rect x="1.5" y="8.5" width="13" height="4" rx="1.5" />
      <circle cx="12" cy="4.5" r=".75" {...solid} />
      <circle cx="12" cy="10.5" r=".75" {...solid} />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type ComputerKind = keyof typeof COMPUTERS;

/** 还没有电脑类型的数据，本机按笔记本、其他电脑按服务器显示。 */
export const computerKind = (hostId: string | undefined): ComputerKind => hostId === LOCAL_HOST ? "laptop" : "server";

export const ComputerIcon = ({ kind, className }: { kind: ComputerKind; className?: string }) => <Icon className={className}>{COMPUTERS[kind]}</Icon>;

export function FolderIcon({ open = false, className }: { open?: boolean; className?: string }) {
  return (
    <Icon className={className}>
      {open ? (
        <>
          <path d="M12.5 7.5V6A1.5 1.5 0 0 0 11 4.5H8.84a1 1 0 0 1-.8-.4l-.75-1a1.5 1.5 0 0 0-1.2-.6H3A1.5 1.5 0 0 0 1.5 4v8A1.5 1.5 0 0 0 3 13.5" />
          <path d="M1.7 12.7 3.6 8.4a1.5 1.5 0 0 1 1.37-.9h8.8a.75.75 0 0 1 .69 1.05l-1.75 4.04a1.5 1.5 0 0 1-1.38.91H3" />
        </>
      ) : (
        <path d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.09a1.5 1.5 0 0 1 1.2.6l.75 1a1 1 0 0 0 .8.4H13A1.5 1.5 0 0 1 14.5 6v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12Z" />
      )}
    </Icon>
  );
}

const computer = (kind: ComputerKind) => ({ className }: { className?: string }) => <ComputerIcon kind={kind} className={className} />;

/** 可选的内置图标。键写进协议，其他端按同一个名称查找，不能改。 */
export const BUILTIN_ICONS = {
  laptop: computer("laptop"), desktop: computer("desktop"), "mini-pc": computer("mini-pc"), server: computer("server"),
  code: Code, terminal: SquareTerminal, globe: Globe, book: BookOpen, phone: Smartphone,
};

/** 内置图标的颜色，同样按名称写进协议。所在的行会给图标定色，这里要盖过它。 */
export const ICON_COLORS = {
  blue: "text-status-running!", green: "text-status-success!", orange: "text-status-waiting!", red: "text-status-error!",
};

const own = <T extends object>(map: T, key = ""): T[keyof T] | undefined => Object.hasOwn(map, key) ? map[key as keyof T] : undefined;

/** 不认识的内置图标显示 children，即默认图标。 */
function PlaceIcon({ icon, className, children }: { icon?: DisplayIcon; className?: string; children: ReactNode }) {
  if (icon?.type === "emoji") {
    return <span aria-hidden className={cn("flex size-icon-toolbar shrink-0 items-center justify-center text-ui leading-none", className)}>{icon.emoji}</span>;
  }
  const Builtin = own(BUILTIN_ICONS, icon?.name);
  return Builtin ? createElement(Builtin, { className: cn("size-icon-toolbar shrink-0", className, own(ICON_COLORS, icon?.color)) }) : children;
}

export function HostIcon({ hostId, className }: { hostId: string | undefined; className?: string }) {
  const icon = useApp((state) => state.hosts[hostId ?? ""]?.icon);
  return <PlaceIcon icon={icon} className={className}><ComputerIcon kind={computerKind(hostId)} className={className} /></PlaceIcon>;
}

/** 自带 aria-label 的按钮会盖住里面的标识，用它补上给读屏的说明。 */
export const localNote = (hostId: string | undefined) => hostId === LOCAL_HOST ? t("common.localHost") : undefined;

/** 这个 App 所在电脑的标识，紧挨电脑名，其他电脑不显示。和用户自选的电脑图标无关。只有 peerId 时传 peerId。 */
export function LocalMark({ hostId, peerId, className }: { hostId?: string | undefined; peerId?: string | undefined; className?: string }) {
  useT();
  const note = localNote(useApp((state) => peerId ? peerHostId(state, peerId) : hostId));
  return note && <span role="img" aria-label={note} title={note} className={cn("shrink-0 self-center text-link", className)}><MapPin className="size-icon-sm!" /></span>;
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

export function ProjectIcon({ icon, open, className }: { icon?: DisplayIcon; open?: boolean; className?: string }) {
  return <PlaceIcon icon={icon} className={className}><FolderIcon open={open} className={className} /></PlaceIcon>;
}
