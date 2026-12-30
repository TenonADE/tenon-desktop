// 对话里的文件名：打开文件、运行 HTML 或查看 Git 改动。
import type { PluginArtifactFileLink, PluginLink, ToolLocation } from "@tenonade/protocol";
import { Fragment, useContext, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { projectPath, displayPath, type FileRef, type FileRoots } from "@/lib/file-refs";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { openerFor, openTarget, replyFileTarget } from "@/state/panels";
import { isScratch, sessionProject, useApp, useSlice } from "@/state/store";
import { ThreadContext } from "./scope";

type FileTarget = Extract<PluginLink, { type: "file" | "diff" }>;

/** 这个任务里有没有面板能打开这类内容。没有时不显示成链接。 */
export function useCanOpen(type: FileTarget["type"]): boolean {
  const { sessionId } = useContext(ThreadContext);
  return useApp((state) => {
    if (!sessionId || !openerFor(state, type)) return false;
    // 登记的项目还可能包含子仓库。只排除没有仓库的私有目录。
    const project = sessionProject(state, sessionId);
    return type === "file" || !isScratch(project) || !!project?.repository || !!state.sessions[sessionId]?.session?.workspace?.worktree;
  });
}

export function useMarkdownTarget(file: FileRef | undefined, reply: boolean) {
  const { sessionId } = useContext(ThreadContext);
  const target = useApp(useShallow(state => {
    if (!file) return;
    const link = { type: "file" as const, path: file.path, line: file.line };
    return reply ? replyFileTarget(state, sessionId, link) : link;
  }));
  const canOpen = useCanOpen("file");
  return target?.type === "artifactFile" || canOpen ? target : undefined;
}

export function FileLink({ target, className, children, label, title }: { target: FileTarget | PluginArtifactFileLink; title?: string; className?: string; children: ReactNode; label?: string }) {
  const { sessionId } = useContext(ThreadContext);
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  return (
    <a
      href="#" aria-label={label} title={title ?? label ?? (target.type === "file" && target.line ? `${target.path}:${target.line}` : target.path)}
      onClick={(event) => {
        event.preventDefault();
        openTarget(target, hostId);
      }}
      className={cn("rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-focus", className)}
    >
      {children}
    </a>
  );
}

/** 列表行里的文件名，平时和文字一样，悬停时加下划线。relative 让它盖在整行的展开按钮上面，见 RowTrigger。 */
const rowLinkClass = "relative min-w-0 hover:text-fg hover:underline underline-offset-2";

/** 目录先让出空间，文件名独占整行仍放不下时才截断。 */
export function FilePath({ path, roots, className }: { path: string; roots: FileRoots; className?: string }) {
  const text = displayPath(path, roots);
  const at = text.lastIndexOf("/") + 1;
  return (
    <span title={path} className={cn("flex min-w-0", className)}>
      {at > 0 && <span className="truncate opacity-75">{text.slice(0, at)}</span>}
      <span className="max-w-full shrink-0 truncate">{text.slice(at)}</span>
    </span>
  );
}

export function StepPaths({ files, roots, link }: { files: ToolLocation[]; roots: string[]; link?: FileTarget["type"] | undefined }) {
  const t = useT();
  return files.map(({ path, line }, at) => {
    const name = <FilePath path={path} roots={roots} />;
    return (
      <Fragment key={path}>
        {at > 0 && t("common.listSep")}
        {link && projectPath(path, roots[0]) ? (
          <FileLink target={link === "diff" ? { type: link, path } : { type: link, path, line }}
            label={displayPath(path, roots)} title={line ? `${path}:${line}` : path} className={rowLinkClass}>
            {name}
          </FileLink>
        ) : name}
      </Fragment>
    );
  });
}
