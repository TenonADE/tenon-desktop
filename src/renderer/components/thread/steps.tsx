// 步骤：连续的思考和工具合成一行摘要，展开后逐条列出，每条还能再展开看内容。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ToolKind } from "@tenonade/protocol";
import {
  ArrowsLeftRightIcon, LightbulbIcon, CaretRightIcon, CaretUpIcon, EyeIcon, FileArrowRightIcon, FileTextIcon, FileXIcon, FolderOpenIcon, GlobeIcon, MagnifyingGlassIcon,
  PencilSimpleIcon, TerminalWindowIcon, WrenchIcon,
  type Icon as IconType, type IconWeight,
} from "@/components/ui/icons.gen";
import { Fragment, useContext } from "react";
import { DEFAULT_PREFERENCE, type ToolIcons } from "../../../shared/theme";
import { Tooltip } from "@/components/ui/tooltip";
import { openTarget } from "@/state/panels";
import { cn } from "@/lib/cn";
import type { StepItem, StepsItem } from "@/lib/group-timeline";
import { projectPath, workspacePath } from "@/lib/file-refs";
import { elapsedText, kindOf, lineTotals, runState, stepFiles, stepParts, stepRunning, stepsSince, stepText, stepVerb, summarizeSteps, thoughtParts, type StepAction, type StepGroup } from "@/lib/steps";
import { tenonView, toolSections } from "@/lib/tool-output";
import { tenonToolName } from "@/lib/tenon-tools";
import { sessionHost, useApp, useSlice } from "@/state/store";
import { useTheme } from "@/theme";
import { useT } from "@/i18n";
import { Elapsed } from "./elapsed";
import { StepPaths, useCanOpen } from "./file-link";
import { Markdown } from "./markdown";
import { foldRowsClass, OpenCaret, openRowClass, RowTrigger } from "./row";
import { RunMark } from "./run-mark";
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
/** 莫兰迪工具色（非灰预设使用；失败始终用 tool.fail）。 */
const COLOR_TONES: Record<ToolKind, string> = {
  read: "text-tool-read", fetch: "text-tool-read", search: "text-tool-search", edit: "text-tool-edit", delete: "text-tool-edit", move: "text-tool-edit",
  execute: "text-tool-exec", think: "text-tool-think", switch_mode: "text-tool-other", other: "text-tool-other",
};

const iconWeightOf = (style: ToolIcons): IconWeight =>
  style === "gray-solid" || style === "color-solid" ? "solid" : style === "color-duotone" ? "fill" : "regular";
const isColoredStyle = (style: ToolIcons) => style.startsWith("color-");

function readTheme<T>(select: (state: typeof DEFAULT_PREFERENCE) => T): T {
  // 部分纯逻辑单测将 @/theme 置为空 mock，此时安全回退到默认值。
  return typeof useTheme === "function" ? useTheme(select) : select(DEFAULT_PREFERENCE);
}

function ToolGlyph({ Icon, tone, preset, failed = false, compact = false, kind, className }: {
  Icon: IconType; tone: string; preset: ToolIcons; failed?: boolean; compact?: boolean; kind: string; className?: string;
}) {
  const color = failed ? "text-tool-fail" : isColoredStyle(preset) ? tone : "text-fg-muted";
  const weight = iconWeightOf(preset);
  if (preset === "color-halo") {
    return (
      <span
        aria-hidden
        data-tool={failed ? "failed" : kind}
        data-tool-style={preset}
        className={cn("grid size-chip shrink-0 place-items-center rounded-full bg-current/15", color, className)}
      >
        <Icon weight="regular" className="size-[calc(var(--tn-size-icon)-4px)]" />
      </span>
    );
  }
  const sizeClass = preset === "color-duotone" ? "size-[calc(var(--tn-size-icon)-1px)]" : "size-icon-sm";
  if (compact) {
    return (
      <span aria-hidden data-tool={failed ? "failed" : kind} data-tool-style={preset} className={cn("inline-flex shrink-0 items-center justify-center", color, className)}>
        <Icon weight={weight} className={sizeClass} />
      </span>
    );
  }
  return (
    <span aria-hidden data-tool={failed ? "failed" : kind} data-tool-style={preset} className={cn("grid size-chip shrink-0 place-items-center", color, className)}>
      <Icon weight={weight} className={sizeClass} />
    </span>
  );
}

export function ToolIcon({ kind, failed = false, preset, compact = false, className }: {
  kind: ToolKind; failed?: boolean; preset?: ToolIcons; compact?: boolean; className?: string;
}) {
  const active = readTheme((state) => state.toolIcons);
  return <ToolGlyph Icon={ICONS[kind]} tone={COLOR_TONES[kind]} preset={preset ?? active} failed={failed} compact={compact} kind={kind} className={className} />;
}

