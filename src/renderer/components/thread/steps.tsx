// 步骤：连续的思考和工具合成一行摘要，展开后逐条列出，每条还能再展开看内容。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ToolKind, ToolLocation } from "@tenonade/protocol";
import {
  ArrowsLeftRightIcon, BrainIcon, CaretDownIcon, CaretRightIcon, CaretUpIcon, FileTextIcon, FileXIcon, FolderOpenIcon, GlobeIcon, MagnifyingGlassIcon,
  PencilSimpleIcon, TerminalWindowIcon, WrenchIcon,
  type Icon as IconType,
} from "@phosphor-icons/react";
import { Fragment, useContext } from "react";
import { cn } from "@/lib/cn";
import type { StepItem, StepsItem } from "@/lib/group-timeline";
import { projectPath } from "@/lib/file-refs";
import { elapsedText, kindOf, relativePath, stepDetail, stepFiles, stepRunning, stepText, stepVerb, summarizeSteps } from "@/lib/steps";
import { toolSections } from "@/lib/tool-output";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { FileLink, rowLinkClass, useCanOpen } from "./file-link";
import { RowTrigger } from "./row";
import { Fold, ThreadContext, useExpanded, useProjectRoot } from "./scope";
import { DiffCount, preClass, Section, ToolSections } from "./sections";

const ICONS: Record<ToolKind, IconType> = {
  read: FileTextIcon,
  edit: PencilSimpleIcon,
  delete: FileXIcon,
  move: FolderOpenIcon,
  search: MagnifyingGlassIcon,
  execute: TerminalWindowIcon,
  think: BrainIcon,
  fetch: GlobeIcon,
  switch_mode: ArrowsLeftRightIcon,
  other: WrenchIcon,
};
/** 图标圆底的颜色。 */
const TONES: Record<ToolKind, string> = {
  read: "bg-tool-read", fetch: "bg-tool-read", search: "bg-tool-search", edit: "bg-tool-edit", delete: "bg-tool-edit", move: "bg-tool-edit",
  execute: "bg-tool-exec", think: "bg-tool-think", switch_mode: "bg-tool-think", other: "bg-tool-think",
};

export function ToolIcon({ kind, failed = false, className }: { kind: ToolKind; failed?: boolean; className?: string }) {
  const Icon = ICONS[kind];
  return (
    <span aria-hidden data-tool className={cn("grid size-5 shrink-0 place-items-center rounded-full text-white", failed ? "bg-tool-fail" : TONES[kind], className)}>
      <Icon weight="fill" className="size-3" />
    </span>
  );
}

const MONO: ReadonlySet<ToolKind> = new Set(["read", "edit", "delete", "move", "search", "execute"]);
const CHANGES: ReadonlySet<ToolKind> = new Set(["edit", "delete", "move"]);

/** 不到这么久的步骤不写用时。 */
const LONG_STEP = 1000;

export function StepTime({ step: { status, startedAt, endedAt } }: { step: StepItem }) {
  if (startedAt === undefined) return null;
  if (status === "running") return <Elapsed since={startedAt} from={LONG_STEP} />;
  return endedAt !== undefined && endedAt - startedAt >= LONG_STEP ? elapsedText(endedAt - startedAt) : null;
}

