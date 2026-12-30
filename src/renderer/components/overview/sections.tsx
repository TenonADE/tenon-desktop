// 任务概览的内容，由几段组成，没有内容的段不显示。卡片和弹层共用。
import { Collapsible } from "@base-ui/react/collapsible";
import type { DelegationItem, SessionItem, SubagentItem, ToolItem } from "@tenonade/protocol";
import { ArrowSquareOutIcon, CaretDownIcon, FileTextIcon, GaugeIcon, GitBranchIcon, HandshakeIcon, PaperPlaneTiltIcon, RobotIcon, TerminalWindowIcon } from "@/components/ui/icons.gen";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { HarnessMark } from "@/components/harness-mark";
import { Bar, percent, Ring, tone, useUsage } from "@/components/composer/usage";
import { NativeView } from "@/components/panels/native-view";
import { FilePath } from "@/components/thread/file-link";
import { delegationName, delegationStatus } from "@/components/thread/delegation-entries";
import { PlanSteps, usePlan } from "@/components/thread/plan-steps";
import { feed, Fold, useAwaiting, useFileRoots } from "@/components/thread/scope";
import { DiffCount } from "@/components/thread/sections";
import { HostIcon, LocalMark, ManagedProjectIcon, ProjectIcon } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { hasChanges } from "@/lib/group-timeline";
import { isCommand, isTask, keepSame, lastEdit, latestPlan, sameCommand, splitCommands, subagentSummary } from "@/lib/overview";
import { quotaLabel, quotaText } from "@/lib/runtime-status";
import { activeModel } from "@/lib/session-config";
import { fileChanges, firstLine, stepDetail, type FileChange } from "@/lib/steps";
import { openDelegation, openSession } from "@/state/actions";
import { openTarget } from "@/state/panels";
import { toggleFolded, useShell } from "@/state/shell";
import { delegationRuntimeLabel, LOCAL_HOST, peerHostId, managedEntries, managedName, sessionHost, sessionProject, isScratch, sessionRuntime, sessionRuntimeLabel, titleOf, useApp, useSlice } from "@/state/store";

const PREVIEW = 5;
const NO_ITEMS: never[] = [];

/** 只取一类条目。回复逐字增加时取到的条目不变，不会重算。 */
function useItems<T extends SessionItem>(sessionId: string, pick: (item: SessionItem) => item is T, same?: (a: T, b: T) => boolean): T[] {
  const previous = useRef<T[]>(NO_ITEMS);
  return useApp((state) => previous.current = keepSame(previous.current, state.sessions[sessionId]?.items.filter(pick) ?? NO_ITEMS, same));
}

/** 离开概览去看内容时，弹层让开。 */
const leave = () => useShell.setState({ overviewPopup: false });

function Section({ id, title, value, children }: { id: string; title: string; value?: ReactNode; children: ReactNode }) {
  const key = `overview:${id}`;
  const open = useShell((state) => !state.folded[key]);
  return (
    <Collapsible.Root
      open={open} onOpenChange={() => toggleFolded(key)} render={<section aria-label={title} />}
      className="border-line-subtle p-1.5 not-first:border-t"
    >
      <Collapsible.Trigger className="group flex h-row w-full items-center gap-1 rounded-md px-2 text-left text-meta text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
        <span className="font-medium">{title}</span>
        <CaretDownIcon className="size-icon-sm -rotate-90 transition-[transform,opacity] group-data-[panel-open]:rotate-0 group-data-[panel-open]:opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
        <span className="ml-auto tabular-nums">{value}</span>
      </Collapsible.Trigger>
      <Fold>{children}</Fold>
    </Collapsible.Root>
  );
}