/** 收起时四个动作的图标，按外观所选工具图标预设绘制。 */
const ACTIONS: Record<StepAction, [icon: IconType, tone: string]> = {
  edit: [PencilSimpleIcon, "text-tool-edit"],
  execute: [TerminalWindowIcon, "text-tool-exec"],
  read: [EyeIcon, "text-tool-read"],
  other: [WrenchIcon, "text-tool-other"],
};

export function ActionIcon({ action, preset, compact = true }: { action: StepAction; preset?: ToolIcons; compact?: boolean }) {
  const active = readTheme((state) => state.toolIcons);
  const [Icon, tone] = ACTIONS[action];
  return <ToolGlyph Icon={Icon} tone={tone} preset={preset ?? active} compact={compact} kind={action} />;
}

/** 纯图标模式下的单个动作项（无胶囊底，悬停看完整说法）。 */
function ActionItem({ group: { action, count, text, additions, deletions } }: { group: StepGroup }) {
  return (
    <Tooltip content={text}>
      <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
        <span className="sr-only">{text}</span>
        <ActionIcon action={action} />
        {count > 1 && <span aria-hidden><span className="text-fg-subtle">×</span>{count}</span>}
        {additions !== undefined && <DiffCount additions={additions} deletions={deletions!} />}
      </span>
    </Tooltip>
  );
}

const MONO: ReadonlySet<ToolKind> = new Set(["read", "edit", "delete", "move", "search", "execute"]);
const CHANGES: ReadonlySet<ToolKind> = new Set(["edit", "delete", "move"]);

/** 不到这么久不写用时。 */
const LONG_STEP = 1000;

/** 一步或一段步骤的用时，从第一步开始到最后一步结束，等批准的时间不算。live 表示还会继续，两步之间也接着走。 */
export function StepTime({ steps, live = false }: { steps: readonly StepItem[]; live?: boolean }) {
  const since = useSlice(useContext(ThreadContext).sessionId, (slice) => stepsSince(steps, slice.decidedAt));
  if (since === undefined) return null;
  const current = steps.findLast(stepRunning);
  if (current || live) return current?.status !== "pending" ? <Elapsed since={since} from={LONG_STEP} /> : null;
  if (steps.at(-1)!.endedAt === undefined) return null;
  const ms = Math.max(...steps.map(({ endedAt = 0 }) => endedAt)) - since;
  return ms >= LONG_STEP ? elapsedText(ms) : null;
}

