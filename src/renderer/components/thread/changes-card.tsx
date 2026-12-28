import { Collapsible } from "@base-ui/react/collapsible";
import type { ToolItem } from "@tenonade/protocol";
import { CaretDownIcon, FileTextIcon, GitBranchIcon } from "@/components/ui/icons.gen";
import { useContext, useMemo } from "react";
import { cn } from "@/lib/cn";
import { projectPath } from "@/lib/file-refs";
import { changePath, fileChanges, type FileChange } from "@/lib/steps";
import { useT } from "@/i18n";
import { FileLink, useCanOpen } from "./file-link";
import { cardClass } from "./row";
import { Fold, ThreadContext, useExpanded, useProjectRoot } from "./scope";
import { DiffCount, DiffView } from "./sections";

const PREVIEW = 3;
const rowClass =
  "group/file flex h-row w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus [&_svg]:size-icon [&_svg]:shrink-0";

/** 太长时先截中间目录，尽量保留仓库名和文件名。 */
export function FilePath({ path }: { path: string }) {
  const slash = path.lastIndexOf("/") + 1;
  const split = path.indexOf("/", path.startsWith("plugins/") ? "plugins/".length : 0) + 1;
  const prefix = split < slash ? split : 0;
  return (
    <span className="flex min-w-0 flex-1 font-mono text-code">
      {prefix > 0 && <span className="max-w-[50%] shrink-0 truncate text-fg-subtle">{path.slice(0, prefix)}</span>}
      <span dir="rtl" className="min-w-0 truncate">
        <bdi dir="ltr"><span className="text-fg-subtle">{path.slice(prefix, slash)}</span>{path.slice(slash)}</bdi>
      </span>
    </span>
  );
}

function FileRow({ id, file, root }: { id: string; file: FileChange; root: string | undefined }) {
  const t = useT();
  const [open, setOpen] = useExpanded(`${id}/file:${file.path}`);
  const linked = useCanOpen("diff") && !!projectPath(file.path, root);
  const path = changePath(file.path, root);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <div className="flex items-center">
        <Collapsible.Trigger aria-label={path} className={cn(rowClass, "flex-1")} title={file.path}>
          <FileTextIcon className="text-fg-subtle" />
          <FilePath path={path} />
          <span className="font-mono text-code"><DiffCount additions={file.additions} deletions={file.deletions} /></span>
        </Collapsible.Trigger>
        {linked && (
          <FileLink target={{ type: "diff", path: file.path }} label={t("steps.openGit", { path })}
            className="grid size-row shrink-0 place-items-center text-fg-muted hover:bg-hover hover:text-fg">
            <GitBranchIcon className="size-icon" />
          </FileLink>
        )}
      </div>
      <Fold>
        <div className="space-y-2 px-2 pt-1 pb-2">
          {file.diffs.map((diff, at) => <DiffView key={at} diff={diff} />)}
        </div>
      </Fold>
    </Collapsible.Root>
  );
}

/** 一轮改动的文件，改得多的在前，先显示 3 个；点文件在卡内看改动。 */
export function ChangesCard({ id, edits }: { id: string; edits: ToolItem[] }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const root = useProjectRoot(sessionId);
  const files = useMemo(() => fileChanges(edits), [edits]);
  const [all, setAll] = useExpanded(`${id}/files`);
  const row = (file: FileChange) => <FileRow key={file.path} id={id} file={file} root={root} />;
  return (
    <Collapsible.Root open={all} onOpenChange={setAll} render={<section aria-label={t("steps.filesChanged", { count: files.length })} />} className={cn(cardClass, "p-1")}>
      <div className="flex h-row items-center gap-2 px-2 font-semibold text-fg">
        {t("steps.filesChanged", { count: files.length })}
        <span className="font-normal">
          <DiffCount additions={files.reduce((sum, file) => sum + file.additions, 0)} deletions={files.reduce((sum, file) => sum + file.deletions, 0)} />
        </span>
      </div>
      {files.slice(0, PREVIEW).map(row)}
      {files.length > PREVIEW && (
        <>
          <Fold>{files.slice(PREVIEW).map(row)}</Fold>
          <Collapsible.Trigger className={cn(rowClass, "text-fg-subtle")}>
            <CaretDownIcon className={cn("transition-transform", all && "rotate-180")} />
            {all ? t("steps.collapse") : t("steps.showMoreFiles", { count: files.length - PREVIEW })}
          </Collapsible.Trigger>
        </>
      )}
    </Collapsible.Root>
  );
}

export const ChangesRow = ({ item }: { item: { id: string; edits: ToolItem[] } }) => <ChangesCard id={item.id} edits={item.edits} />;