/** 一行：左边图标，中间内容，右边数值。给了 onClick 才能点。 */
function Row({ icon, label, title, value, onClick, children }: {
  icon: ReactNode; label?: string; title?: string; value?: ReactNode; onClick?: (() => void) | undefined; children: ReactNode;
}) {
  const className = "group flex h-row w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-ui [&>svg]:size-icon [&>svg]:shrink-0 [&>svg]:text-fg-subtle";
  const content = (
    <>
      {icon}
      {label && <span className="sr-only">{label}</span>}
      <span className="flex min-w-0 flex-1">{typeof children === "string" ? <span className="truncate">{children}</span> : children}</span>
      {value && <span className="flex shrink-0 items-center gap-1.5 text-meta text-fg-subtle tabular-nums">{value}</span>}
    </>
  );
  return onClick
    ? <button type="button" title={title} onClick={onClick} className={cn(className, "outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus")}>{content}</button>
    : <div title={title} className={className}>{content}</div>;
}

/** 其余的内容先收成一行，点一下在原处展开。 */
function More({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <Fold>{children}</Fold>
      <Collapsible.Trigger className="flex h-row w-full items-center gap-2 rounded-md px-2 text-left text-meta text-fg-subtle outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus">
        <CaretDownIcon className={cn("size-icon transition-transform", open && "rotate-180")} />
        {open ? t("steps.collapse") : label}
      </Collapsible.Trigger>
    </Collapsible.Root>
  );
}