/** 行尾靠右的用时。 */
const RowTime = ({ steps, waiting, live = false }: { steps: readonly StepItem[]; waiting: boolean; live?: boolean }) => (
  <span data-step-time className="ml-auto shrink-0 pl-1 text-meta tabular-nums text-fg-subtle empty:hidden">{!waiting && <StepTime steps={steps} live={live} />}</span>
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

/** 正在做的一步，两步之间没有。 */
function LiveStep({ step, roots, waiting }: { step: StepItem | undefined; roots: string[]; waiting: boolean }) {
  const t = useT();
  const files = step ? stepFiles(step) : [];
  const [verb, detail] = !step ? [t("steps.working")] : step.type === "tool" ? stepParts(step, roots, waiting) : [stepVerb(step)];
  return (
    <>
      <RunMark state={runState(step, waiting)} />
      <span className={cn("shrink-0 font-medium", waiting ? "text-status-waiting" : "text-fg")}>{verb}</span>
      {detail && (
        <span className={cn("min-w-0", files.length ? "flex" : "truncate", MONO.has(kindOf(step!)) && "font-mono text-code")}>
          {files.length ? <StepPaths files={files} roots={roots} /> : detail}
        </span>
      )}
    </>
  );
}

/** 做完的一段。按外观“过程样式”显示为图标 + 文字或纯图标。 */
function DoneSteps({ steps, roots }: { steps: readonly StepItem[]; roots: string[] }) {
  const t = useT();
  const stepStyle = readTheme((state) => state.stepStyle);
  const { groups, step, failed, thought } = summarizeSteps(steps);
  const files = step ? stepFiles(step) : [];
  const lines = step?.type === "tool" && step.status === "completed" ? lineTotals([step]) : {};
  if (groups.length > 0) {
    if (stepStyle === "text") {
      return (
        <span className="flex min-w-0 items-center gap-2 overflow-hidden">
          <span className="inline-flex shrink-0 items-center gap-1">
            {groups.map((group) => <ActionIcon key={group.action} action={group.action} />)}
          </span>
          <span className="min-w-0 truncate">
            {groups.map((group, index) => (
              <Fragment key={group.action}>
                {index > 0 && <span aria-hidden className="mx-1.5 text-fg-subtle/50">·</span>}
                <span>{group.text}</span>
                {group.additions !== undefined && (
                  <>
                    {" "}
                    <DiffCount additions={group.additions} deletions={group.deletions!} />
                  </>
                )}
              </Fragment>
            ))}
            {failed > 0 && (
              <>
                <span aria-hidden className="mx-1.5 text-fg-subtle/50">·</span>
                <span className="text-status-error">{t("steps.failed", { count: failed })}</span>
              </>
            )}
          </span>
        </span>
      );
    }
    // 纯图标：只留一行，放不下的换到下一行被裁掉，所以失败数和靠后的动作先让位。
    return (
      <span className="flex h-[calc(var(--tn-size-icon)+6px)] min-w-0 flex-wrap items-center gap-x-1.5 overflow-hidden">
        {groups.map((group, index) => (
          <Fragment key={group.action}>
            {index > 0 && <span aria-hidden className="text-fg-subtle/50">·</span>}
            <ActionItem group={group} />
          </Fragment>
        ))}
        {failed > 0 && (
          <>
            <span aria-hidden className="text-fg-subtle/50">·</span>
            <span className="flex h-full shrink-0 items-center text-status-error">{t("steps.failed", { count: failed })}</span>
          </>
        )}
      </span>
    );
  }
  return (
    <>
      <ToolIcon kind={kindOf(step ?? steps.findLast((entry) => entry.type === "tool") ?? steps[0]!)} />
      {thought && <span className="min-w-0 truncate">{thought}</span>}
      {step && (
        <span className="flex min-w-0 items-center gap-1.5">
          {files.length
            ? <span className="flex min-w-0"><span className="shrink-0 whitespace-pre">{stepVerb(step)} </span><StepPaths files={files} roots={roots} /></span>
            : <span className="truncate">{stepText(step, roots)}</span>}
          {lines.additions !== undefined && <DiffCount additions={lines.additions} deletions={lines.deletions!} />}
        </span>
      )}
      {failed > 0 && <span className="shrink-0 text-status-error">{t("steps.failed", { count: failed })}</span>}
    </>
  );
}

/** 过程行收起态触发器：克制悬停（仅柔亮文字并浮出小箭头），不画整行大灰条。 */
const stepsTriggerClass =
  "group flex min-h-row w-full min-w-0 items-center gap-2 rounded-md text-left outline-none transition-colors enabled:hover:text-fg focus-visible:ring-2 focus-visible:ring-focus";

/** 还没做完时只写正在做的一步，做完后合并成一行摘要。live 表示这一段还会继续。 */
export function StepsRow({ item: { id, steps }, live = false }: { item: StepsItem; live?: boolean | undefined }) {
  const t = useT();
  const { sessionId } = useContext(ThreadContext);
  const roots = useFileRoots(sessionId);
  const [open, setOpen] = useExpanded(id);
  const awaiting = useAwaiting(sessionId);
  const current = steps.findLast(stepRunning);
  const waiting = !!current && awaiting.includes(current.id);
  // 只有一步思考时标题已经写在这一行，点开直接是正文。
  const only = steps.length === 1 && steps[0]!.type === "reasoning" ? thoughtParts(steps[0]!.text).body : undefined;
  const canOpen = only !== "";
  return (
    <Collapsible.Root open={open && canOpen} onOpenChange={setOpen} disabled={!canOpen} className="text-steps text-fg-muted">
      <Collapsible.Trigger className={stepsTriggerClass}>
        {live || current ? <LiveStep step={current} roots={roots} waiting={waiting} /> : <DoneSteps steps={steps} roots={roots} />}
        {canOpen && <OpenCaret />}
        <RowTime steps={steps} waiting={waiting} live={live} />
      </Collapsible.Trigger>
      <Fold className={foldRowsClass}>
        {only ? <Thought id={steps[0]!.id} text={only} /> : (
          <div>
            {steps.map((entry) => <Step key={entry.id} step={entry} roots={roots} waiting={awaiting.includes(entry.id)} />)}
            <Collapsible.Trigger className="mt-1 flex h-row w-full items-center gap-2 border-t border-line-subtle text-left text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
              <CaretUpIcon className="size-icon" />{t("steps.collapse")}
            </Collapsible.Trigger>
          </div>
        )}
      </Fold>
    </Collapsible.Root>
  );
}
