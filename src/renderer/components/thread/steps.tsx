// 步骤：连续的思考和工具合成一行摘要，展开后逐条列出，每条还能再展开看内容。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ToolKind } from "@tenonade/protocol";
import {
  ArrowsLeftRightIcon, LightbulbIcon, CaretRightIcon, CaretUpIcon, FileArrowRightIcon, FileTextIcon, FileXIcon, FolderOpenIcon, GlobeIcon, MagnifyingGlassIcon,
  PencilSimpleIcon, TerminalWindowIcon, WrenchIcon,
  type Icon as IconType,
} from "@/components/ui/icons.gen";
import { useContext } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { openTarget } from "@/state/panels";
import { cn } from "@/lib/cn";
import type { StepItem, StepsItem } from "@/lib/group-timeline";
import { projectPath, workspacePath } from "@/lib/file-refs";
import { elapsedText, kindOf, stepFiles, stepParts, stepRunning, stepsSince, stepText, stepVerb, summarizeSteps, thoughtParts } from "@/lib/steps";
import { tenonView, toolSections } from "@/lib/tool-output";
import { tenonToolName } from "@/lib/tenon-tools";
import { sessionHost, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { StepPaths, useCanOpen } from "./file-link";
import { Markdown } from "./markdown";
import { foldRowsClass, OpenCaret, openRowClass, RowTrigger } from "./row";
import { Fold, ThreadContext, useAwaiting, useExpanded, useFileRoots } from "./scope";
import { ScrollBox } from "./scroll-box";
import { Block, blockPre, DiffCount, ToolSections, useToolChat } from "./sections";

const ICONS: Record<ToolKind, IconType> = {
  read: FileTextIcon,
  edit: PencilSimpleIcon,
  delete: FileXIcon,
  move: FolderOpenIcon,
  search: MagnifyingGlassIcon,
  execute: TerminalWindowIcon,
  think: LightbulbIcon,
  fetch: GlobeIcon,
  switch_mode: ArrowsLeftRightIcon,
  other: WrenchIcon,
};
/** 图标圆底的颜色。外观里选了灰色时由 thread.css 换掉。 */
const TONES: Record<ToolKind, string> = {
  read: "bg-tool-read", fetch: "bg-tool-read", search: "bg-tool-search", edit: "bg-tool-edit", delete: "bg-tool-edit", move: "bg-tool-edit",
  execute: "bg-tool-exec", think: "bg-tool-think", switch_mode: "bg-tool-other", other: "bg-tool-other",
};

export function ToolIcon({ kind, failed = false, className }: { kind: ToolKind; failed?: boolean; className?: string }) {
  const Icon = ICONS[kind];
  return (
    <span aria-hidden data-tool={failed ? "failed" : kind} className={cn("grid size-chip shrink-0 place-items-center rounded-full text-white", failed ? "bg-tool-fail" : TONES[kind], className)}>
      <Icon weight="fill" className="size-[calc(var(--tn-size-icon)-4px)]" />
    </span>
  );
}

const MONO: ReadonlySet<ToolKind> = new Set(["read", "edit", "delete", "move", "search", "execute"]);
const CHANGES: ReadonlySet<ToolKind> = new Set(["edit", "delete", "move"]);

/** 不到这么久不写用时。 */
const LONG_STEP = 1000;

/** 一步或一段步骤的用时，从第一步开始到最后一步结束，等批准的时间不算。 */
export function StepTime({ steps }: { steps: readonly StepItem[] }) {
  const since = useSlice(useContext(ThreadContext).sessionId, (slice) => stepsSince(steps, slice.decidedAt));
  if (since === undefined) return null;
  const current = steps.findLast(stepRunning);
  if (current) return current.status === "running" ? <Elapsed since={since} from={LONG_STEP} /> : null;
  if (steps.at(-1)!.endedAt === undefined) return null;
  const ms = Math.max(...steps.map(({ endedAt = 0 }) => endedAt)) - since;
  return ms >= LONG_STEP ? elapsedText(ms) : null;
}

/** 行尾靠右的用时。 */
const RowTime = ({ steps, waiting }: { steps: readonly StepItem[]; waiting: boolean }) => (
  <span data-step-time className="ml-auto shrink-0 pl-1 text-meta tabular-nums text-fg-subtle empty:hidden">{!waiting && <StepTime steps={steps} />}</span>
);

/** 思考的正文，直接接在这一行下面。颜色要盖过 .prose-tn 自带的。 */
const Thought = ({ id, text }: { id: string; text: string }) => (
  <div className="mb-2 ml-after-chip"><Markdown id={id} text={text} className="text-ui text-fg-muted!" /></div>
);

function Step({ step, roots, waiting }: { step: StepItem; roots: string[]; waiting: boolean }) {
  const t = useT();
  const [open, setOpen] = useExpanded(step.id);
  const kind = kindOf(step);
  const { sessionId } = useContext(ThreadContext);
  const images = useApp(state => sessionHost(state, sessionId)?.features.sessionImages);
  const ordinary = useApp(state => sessionHost(state, sessionId)?.relayTier === "ordinary");
  const name = step.type === "tool" && tenonToolName(step.title);
  const view = step.type === "tool" ? tenonView(step) : undefined;
  const chat = useToolChat(view?.chat);
  const hasCard = useSlice(sessionId, slice => name === "submit_topic" && step.status === "completed" &&
    slice.items.some(item => item.type === "topicResult" && item.turnId === step.turnId && item.topicSessionId === sessionId));
  const hasInput = ordinary && !name && step.type === "tool" && step.rawInput !== null;
  const input = open && hasInput ? JSON.stringify(step.rawInput, null, 2) : "";
  const sections = step.type === "tool" && !hasCard ? toolSections(step, images) : [];
  const thought = step.type === "reasoning" ? thoughtParts(step.text).body : "";
  const canOpen = hasInput || sections.length > 0 || thought !== "";
  const [verb, detail] = stepParts(step, roots, waiting, chat.title);
  const diffs = step.type === "tool" ? step.content.filter((content) => content.type === "diff") : [];
  // 改动过的文件看 diff，其余看文件本身。
  const type = diffs.length > 0 || CHANGES.has(kind) ? "diff" : "file";
  const canLink = useCanOpen(type);
  const files = stepFiles(step);
  const link = canLink && files.some(({ path }) => projectPath(path, roots[0])) ? type : undefined;
  const canView = useCanOpen("file");
  const file = canView && kind !== "delete" && files.length === 1 && workspacePath(files[0]!.path, roots) ? files[0] : undefined;
  if (view?.jump && chat.open) return (
    <div data-step={step.id} className="tn-step">
      <button type="button" className={openRowClass} onClick={chat.open}>
        <ToolIcon kind={kind} />
        <span className="shrink-0 font-semibold text-fg">{verb}</span>
        <span className="min-w-0 truncate text-link">{detail}</span>
        <CaretRightIcon aria-hidden className="size-icon-sm shrink-0" />
        <RowTime steps={[step]} waiting={waiting} />
      </button>
    </div>
  );
  return (
    <Collapsible.Root data-step={step.id} open={open && canOpen} onOpenChange={setOpen} disabled={!canOpen}
      className={cn("tn-step", stepRunning(step) && !waiting && "tn-step-live")}>
      <RowTrigger
        label={link || file ? [verb, detail].join(" ") : undefined} open={open && canOpen}
        title={files.length ? files.map(f => f.path).join("\n") : view ? [verb, detail].filter(Boolean).join(" ") : step.type === "tool" ? step.title : detail}
        className={openRowClass}
      >
        <ToolIcon kind={kind} failed={step.status === "failed"} />
        <span className="shrink-0 font-semibold text-fg">{verb}</span>
        <span className={cn("min-w-0", files.length ? "flex" : "truncate", MONO.has(kind) && "font-mono text-code")}>
          {files.length ? <StepPaths files={files} roots={roots} link={link} /> : detail}
        </span>
        {diffs.length > 0 && (
          <span className="font-mono text-code">
            <DiffCount additions={diffs.reduce((sum, diff) => sum + diff.additions, 0)} deletions={diffs.reduce((sum, diff) => sum + diff.deletions, 0)} />
          </span>
        )}
        {step.status === "failed" && !view && (
          <span className="shrink-0 rounded-full bg-status-error-surface px-2 text-meta text-status-error">{t("steps.failedTag")}</span>
        )}
        {step.status === "cancelled" && <span className="shrink-0 text-meta text-fg-subtle">{t("steps.cancelledTag")}</span>}
        {file && (
          <Tooltip content={t("steps.openFile")}>
            <button type="button" aria-label={t("steps.openFile")}
              className="relative grid size-6 shrink-0 place-items-center rounded-sm text-fg-subtle opacity-0 outline-none transition-opacity group-hover:opacity-100 group-has-focus-visible:opacity-100 hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
              onClick={() => openTarget({ type: "file", path: file.path, line: file.line })}>
              <FileArrowRightIcon className="size-icon" />
            </button>
          </Tooltip>
        )}
        {canOpen && <OpenCaret />}
        <RowTime steps={[step]} waiting={waiting} />
      </RowTrigger>
      <Fold>
        {step.type === "tool" ? (
          <div className="mt-0.5 mb-2 ml-after-chip space-y-2">
            {input && <Block copy={input}><ScrollBox as="pre" className={blockPre}>{input}</ScrollBox></Block>}
            {step.outputTruncated && !name && <p className="text-meta text-fg-subtle">{t("relay.clipped")}</p>}
            <ToolSections id={step.id} sections={sections} roots={roots} link={link} />
          </div>
        ) : <Thought id={step.id} text={thought} />}
      </Fold>
    </Collapsible.Root>
  );
}

/** 摘要和轮次状态共用。文件名与目录分开截断。 */
export function CurrentStep({ step, roots, waiting = false }: { step: StepItem; roots: string[]; waiting?: boolean }) {
  const files = stepFiles(step);
  if (!files.length) return step.type === "tool" ? stepText(step, roots, waiting) : stepVerb(step);
  return (
    <span className="flex min-w-0">
      <span className="shrink-0 whitespace-pre">{stepVerb(step, waiting)} </span>
      <StepPaths files={files} roots={roots} />
    </span>
  );
}

export function StepsRow({ item: { id, steps } }: { item: StepsItem }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const roots = useFileRoots(sessionId);
  const [open, setOpen] = useExpanded(id);
  const awaiting = useAwaiting(sessionId);
  const { parts, icons, current } = summarizeSteps(steps);
  const waiting = !!current && awaiting.includes(current.id);
  // 只有一步思考时标题已经写在这一行，点开直接是正文。
  const only = steps.length === 1 && steps[0]!.type === "reasoning" ? thoughtParts(steps[0]!.text).body : undefined;
  const canOpen = only !== "";
  return (
    <Collapsible.Root open={open && canOpen} onOpenChange={setOpen} disabled={!canOpen} className="text-ui text-fg-muted">
      <Collapsible.Trigger className={cn(openRowClass, "transition-colors enabled:hover:text-fg")}>
        <span className="flex shrink-0 items-center">
          {icons.map((kind, at) => <ToolIcon key={kind} kind={kind} className={cn("ring-[1.5px] ring-raised", at > 0 && "-ml-1")} />)}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          {parts.map((part, at) => (
            <span key={at} className="flex min-w-0 items-center gap-1.5">
              {at > 0 && <span aria-hidden>·</span>}
              <span className="truncate">{part.text}</span>
              {part.additions !== undefined && <DiffCount additions={part.additions} deletions={part.deletions!} />}
            </span>
          ))}
          {/* 放不下时先截当前这一步，前面的摘要保持完整。 */}
          {current && (
            <span className="flex min-w-24 shrink-[9999] items-center gap-1.5">
              {parts.length > 0 && <span aria-hidden>·</span>}
              <span className={cn("truncate", current.status === "running" && !waiting && "tn-shine")}>
                <CurrentStep step={current} roots={roots} waiting={waiting} />
              </span>
            </span>
          )}
        </span>
        {canOpen && <OpenCaret />}
        <RowTime steps={steps} waiting={waiting} />
      </Collapsible.Trigger>
      <Fold className={foldRowsClass}>
        {only ? <Thought id={steps[0]!.id} text={only} /> : (
          <div>
            {steps.map((step) => <Step key={step.id} step={step} roots={roots} waiting={awaiting.includes(step.id)} />)}
            <Collapsible.Trigger className="mt-1 flex h-row w-full items-center gap-2 border-t border-line-subtle text-left text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
              <CaretUpIcon className="size-icon" />{t("steps.collapse")}
            </Collapsible.Trigger>
          </div>
        )}
      </Fold>
    </Collapsible.Root>
  );
}