function Info({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useSlice(sessionId, (slice) => slice.session);
  const project = useApp((state) => sessionProject(state, sessionId));
  const hostId = useApp((state) => sessionHost(state, sessionId)?.id);
  const local = hostId === LOCAL_HOST;
  const computer = useApp((state) => sessionHost(state, sessionId)?.name);
  const runtime = useApp((state) => session && sessionRuntime(state, session));
  const assistant = useApp((state) => sessionRuntimeLabel(state, sessionId));
  const { context, full, windows } = useUsage(sessionId);
  const openFolder = async (path: string) => {
    if (!await window.tenon?.openDirectory(path)) toastError(t("overview.openFolderFailed"), path);
  };
  const workspace = session?.workspace ?? project?.repository;
  const directory = session?.workspace?.path ?? project?.path;
  const scratch = isScratch(project);
  const managed = useApp(useShallow((state) => managedEntries(state, sessionId)));
  return (
    <Section id="info" title={t("overview.info")}>
      {managed?.map((entry) => (
        <Row key={"id" in entry ? entry.id : `${entry.peerId}/${entry.projectId}`}
          icon={<ManagedProjectIcon project={entry} />} label={t("composer.managed")}
          title={"id" in entry ? entry.path : entry.computer}>
          {managedName(entry)}
        </Row>
      ))}
      {project && directory && (!managed?.length || local) && (
        <Row
          icon={<ProjectIcon project={project} className="size-icon" />}
          label={t(local ? "overview.openFolder" : "overview.project")} title={directory}
          onClick={local ? () => void openFolder(directory) : undefined}
          value={local && <ArrowSquareOutIcon aria-hidden className="size-icon-sm" />}
        >
          {managed?.length ? t("app.superAgent") : scratch ? t("sessions.noProject") : project.name}
        </Row>
      )}
      {workspace?.worktree && workspace.branch && (
        <Row icon={<GitBranchIcon />} title={workspace.branch}>{workspace.branch}</Row>
      )}
      <Row icon={<HostIcon hostId={hostId} className="size-icon" />} label={t("overview.computer")}><span className="truncate">{computer}</span><LocalMark hostId={hostId} className="ml-1.5" /></Row>
      <Row icon={<HarnessMark name={assistant} />} label={t("overview.assistant")}
        value={activeModel(runtime, session?.config ?? {})?.label ?? session?.config.modelId ?? t("assistant.defaultModel")}>
        {assistant}
      </Row>
      {session?.partner && <Row icon={<HandshakeIcon />} label={t("pages.settings.partners")} title={t("pages.settings.partners")}>{session.partner.name}</Row>}
      {context && full !== undefined && (
        <Row icon={<Ring ratio={full} />} title={`${context.used} / ${context.limit}`} value={<span className={cn(tone(full))}>{percent(full)}</span>}>
          {t("usage.context")}
        </Row>
      )}
      {windows?.map((window) => (
        <Row
          key={window.id} icon={<GaugeIcon />} title={quotaText(window)}
          value={window.usedRatio === undefined ? window.remaining !== undefined && t("quota.remaining", { amount: `${window.remaining} ${window.unit ?? ""}`.trim() })
            : <><Bar ratio={window.usedRatio} className="w-10" /><span className={cn(tone(window.usedRatio))}>{percent(window.usedRatio)}</span></>}
        >
          {`${t("usage.quota")} · ${quotaLabel(window.label)}`}
        </Row>
      ))}
    </Section>
  );
}

function Plan({ sessionId }: { sessionId: string }) {
  const t = useT();
  const plan = useSlice(sessionId, (slice) => latestPlan(slice.items));
  const { steps, done } = usePlan(sessionId, plan);
  if (!plan) return null;
  return (
    <Section id="plan" title={t("plan.title")} value={`${done}/${steps.length}`}>
      <PlanSteps sessionId={sessionId} plan={plan} />
    </Section>
  );
}

function Files({ sessionId }: { sessionId: string }) {
  const t = useT();
  const roots = useFileRoots(sessionId);
  const edits = useItems(sessionId, hasChanges);
  const files = useMemo(() => fileChanges(edits), [edits]);
  if (files.length === 0) return null;
  const count = (list: FileChange[]) => (
    <span className="font-mono">
      <DiffCount additions={list.reduce((sum, file) => sum + file.additions, 0)} deletions={list.reduce((sum, file) => sum + file.deletions, 0)} />
    </span>
  );
  const row = (file: FileChange) => (
    <Row key={file.path} icon={<FileTextIcon />} title={file.path} value={count([file])} onClick={() => {
      leave();
      if (!openTarget({ type: "diff", path: file.path })) feed.reveal?.(lastEdit(edits, file.path)!.id);
    }}>
      <FilePath path={file.path} roots={roots} className="font-mono text-code" />
    </Row>
  );
  return (
    <Section id="files" title={`${t("overview.files")} ${files.length}`} value={count(files)}>
      {files.slice(0, PREVIEW).map(row)}
      {files.length > PREVIEW && <More label={t("steps.showMoreFiles", { count: files.length - PREVIEW })}>{files.slice(PREVIEW).map(row)}</More>}
    </Section>
  );
}

function DelegationRow({ item }: { item: DelegationItem }) {
  const t = useT();
  const { delegation } = item;
  const runtime = useApp((state) => delegationRuntimeLabel(state, delegation));
  const target = useApp((state) => delegation.targetPeerId &&
    (sessionHost(state, delegation.parentSessionId)?.peers.find((peer) => peer.peerId === delegation.targetPeerId)?.name ?? delegation.deviceId));
  const targetHost = useApp((state) => delegation.targetPeerId && peerHostId(state, delegation.targetPeerId));
  const { text, tone: color } = delegationStatus(item, t);
  return (
    <Row
      icon={target ? <HostIcon hostId={targetHost} className="size-icon" /> : <PaperPlaneTiltIcon />} value={<span className={color}>{text}</span>}
      title={[delegationName(delegation, runtime, target, t), item.reason].filter(Boolean).join("\n")}
      onClick={delegation.childSessionId ? () => {
        leave();
        openDelegation(item);
      } : undefined}
    >
      {firstLine(item.task)}
    </Row>
  );
}

const SUBAGENT_TONE: Partial<Record<SubagentItem["status"], string>> = {
  completed: "text-status-success", failed: "text-status-error",
};

/** 一个话题派出的任务，标题写明是哪个话题，点击打开它。 */
function TopicTasks({ topicId, items }: { topicId: string; items: DelegationItem[] }) {
  const t = useT();
  const label = t("topic.from", { title: useApp((state) => titleOf(state.sessions[topicId]?.session)) });
  return (
    <div role="group" aria-label={label}>
      <button type="button" title={label} onClick={() => { leave(); openSession(topicId); }}
        className="block w-full truncate rounded-md px-2 pt-2 pb-1 text-left text-meta text-fg-subtle outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-focus">
        {label}
      </button>
      {items.map((item) => <DelegationRow key={item.id} item={item} />)}
    </div>
  );
}

function Tasks({ sessionId }: { sessionId: string }) {
  const t = useT();
  const tasks = useItems(sessionId, isTask);
  // 话题派出的任务只记在话题里，Domo 的概览也要列出。
  const fromTopics = useApp(useShallow((state) => state.sessionOrder.flatMap((id) => {
    const { session, items } = state.sessions[id]!;
    return session?.topicOf === sessionId ? items.filter((item) => item.type === "delegation") : [];
  })));
  const count = tasks.length + fromTopics.length;
  if (count === 0) return null;
  return (
    <Section id="tasks" title={t("overview.tasks")} value={count}>
      {tasks.map((item) => item.type === "delegation" ? <DelegationRow key={item.id} item={item} /> : (
        <Row key={item.id} icon={<RobotIcon />} value={<span className={SUBAGENT_TONE[item.status]}>{t(`item.${item.status}`)}</span>} onClick={() => {
          leave();
          openSession(item.childSessionId);
        }}>
          {item.agentName || subagentSummary(item) || t("usage.subagent")}
        </Row>
      ))}
      {[...Map.groupBy(fromTopics, (item) => item.delegation.parentSessionId)].map(([id, items]) => <TopicTasks key={id} topicId={id} items={items} />)}
    </Section>
  );
}

const COMMAND_TONE: Partial<Record<ToolItem["status"], string>> = { failed: "text-status-error" };

function Commands({ sessionId }: { sessionId: string }) {
  const t = useT();
  const commands = useItems(sessionId, isCommand, sameCommand);
  const { shown, rest } = useMemo(() => splitCommands(commands), [commands]);
  const awaiting = useAwaiting(sessionId);
  if (commands.length === 0) return null;
  const row = (item: ToolItem) => (
    <Row
      key={item.id} icon={<TerminalWindowIcon />} title={item.command ?? item.title}
      value={awaiting.includes(item.id) ? <span className="text-status-waiting">{t("item.awaiting")}</span>
        : item.status !== "completed" && <span className={COMMAND_TONE[item.status]}>{t(`item.${item.status}`)}</span>}
      onClick={() => {
        leave();
        feed.reveal?.(item.id);
      }}
    >
      <span className="truncate font-mono text-code">{stepDetail(item)}</span>
    </Row>
  );
  return (
    <Section id="commands" title={t("overview.commands")} value={commands.length}>
      {shown.map(row)}
      {rest.length > 0 && <More label={t(shown.length > 0 ? "overview.moreCommands" : "overview.allCommands", { count: rest.length })}>{rest.map(row)}</More>}
    </Section>
  );
}

/** 插件在概览里加的卡片。 */
function Cards({ sessionId }: { sessionId: string }) {
  const host = useApp((state) => sessionHost(state, sessionId));
  if (!host?.features.pluginPanels) return null;
  return host.plugins.filter((plugin) => plugin.enabled).flatMap((plugin) => (plugin.manifest.contributes.cards ?? []).map((card) => {
    const pluginId = plugin.manifest.id;
    const title = localized(card.title);
    return (
      <Section key={`${pluginId}/${card.id}`} id={`${pluginId}/${card.id}`} title={title}>
        <NativeView compact hostId={host.id} plugin={plugin} view={{ pluginId, viewId: card.id, sessionId }} title={title} />
      </Section>
    );
  }));
}

export function OverviewSections({ sessionId }: { sessionId: string }) {
  return (
    <>
      <Info sessionId={sessionId} />
      <Plan sessionId={sessionId} />
      <Files sessionId={sessionId} />
      <Tasks sessionId={sessionId} />
      <Commands sessionId={sessionId} />
      <Cards sessionId={sessionId} />
    </>
  );
}
