// 固定在输入框上方的确认区：审批、委派授权、提问、MCP 表单和网址。多件待处理时一次显示一件，可以前后切换。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ApprovalGrant, ApprovalItem, DelegationItem, QuestionItem, ToolItem } from "@tenonade/protocol";
import { CaretDownIcon, CaretLeftIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button, buttonVariants } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { displayPath } from "@/lib/file-refs";
import { FilePath } from "./file-link";
import { tenonTool } from "@/lib/tenon-tools";
import type { SessionSlice } from "@/state/session-reducer";
import { subagentsOf, subagentName } from "@/state/subagents";
import { decideApproval, decideDelegation, openSession } from "@/state/actions";
import { grantText, requestKey, sessionHost, sessionOnline, sessionProject, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { ElicitationForm } from "./elicitation-card";
import { Markdown } from "./markdown";
import { PlainQuestion, SkipQuestionButton } from "./question-card";
import { WaitDot } from "./row";
import { Fold, useParentTool, useFileRoots } from "./scope";
import { ScrollBox } from "./scroll-box";
import { DiffCount, DiffView, preClass, Section } from "./sections";

type Request = ApprovalItem | DelegationItem | QuestionItem;

/** 面板给的可以是条目 ID，也可以是委派 ID。 */
const matches = (request: Request, id: string) => request.id === id || (request.type === "delegation" && request.delegation.id === id);
const isQuestion = (request: Request) => request.type === "question";
const pendingOf = (slice: SessionSlice) => slice.pendingRequests.map((id) => slice.items[slice.index[id]!] as Request);

/** 新出现的一件在这段时间内不接受按键，避免处理上一件或发送消息时的连按落到它上面。 */
const KEY_DELAY_MS = 300;

interface KeyScope {
  frame: RefObject<HTMLDivElement | null>;
  /** 输入框所在的容器，用来判断用户是不是正在打字。 */
  composer: RefObject<HTMLElement | null>;
  /** 上次在有字的输入框里按回车的时间。 */
  sentAt: RefObject<number>;
}

/** 这次按键能不能用来处理确认：焦点在卡片上，或输入框为空且没有打开的弹层。 */
function acceptsKey(event: KeyboardEvent, { frame, composer, sentAt }: KeyScope): boolean {
  // 总管设置页盖在对话上面时，看不见的卡片不接按键。
  if (frame.current?.closest("[inert]")) return false;
  if (event.isComposing || event.keyCode === 229 || event.repeat) return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if ([...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')].some((node) => !node.closest("[hidden], [inert], [data-closed], [data-ending-style]"))) return false;
  const target = event.target as HTMLElement;
  // 焦点在按钮上时回车交给按钮自己处理。
  if (frame.current?.contains(target)) return event.key !== "Enter" || !target.closest("button");
  const field = composer.current?.querySelector("textarea");
  if (field?.value) {
    if (event.key === "Enter") sentAt.current = performance.now();
    return false;
  }
  // 刚按回车发出一句话，输入框已经空了，紧接着的回车多半是连按。
  if (performance.now() - sentAt.current < KEY_DELAY_MS) return false;
  return target === document.body || target === field;
}

interface Decision {
  id: string;
  label: string;
  title?: string;
  run(): Promise<void>;
}

/** 选项按钮和快捷键：回车是“本次允许”，Esc 是“拒绝”。 */
const KEYS: Record<string, string> = { allowOnce: "↵", deny: "Esc" };

function Decisions({ options, active, keys, disabled }: { options: Decision[]; active: boolean; keys?: KeyScope; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const run = async (option: Decision) => {
    setBusy(true);
    try {
      await option.run();
    } finally {
      setBusy(false);
    }
  };
  const latest = useRef<(event: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    latest.current = (event) => {
      if (disabled || busy || !keys || !acceptsKey(event, keys)) return;
      const option = event.key === "Enter" ? options.find(({ id }) => id === "allowOnce")
        : event.key === "Escape" ? options.find(({ id }) => id === "deny") : undefined;
      if (!option) return;
      event.preventDefault();
      event.stopPropagation();
      void run(option);
    };
  });
  useEffect(() => {
    if (!active) return;
    const from = performance.now() + KEY_DELAY_MS;
    const onKeyDown = (event: KeyboardEvent) => {
      if (performance.now() >= from) latest.current?.(event);
    };
    // 捕获阶段先看输入框里有没有字，输入框自己处理完回车后内容可能已经清空。
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active]);

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {options.map((option) => (
        <Button
          key={option.id} title={option.title} disabled={disabled || busy} onClick={() => void run(option)}
          variant={option.id === "allowOnce" ? "primary" : "secondary"}
        >
          {option.label}
          {keys && KEYS[option.id] && <Kbd aria-hidden>{KEYS[option.id]}</Kbd>}
        </Button>
      ))}
    </div>
  );
}

/** 工具的原始名称和参数，首屏不显示。 */
function ToolDetails({ tool, roots }: { tool: ToolItem; roots: string[] }) {
  const t = useT();
  return (
    <Fold className="shrink-0">
      <div className="mb-3 rounded-md bg-code-surface px-3 py-2">
        <Section label={<span title={tool.cwd}>{[t("approval.tool"), tool.title, tool.cwd && displayPath(tool.cwd, roots)].filter(Boolean).join(" · ")}</span>} copy={JSON.stringify(tool.rawInput, null, 2)}>
          <ScrollBox as="pre" className={cn(preClass, "max-h-[18vh]")}>{JSON.stringify(tool.rawInput, null, 2)}</ScrollBox>
        </Section>
      </div>
    </Fold>
  );
}

/** 在哪台电脑的哪个项目里执行。 */
export function Where({ sessionId }: { sessionId: string }) {
  const t = useT();
  const computer = useApp((state) => sessionHost(state, sessionId)?.name) ?? "";
  const hostId = useApp((state) => sessionHost(state, sessionId)?.id);
  const project = useApp((state) => sessionProject(state, sessionId)?.name);
  return (
    <p className="flex min-w-0 items-center gap-1 text-meta text-fg-subtle">
      <HostIcon hostId={hostId} className="shrink-0" /><LocalMark hostId={hostId} />
      <span className="min-w-0 wrap-break-word">{project ? t("steps.where", { computer, project }) : t("steps.whereComputer", { computer })}</span>
    </p>
  );
}

const RULE_LABEL = {
  command: "approval.grantCommand",
  commandPrefix: "approval.grantCommandPrefix",
  host: "approval.grantHost",
  tool: "approval.grantTool",
} as const;
const SCOPE_LABEL = { session: "approval.scopeSession", project: "approval.scopeProject", user: "approval.scopeUser" } as const;

/** 选了不只允许一次的选项后，Agent 会记住什么、对哪个范围生效。 */
function GrantNote({ grant }: { grant: ApprovalGrant }) {
  const t = useT();
  const what = [
    ...grant.rules.map(({ type, value }) => t(RULE_LABEL[type], { value: (type === "tool" && tenonTool({ title: value, rawInput: null })) || value })),
    ...(grant.acceptEdits ? [t("approval.grantEdits")] : []),
    ...(grant.directories ?? []).map((value) => t("approval.grantDirectory", { value })),
  ].join(t("common.listSep"));
  return (
    <div className="selectable mb-3 shrink-0 text-meta break-words text-fg-muted">
      <p className="max-h-[12vh] overflow-y-auto">{t("approval.grant", { label: t(`approval.${grant.decision}`), what })}</p>
      {/* 规则再长，范围也一直看得到。 */}
      {grant.scope && <p>{t(SCOPE_LABEL[grant.scope])}</p>}
    </div>
  );
}

const APPROVAL_ORDER = ["allowOnce", "allowSession", "allowAlways", "deny", "cancel"] as const;

interface RequestProps {
  sessionId: string;
  active: boolean;
  /** 不给时没有快捷键，只能点按钮。 */
  keys?: KeyScope;
  disabled: boolean;
}

export function ApprovalRequest({ item, ...rest }: RequestProps & { item: ApprovalItem }) {
  const t = useT();
  const tool = useParentTool(rest.sessionId, item.parentItemId);
  const cut = useSlice(rest.sessionId, slice => slice.truncatedItems);
  const incomplete = item.detailsOmitted || cut?.includes(item.id) || cut?.includes(item.parentItemId);
  const roots = useFileRoots(rest.sessionId);
  const diffs = item.diffs ?? tool?.content.filter((content) => content.type === "diff") ?? [];
  return (
    <Collapsible.Root className="flex min-h-0 flex-col">
      <div className="mt-2 mb-2 min-h-0 space-y-2 overflow-y-auto">
        <Markdown id={item.id} text={item.prompt} className="max-w-full text-body whitespace-pre-line" />
        {tool?.command && (
          <div className="overflow-hidden rounded-md bg-code-surface">
            <ScrollBox as="pre" className={cn(preClass, "px-3 py-2 text-fg")}>{tool.command}</ScrollBox>
          </div>
        )}
        {diffs.map((diff, at) => (
          <div key={at} className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-code">
              <FilePath path={diff.path} roots={roots} /> <DiffCount additions={diff.additions} deletions={diff.deletions} />
              {diff.oldText === "" && <span className="ml-2 font-sans text-fg-muted">{t("approval.newFile")}</span>}
            </div>
            <DiffView diff={diff} />
          </div>
        ))}
      </div>
      <div className="mb-2 flex shrink-0 items-center gap-2">
        <Where sessionId={rest.sessionId} />
        {tool && (
          <Collapsible.Trigger className={cn(buttonVariants({ size: "sm", variant: "ghost" }), "group ml-auto -mr-1 px-2")}>
            {t("approval.details")}<CaretDownIcon className="transition-transform group-data-[panel-open]:rotate-180" />
          </Collapsible.Trigger>
        )}
      </div>
      {tool && <ToolDetails tool={tool} roots={roots} />}
      {item.grant && <GrantNote grant={item.grant} />}
      {incomplete && <p className="text-meta text-fg-muted">{t("relay.incomplete")}</p>}
      <Decisions {...rest} options={APPROVAL_ORDER.filter((id) => item.options.includes(id)).map((id) => ({
        id, label: t(`approval.${id}`), run: () => decideApproval(rest.sessionId, item.id, id),
      }))} />
    </Collapsible.Root>
  );
}

export function DelegationRequest({ item, ...rest }: RequestProps & { item: DelegationItem }) {
  const t = useT();
  const { delegation } = item;
  const ask = useApp((state) => grantText(state, delegation));
  const supported = useApp((state) => sessionHost(state, rest.sessionId)?.features.sessionCollaboration);
  const incomplete = useSlice(rest.sessionId, slice => slice.truncatedItems?.includes(item.id));
  return (
    <>
      <div className="mt-2 mb-3 min-h-0 space-y-1 overflow-y-auto">
        <p className="text-fg">{ask}</p>
        <p className="selectable text-ui whitespace-pre-wrap text-fg-muted">{item.task}</p>
      </div>
      {incomplete && <p className="text-meta text-fg-muted">{t("relay.incomplete")}</p>}
      <Decisions {...rest} disabled={rest.disabled || !supported} options={(["allowOnce", "allowSession", "deny"] as const).map((id) => ({
        id, label: t(`approval.${id}`), run: () => decideDelegation(rest.sessionId, delegation.id, id),
        ...(id === "allowSession" ? { title: t("delegation.sessionHint") } : {}),
      }))} />
    </>
  );
}

function RequestBody({ item, ...rest }: RequestProps & { item: Request }): ReactNode {
  if (item.type === "approval") return <ApprovalRequest item={item} {...rest} />;
  if (item.type === "delegation") return <DelegationRequest item={item} {...rest} />;
  return item.elicitation
    ? <ElicitationForm item={item} sessionId={rest.sessionId} />
    : <PlainQuestion item={item} sessionId={rest.sessionId} />;
}

function RequestTitle({ item }: { item: Request }) {
  const t = useT();
  const server = item.type === "approval" ? item.mcpServerName : item.type === "question" ? item.elicitation?.serverName : undefined;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 text-ui font-semibold text-status-waiting">
      {t(item.type === "approval" ? "approval.waiting" : item.type === "delegation" ? "delegation.authorize" : "steps.waitingAnswer")}
      {server && server !== "tenon" && <span className="font-normal text-fg-muted">· {t("mcp.from", { name: server })}</span>}
      {item.type === "approval" && item.reviewingSession && (
        <span className="flex items-center gap-1 font-normal text-fg-muted">
          · <Spinner className="size-2.5" />{t("approval.reviewing")}
        </span>
      )}
    </div>
  );
}

export function RequestDock({ sessionId, composer }: { sessionId: string; composer: RefObject<HTMLElement | null> }) {
  const t = useT();
  // 原生子 Agent 可能还没有父卡片，直接用会话归属找到它发出的审批和提问。
  const sources = useApp(useShallow((state) => [sessionId, ...subagentsOf(state, sessionId)].flatMap(id => {
    const slice = state.sessions[id];
    return slice?.pendingRequests.length ? [slice] : [];
  })));
  const pending = useMemo(() => sources.flatMap(slice => pendingOf(slice).map(item => ({
    item, source: slice.id, key: requestKey(slice.id, item.id),
  }))), [sources]);
  // 全部处理完后，收起动画期间仍显示最后的内容。
  const [shown, setShown] = useState(pending);
  if (pending.length > 0 && pending !== shown) setShown(pending);
  const open = pending.length > 0;

  const selected = useApp((state) => state.requestId);
  const found = selected ? shown.findIndex(({ item, key }) => key === selected || matches(item, selected)) : -1;
  const located = found >= 0;
  const at = Math.max(0, found);
  const entry = shown[at];
  const current = entry?.item;
  const source = entry?.source ?? sessionId;
  const online = useApp((state) => sessionOnline(state, source));
  const name = useApp((state) => source !== sessionId && subagentName(state, source));
  const frame = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const paging = useRef(false);
  const sentAt = useRef(-Infinity);

  // 打开任务时聚焦待确认的卡片，按键即可处理。之后新出现的只在没有其他焦点时聚焦，不抢正在用的控件。
  const focusId = open && current && !isQuestion(current) ? entry.key : undefined;
  useEffect(() => {
    const active = document.activeElement;
    const idle = active === document.body || (!opened.current && !active?.matches("input, textarea"));
    // 翻页时焦点留在翻页按钮上，接着按回车还是翻页，不会批准刚翻到的这件。
    if (!paging.current && ((open && located) || (focusId && idle))) frame.current?.focus({ preventScroll: true });
    paging.current = false;
    if (!open && current?.id && selected !== undefined) useApp.setState({ requestId: undefined });
    opened.current = true;
  }, [focusId, open, selected, located, current?.id]);

  if (!current) return null;
  const step = (by: number) => {
    paging.current = true;
    useApp.setState({ requestId: shown[(at + by + shown.length) % shown.length]!.key });
  };
  return (
    <Collapsible.Root open={open} className="tn-col shrink-0">
      <Fold className="duration-slow">
        <fieldset disabled={!online || !open} className="tn-lane pt-1 pb-2">
          <div
            ref={frame} role="group" aria-label={t("steps.waiting")} tabIndex={-1}
            className="flex max-h-[56vh] flex-col overflow-hidden rounded-lg bg-card p-4 pt-3 text-ui text-fg-body shadow-card outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <div className="flex shrink-0 items-start gap-2">
              <WaitDot className="mt-[calc((1lh-8px)/2)]" />
              <RequestTitle item={current} />
              {current.type === "question" && current.canSkip && !current.secret && !current.elicitation &&
                <SkipQuestionButton key={entry.key} sessionId={source} id={current.id} />}
              {name && <button type="button" className="max-w-2/5 truncate text-meta text-link hover:underline"
                title={name} onClick={() => openSession(source, undefined, current.id)}>{name}</button>}
              {shown.length > 1 && (
                <div className="-my-1 flex shrink-0 items-center gap-0.5 text-meta text-fg-muted">
                  <span className="mr-1 tabular-nums">{t("steps.requestPosition", { index: at + 1, count: shown.length })}</span>
                  <Button size="icon-sm" variant="ghost" aria-label={t("steps.previousRequest")} onClick={() => step(-1)}><CaretLeftIcon /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t("steps.nextRequest")} onClick={() => step(1)}><CaretRightIcon /></Button>
                </div>
              )}
            </div>
            {/* 切换时不卸载，填了一半的表单还在。 */}
            {shown.map(({ item, source: owner, key }) => (
              <div key={key} hidden={item !== current} className={isQuestion(item) ? "overflow-y-auto" : "flex min-h-0 flex-col"}>
                <RequestBody item={item} sessionId={owner} active={open && item === current && (selected === undefined || located)} keys={{ frame, composer, sentAt }} disabled={!online} />
              </div>
            ))}
          </div>
        </fieldset>
      </Fold>
    </Collapsible.Root>
  );
}