function Step({ step, root }: { step: StepItem; root: string | undefined }) {
  const t = useT();
  const [open, setOpen] = useExpanded(step.id);
  const kind = kindOf(step);
  const sections = step.type === "tool" ? toolSections(step) : [];
  const canOpen = step.type === "tool" ? sections.length > 0 : step.text !== "";
  const diffs = step.type === "tool" ? step.content.filter((content) => content.type === "diff") : [];
  // 改动过的文件看 diff，其余看文件本身。
  const type = diffs.length > 0 || CHANGES.has(kind) ? "diff" : "file";
  const canLink = useCanOpen(type);
  const files = stepFiles(step);
  const linked = canLink && files.some(({ path }) => projectPath(path, root));
  const link = ({ path, line }: ToolLocation) => {
    const text = relativePath(path, root);
    if (!canLink || !projectPath(path, root)) return text;
    return <FileLink target={type === "diff" ? { type, path } : { type, path, line }} className={rowLinkClass}>{text}</FileLink>;
  };
  return (
    <Collapsible.Root data-step={step.id} open={open && canOpen} onOpenChange={setOpen} disabled={!canOpen}
      className={cn("tn-step", stepRunning(step) && "tn-step-live")}>
      <RowTrigger
        label={linked ? stepText(step, root) : undefined} open={open && canOpen}
        title={step.type === "tool" ? step.title : undefined}
        className="group flex h-row w-full min-w-0 items-center gap-2 rounded-md pr-1.5 text-left outline-none enabled:hover:bg-hover has-[button:enabled]:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      >
        <ToolIcon kind={kind} failed={step.status === "failed"} />
        <span className="shrink-0 font-semibold text-fg">{stepVerb(step)}</span>
        <span className={cn("min-w-0 flex-1 truncate", MONO.has(kind) && "font-mono text-code")}>
          {linked ? files.map((file, at) => <Fragment key={file.path}>{at > 0 && t("common.listSep")}{link(file)}</Fragment>) : stepDetail(step, root)}
        </span>
        {diffs.length > 0 && (
          <span className="font-mono text-code">
            <DiffCount additions={diffs.reduce((sum, diff) => sum + diff.additions, 0)} deletions={diffs.reduce((sum, diff) => sum + diff.deletions, 0)} />
          </span>
        )}
        {step.status === "failed" && (
          <span className="shrink-0 rounded-full bg-status-error-surface px-2 text-meta text-status-error">{t("steps.failedTag")}</span>
        )}
        {step.status === "cancelled" && <span className="shrink-0 text-meta text-fg-subtle">{t("steps.cancelledTag")}</span>}
        <span data-step-time className="shrink-0 text-meta tabular-nums text-fg-subtle empty:hidden"><StepTime step={step} /></span>
        {canOpen && (
          <CaretDownIcon className="size-icon shrink-0 opacity-0 transition-[transform,opacity] group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[panel-open]:rotate-180 group-data-[panel-open]:opacity-100" />
        )}
      </RowTrigger>
      <Fold>
        <div className="mt-0.5 mb-2 ml-7 space-y-1 rounded-md bg-code-surface px-3 py-1.5">
          {step.type === "tool"
            ? <ToolSections sections={sections} path={(path) => link({ path })} />
            : <Section label={t("steps.content")} copy={step.text}><pre className={cn(preClass, "font-sans")}>{step.text}</pre></Section>}
        </div>
      </Fold>
    </Collapsible.Root>
  );
}

export function StepsRow({ item }: { item: StepsItem }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const root = useProjectRoot(sessionId);
  const [open, setOpen] = useExpanded(item.id);
  const { parts, failed, icons, current } = summarizeSteps(item.steps);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} className="text-ui text-fg-muted">
      <Collapsible.Trigger className="group -ml-1.5 flex h-row max-w-full items-center gap-2 rounded-md px-1.5 text-left outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
        <CaretRightIcon className="size-icon shrink-0 transition-transform group-data-[panel-open]:rotate-90" />
        <span className="flex shrink-0">
          {icons.map((kind, at) => <ToolIcon key={kind} kind={kind} className={cn("ring-[1.5px] ring-raised", at > 0 && "-ml-1.25")} />)}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          {parts.map((part, at) => (
            <span key={at} className="flex min-w-0 items-center gap-1.5">
              {at > 0 && <span aria-hidden>·</span>}
              <span className="truncate">{part.text}</span>
              {part.additions !== undefined && <DiffCount additions={part.additions} deletions={part.deletions!} />}
            </span>
          ))}
          {failed > 0 && (
            <span className="shrink-0 text-status-error">
              {parts.length > 0 && <span aria-hidden className="mr-1.5 text-fg-muted">·</span>}{t("steps.failed", { count: failed })}
            </span>
          )}
          {/* 放不下时先截当前这一步，前面的摘要保持完整。 */}
          {current && (
            <span className="flex min-w-24 shrink-[9999] items-center gap-1.5">
              {(parts.length > 0 || failed > 0) && <span aria-hidden>·</span>}
              <span className={cn("truncate", current.status === "running" && "tn-shine")}>
                {current.type === "tool" ? stepText(current, root) : stepVerb(current)}
              </span>
            </span>
          )}
        </span>
      </Collapsible.Trigger>
      <Fold>
        <div>
          {item.steps.map((step) => <Step key={step.id} step={step} root={root} />)}
          <Collapsible.Trigger className="mt-1 flex h-row w-full items-center gap-2 border-t border-line-subtle text-left text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
            <CaretUpIcon className="size-icon" />{t("steps.collapse")}
          </Collapsible.Trigger>
        </div>
      </Fold>
    </Collapsible.Root>
  );
}
