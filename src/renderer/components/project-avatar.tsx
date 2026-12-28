// 两行列表和任务页顶栏的圆形头像，规则见 ../design/SPEC.md 的“项目头像”。
import type { DisplayIcon, Project, ProjectAvatar } from "@tenonade/protocol";
import { ChatCircleIcon } from "@/components/ui/icons.gen";
import type { CSSProperties, ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { objectImage } from "@/components/ui/place-icons";
import { cn } from "@/lib/cn";
import { folderOf } from "@/lib/sidebar-groups";
import { avatarColor, initials, type AvatarColor } from "@/lib/project-avatar";
import { isScratch, isSuperAgent, sessionHost, sessionProject, sessionRuntimeLabel, useApp, useSessionAvatar } from "@/state/store";
import { DomoAvatar } from "./domo-avatar";
import { HarnessMark } from "./harness-mark";

/** 头像本身。图片没读到时显示字母。 */
export function AvatarFace({ name, color, icon, avatar, image, size, style }: {
  /** 项目名，省略时是没有项目的对话。 */
  name?: string;
  color: AvatarColor; icon?: DisplayIcon; avatar?: ProjectAvatar;
  /** 图片头像的 data URL。 */
  image?: string;
  /** 边长，CSS 长度。 */
  size: string; style?: CSSProperties;
}) {
  // 两个都有时用 avatar。
  const shown = avatar ? undefined : icon;
  const emoji = shown?.type === "emoji" ? shown.emoji : undefined;
  const object = shown?.type === "builtin" ? objectImage(shown.name) ?? objectImage("folder") : undefined;
  const content: ReactNode = avatar?.type === "image" && image ? <img src={image} alt="" draggable={false} className="size-full object-cover" />
    : name === undefined ? <ChatCircleIcon weight="fill" className="size-1/2" />
      : object ? <img src={object} alt="" draggable={false} className="size-[62%] object-contain" />
        : emoji ?? (avatar?.type === "text" ? avatar.text : initials(name));
  return (
    <span
      aria-hidden data-color={color} className="flex shrink-0 items-center justify-center overflow-hidden rounded-full leading-none font-semibold whitespace-nowrap text-white"
      style={{
        width: size, height: size, fontSize: `calc(${size} * ${emoji ? 0.55 : 0.38})`,
        background: object ? "var(--tn-surface-field)" : emoji ? `var(--tn-avatar-${color}-tint)` : `linear-gradient(var(--tn-avatar-${color}-from), var(--tn-avatar-${color}-to))`, ...style,
      }}
    >
      {content}
    </span>
  );
}

/** 项目的头像，右下角嵌 Agent 图标，图标外面挖掉一圈露出底色。 */
export function ProjectMark({ project, image, harness = "", size, dimAgent }: { project?: Project; image?: string; harness?: string; size: string; dimAgent?: boolean }) {
  const own = isScratch(project) ? undefined : project;
  const center = `calc(${size} * 0.78 + 3px) calc(${size} * 0.78 + 2px)`;
  return (
    <span aria-hidden className="relative block shrink-0" style={{ width: size, height: size }}>
      <AvatarFace
        name={own?.name} color={own ? avatarColor(own.path) : "slate"} icon={own?.icon} avatar={own?.avatar} image={image} size={size}
        style={harness ? { maskImage: `radial-gradient(circle at ${center}, transparent calc(${size} * 0.22), black calc(${size} * 0.22 + 0.5px))` } : undefined}
      />
      {harness && (
        <span className="absolute -right-[3px] -bottom-0.5 flex items-center justify-center" style={{ width: `calc(${size} * 0.44)`, height: `calc(${size} * 0.44)` }}>
          <HarnessMark name={harness} className={cn("size-3/4", dimAgent && "opacity-50 grayscale")} />
        </span>
      )}
    </span>
  );
}

/** 对话的头像：所在项目和 Agent。总管和它的话题用总管自己的头像。 */
export function TaskAvatar({ id, size = "var(--tn-size-avatar)", dimAgent }: { id: string; size?: string; dimAgent?: boolean }) {
  const agentId = useApp((state) => state.sessions[id]?.session?.topicOf ?? (isSuperAgent(state, id) ? id : undefined));
  const domo = useSessionAvatar(agentId ?? id);
  const [project, image] = useApp(useShallow((state) => {
    const own = sessionProject(state, id);
    if (!own || isScratch(own)) return [];
    const host = sessionHost(state, id)!;
    const folder = folderOf(host.projects, own);
    return [folder, folder.avatar?.type === "image" ? host.avatars[folder.avatar.id] : undefined] as const;
  }));
  const harness = useApp((state) => sessionRuntimeLabel(state, id));
  if (agentId) return <DomoAvatar {...domo} id={agentId} mood="idle" size={size} />;
  return <ProjectMark project={project} image={image} harness={harness} size={size} dimAgent={dimAgent} />;
}

/** 单行列表里的对话图标：总管和它的话题用总管的头像，其他用 Agent 图标。 */
export function TaskMark({ id }: { id: string }) {
  const agent = useApp((state) => !!state.sessions[id]?.session?.topicOf || isSuperAgent(state, id));
  const harness = useApp((state) => sessionRuntimeLabel(state, id));
  return agent ? <TaskAvatar id={id} size="var(--tn-size-icon-toolbar)" /> : <HarnessMark name={harness} className="shrink-0 text-fg-subtle" />;
}
