import type { Partner, RemoteComputer, Session } from "@tenonade/protocol";
import { AtIcon, XIcon } from "@/components/ui/icons.gen";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAssistantSummary } from "@/components/composer/assistant-picker";
import { Popover, PopoverPopup } from "@/components/composer/popover";
import { useComputers } from "@/components/computers/use-computers";
import { commandAt, rankCommand, useCommands, useFiles, type TenonCommand } from "@/components/composer/lookup";
import { useTarget } from "@/components/composer/target";
import { ToolButton } from "@/components/composer/tool-button";
import { HarnessMark } from "@/components/harness-mark";
import { TaskMark } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { LocalMark } from "@/components/ui/place-icons";
import { ago, dayText, hourMinute } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { mentionRanges } from "@/lib/text";
import { refreshReferences } from "@/state/actions";
import { artifactsEnabled, loadArtifacts } from "@/state/artifacts";
import { WorkbenchLink, resourceIcons } from "./workbench-link";
import { todosOnline } from "@/state/workbench";
import { inputHost, setInput, type Input, type Mention } from "@/state/outbox";
import { useShownHosts } from "@/state/shell";
import { agentBehind, belongsTo, capitalize, composerHost, dispatchedBy, dispatcherOf, hostPeerId, managedEntries, managedName, peerHostId, titleOf, useApp, type AppState, type HostState } from "@/state/store";
import { joinList, useT } from "@/i18n";

export function mentionHosts(state: AppState, hostId: string, shown: string[]) {
  return shown.flatMap(id => {
    const h = state.hosts[id];
    return h?.deviceId && (todosOnline(h) || artifactsEnabled(h)) ? [h] : [];
  }).sort((a, b) => Number(b.id === hostId) - Number(a.id === hostId));
}

const empty: Input = { text: "", mentions: [] };
/** 候选列表不盖住顶栏，顶栏高 64 px。 */
const belowTopBar = { top: 64, right: 8, bottom: 8, left: 8 };

export function mentionAt(text: string, caret: number) {
  const prefix = text.slice(0, caret);
  const start = prefix.lastIndexOf("@");
  if (start < 0 || (start && /[a-zA-Z0-9_.+-]/.test(prefix[start - 1]!))) return;
  const query = prefix.slice(start + 1);
  // 紧跟空格或写完一句就是正文。标题里可以有空格，点后面接着写的是文件名。
  if (!/^\s|[\r\n。！？!?]|\.(\s|$)/.test(query) && query.length <= 120) return { start, caret, query };
}

/** 只标出从候选里选中的那一处。旧草稿才需要按标题定位。卡片不在正文里。 */
export function inputMarks(text: string, selected: Mention[]) {
  const mentions = selected.filter(m => !m.card);
  const marks = mentions.flatMap(({ title, start }) =>
    start !== undefined && text.startsWith("@" + title, start) ? [{ title, start, end: start + title.length + 1 }] : []);
  const legacy = mentions.filter(m => m.start === undefined);
  if (legacy.length) {
    const hits = mentionRanges(text, mentions.map(m => m.title));
    marks.push(...hits.filter(hit => legacy.some(m => m.title === hit.title) && !marks.some(m => m.start === hit.start)));
  }
  return marks;
}

/** 编辑后，光标后方的原文随长度差移动。被改掉的引用不能转给别处手打的同名文字。 */
export function editMentions(before: string, selected: Mention[], text: string, caret: number) {
  const delta = text.length - before.length;
  const moved = (start: number, title: string) => {
    if (start >= caret - delta) start += delta;
    else if (start + title.length + 1 > caret) return;
    return text.startsWith("@" + title, start) ? start : undefined;
  };
  const marks = selected.some(m => m.start === undefined) ? inputMarks(before, selected) : [];
  return selected.flatMap(ref => {
    if (ref.card) return [ref];
    let start = ref.start;
    if (start === undefined) {
      const hits = marks.filter(m => m.title === ref.title);
      // 旧版只记选择顺序。同名引用被删时无法确定留下的是哪个，保留文字供重新选择。
      if (hits.length !== 1 || selected.some(m => m !== ref && m.title === ref.title)) {
        return hits.length && hits.every(m => moved(m.start, m.title) !== undefined) ? [ref] : [];
      }
      start = hits[0]!.start;
    }
    const at = moved(start, ref.title);
    return at === undefined ? [] : [{ ...ref, start: at }];
  });
}

/** 能引用的对话：不含 Agent 自己的子代理和还没说过话的（开口后才有标题），当前项目的在前，再按最近活动排。 */
export function mentionable(sessions: Session[], projectId?: string | null): Session[] {
  const active = (session: Session) => session.updatedAt ?? session.createdAt ?? 0;
  const here = (session: Session) => Number(!!projectId && session.projectId === projectId);
  return sessions.filter((session) => session.kind !== "subagent" && session.title)
    .sort((a, b) => here(b) - here(a) || active(b) - active(a));
}

export function remoteMentions(state: AppState, computers: RemoteComputer[] | undefined, shown: string[], mentions: Mention[]) {
  if (!computers?.length) return [];
  const online = new Set(computers.filter(c => c.state === "online" && !c.error).map(c => peerHostId(state, c.peerId)));
  return mentionable(state.sessionOrder.flatMap(id => {
    const { session, hostId = "" } = state.sessions[id] ?? {};
    const host = state.hosts[hostId];
    if (!session || host?.connection.status !== "open" || host === composerHost(state) || !shown.includes(hostId) ||
        !online.has(hostId) || mentions.some(m => !m.resource && m.id === id)) return [];
    // 旧版只能回看已登记项目里的会话。
    return host.features.resourceAccess || host.projects.some(p => p.id === session.projectId && p.kind !== "scratch") ? [session] : [];
  }));
}

/** 对话在哪个项目，和谁有关：Domo 写它负责的项目，派出的写是哪个 Domo 或对话派的。 */
function whereIs(state: AppState, id: string): string {
  const from = agentBehind(state, id) ?? dispatcherOf(state, id)?.id;
  const more = from ? dispatchedBy(state, id, from)
    : !state.sessions[id]?.session?.topicOf && joinList(managedEntries(state, id)?.map(managedName) ?? []);
  return [belongsTo(state, id), more].filter(Boolean).join(" · ");
}

/** 搭档的一行，模型的写法和设置页相同。 */
function PartnerLine({ partner: { runtimeId, config, name, description } }: { partner: Partner }) {
  const host = useApp(composerHost);
  const runtime = host.runtimes.find(({ id }) => id === runtimeId);
  const model = useAssistantSummary({ hostId: host.id, picked: { runtimeId }, runtime, config }).name;
  return (
    <>
      <HarnessMark name={runtime?.harness ?? ""} className="shrink-0" />
      <span className="max-w-1/2 shrink-0 truncate">{name}</span>
      <span className="min-w-0 flex-1 truncate text-meta text-fg-muted">{description}</span>
      <span className="max-w-1/3 shrink-0 truncate text-meta text-fg-subtle">{model}</span>
    </>
  );
}

const sourceOrder = ["tenon", "plugin", "runtime", "skill"] as const;

interface Option {
  key: string;
  group: string;
  /** 这一组任务所在的其他电脑。 */
  peerId?: string | undefined;
  title?: string;
  /** current 是正选中的一项，放不下的文字在这时展开。 */
  content(current: boolean): ReactNode;
  pick(): void;
}

/** 一段草稿的编辑：文字、开头的 / 命令、@ 查找和按键。文本里的 @ 只负责查找，选中任务或搭档后附上 ID，选中文件后换成相对路径。
 *  onEnter 收到是否按着 ⌘，onTab 只在有建议时传入，onCommand 执行 Tenon 自己的命令。 */
export function useMessageInput(key: string, { onEnter, onCycle, onTab, onCommand }: {
  onEnter(meta: boolean): void; onCycle: (() => void) | undefined; onTab: (() => void) | undefined;
  onCommand(name: TenonCommand): void;
}) {
  const t = useT();
  const { sessionCollaboration, fileSearch, inputCommands, remoteProjects } = useApp((state) => composerHost(state).features);
  const partners = useApp((state) => composerHost(state).features.partners ? composerHost(state).partners : undefined);
  const hostId = useApp(state => inputHost(state, key)?.id ?? composerHost(state).id);
  const shown = useShownHosts();
  const sources = useApp(useShallow(state => mentionHosts(state, hostId, shown)));
  const enabled = !!sources.length || sessionCollaboration || fileSearch || !!partners?.length;
  const { text, mentions, attachments } = useApp(state => state.hosts[hostId]?.inputs[key]) ?? empty;
  const card = mentions.find(m => m.card);
  const [lookup, setLookup] = useState<{ kind: "command" | "mention"; key: string; start: number; caret: number; query: string }>();
  const [chosen, setChosen] = useState<string>();
  // Electron 的 Chromium 已支持文本控件范围，TypeScript 的 DOM 类型还未收录。
  const ref = useRef<HTMLTextAreaElement & {
    createValueRange(start: number, end: number): AbstractRange & { disconnect(): void };
  }>(null);
  const box = useRef<HTMLDivElement>(null);
  // 上次判断查找范围时的光标位置。
  const checked = useRef<number>(undefined);
  // 按 Esc 关掉的那个 @ 的位置，继续写它后面的内容时不再弹出。
  const dismissed = useRef<{ key: string; start: number }>(undefined);
  // 已确认没有相符内容的查找词，接着往下写时不再闪出“查找中”。
  const [missed, setMissed] = useState<string>();
  const kind = lookup?.key === key ? lookup.kind : undefined;
  const query = lookup?.query.trim() ?? "";
  useEffect(() => {
    if (kind !== "mention") return;
    for (const host of sources) if (artifactsEnabled(host) && !host.artifactStatus) void loadArtifacts(host.id);
  }, [kind, sources]);
  const sessions = useApp(useShallow((state) => kind === "mention" && sessionCollaboration ? mentionable(state.sessionOrder.flatMap((id) => {
    const session = state.sessions[id]?.session;
    return session && state.sessions[id]?.hostId === composerHost(state).id && id !== state.selectedId && !mentions.some((m) => !m.resource && m.id === id) ? [session] : [];
  }), state.selectedId ? state.sessions[state.selectedId]?.session?.projectId : state.draft.projectId) : []));
  const computers = useComputers(useApp(state => composerHost(state).id), kind === "mention", { mentions: true });
  const elsewhere = useApp(useShallow(state => remoteMentions(state, computers, shown, mentions)));
  const harness = useTarget().runtime?.harness;
  const { commands, loading, incomplete } = useCommands(kind === "command");
  // 带空格的多半已经在写正文，不再当文件名找。
  const { files, loading: searching } = useFiles(kind === "mention" && fileSearch && !/\s/.test(query) ? query : undefined);

  // 打开页面就能写，有事等确认时焦点留给确认区；已在首页时再点“新任务”也回到输入框。
  useEffect(() => {
    const now = useApp.getState();
    if (!now.selectedId || !now.sessions[now.selectedId]?.pendingRequests.length) ref.current?.focus();
    return useApp.subscribe((state, before) => {
      if (state.focusInput !== before.focusInput) ref.current?.focus();
    });
  }, []);
  useEffect(() => { if (kind === "mention") void refreshReferences(); }, [kind]);

  // 在原生文本上着色，换行、滚动、选区和输入法都交给输入框。
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || !text || !mentions.length) return;
    const ranges = inputMarks(field.value, mentions)
      .map(({ start, end }) => field.createValueRange(start, end));
    const highlight = new Highlight(...ranges);
    CSS.highlights.set("mention", highlight);
    return () => {
      if (CSS.highlights.get("mention") === highlight) CSS.highlights.delete("mention");
      for (const range of ranges) range.disconnect();
    };
  }, [text, mentions]);

  const change = (value: string, caret: number, picked?: Mention) => {
    const next = editMentions(text, mentions, value, caret);
    if (picked) next.push({ ...picked, start: lookup!.start });
    setInput(key, { text: value, mentions: next, ...(attachments && { attachments }) });
    return next;
  };
  function search(value: string, caret: number, refs = mentions) {
    checked.current = caret;
    const command = inputCommands ? commandAt(value, caret) : undefined;
    const mention = enabled && !command ? mentionAt(value, caret) : undefined;
    // 刚打出 @ 是新的一次查找。
    if (!mention?.query || dismissed.current?.key !== key || dismissed.current.start !== mention.start) dismissed.current = undefined;
    const selected = mention && inputMarks(value, refs).some(m => m.start === mention.start);
    setLookup(command ? { ...command, kind: "command", key } : mention && !selected && !dismissed.current ? { ...mention, kind: "mention", key } : undefined);
    setChosen(undefined);
  }
  /** 不给位置时光标放到末尾。 */
  function focus(position?: number) {
    requestAnimationFrame(() => {
      if (!ref.current) return;
      const at = position ?? ref.current.value.length;
      ref.current.focus();
      ref.current.setSelectionRange(at, at);
    });
  }
  /** 把正在查找的那一段换成选中的内容。 */
  function fill(value: string, picked?: Mention) {
    const before = text.slice(0, lookup!.start) + value + " ";
    change(before + text.slice(lookup!.caret).replace(/^ /, ""), before.length, picked);
    setLookup(undefined);
    focus(before.length);
  }

  function commandOptions(): { options: Option[]; best: number } {
    const matched = commands.flatMap((command) => {
      const rank = rankCommand(command, query);
      // 没读完时不按说明找，免得名字相符的还没到就选中别的。
      return rank === undefined || (loading && rank === 2) ? [] : [{ command, rank }];
    });
    const top = Math.min(...matched.map(({ rank }) => rank));
    // 说明里常碰巧含有短词，名字都不符时才按说明找。
    const ranked = matched.filter(({ rank }) => rank < 2 || top === 2).toSorted((a, b) => sourceOrder.indexOf(a.command.source) - sourceOrder.indexOf(b.command.source) || a.rank - b.rank);
    return {
      // 分组顺序固定，最相关的不一定在第一个。
      best: Math.max(0, ranked.findIndex(({ rank }) => rank === top)),
      options: ranked.map(({ command }) => ({
        key: command.source + "/" + (command.text ?? command.name),
        group: t(`command.${command.source}`, { name: harness ? capitalize(harness) : t("command.assistant") }),
        title: command.description,
        content: (current) => <>
          <span className="max-w-1/2 shrink-0 truncate font-medium text-fg">/{command.name}</span>
          {!current && command.argumentHint && <span className="max-w-1/4 shrink-0 truncate text-meta text-fg-subtle">{command.argumentHint}</span>}
          <span className={cn("min-w-0 flex-1 text-meta text-fg-muted", current ? "break-words" : "truncate")}>
            {command.description}
            {current && command.argumentHint && <span className="block text-fg-subtle">{command.argumentHint}</span>}
          </span>
        </>,
        pick() {
          if (!command.run) return fill(command.text!);
          change(text.slice(lookup!.caret).trimStart(), 0);
          setLookup(undefined);
          onCommand(command.run);
        },
      })),
    };
  }
  function mentionOptions(): Option[] {
    const needle = query.toLowerCase();
    // 任务多时也要看得到下面的文件，想找更早的任务可以继续输入。
    const matched = (list: Session[]) => {
      const found = list.filter((s) => s.id.toLowerCase().includes(needle) || s.title?.toLowerCase().includes(needle));
      return fileSearch ? found.slice(0, 5) : found;
    };
    const state = useApp.getState();
    const resources = (host: HostState, resource: keyof typeof resourceIcons, items: { id: string; title: string; updatedAt: number; latestVersion?: number }[] = []): Option[] => {
      if (mentions.filter(m => m.resource).length >= 20) return [];
      const label = t(resource === "artifact" ? "artifacts.title" : resource === "note" ? "notes.title" : "workbench.todos");
      const group = host.id === hostId ? label : label + " · " + host.name;
      const Icon = resourceIcons[resource];
      return items.filter(a => (a.title.toLowerCase().includes(needle) || group.toLowerCase().includes(needle)) &&
        !mentions.some(m => m.resource === resource && m.id === a.id && (m.deviceId ?? state.hosts[hostId]?.deviceId) === host.deviceId))
        .map(({ id, title, latestVersion, updatedAt }) => ({
          key: JSON.stringify([host.id, resource, id]), group, title, peerId: host.id === hostId ? undefined : hostPeerId(state, host.id),
          content: () => <>
            <Icon className="size-icon shrink-0" />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className="text-meta text-fg-muted">{latestVersion && "v" + latestVersion + " · "}{ago(updatedAt)}</span>
          </>,
          pick: () => fill("@" + title, { id, title, resource, deviceId: host.deviceId }),
        }));
    };
    const local = matched(sessions);
    const remote = Object.values(state.hosts).map((host) => ({ host, list: matched(elsewhere.filter((s) => state.sessions[s.id]?.hostId === host.id)) }));
    const label = (s: Session) => `${titleOf(s)}\n${whereIs(state, s.id)}`;
    const labels = [local, ...remote.map(({ list }) => list)].flatMap((list) => list.map(label));
    const task = (s: Session, group: string, peerId?: string): Option => ({
      key: s.id, group, peerId, title: label(s),
      content: () => <>
        <TaskMark id={s.id} />
        <span className="min-w-0 flex-1 truncate">{titleOf(s)}</span>
        <span className="max-w-1/2 truncate text-meta text-fg-muted">{whereIs(state, s.id)}</span>
        {/* 名称和位置都一样时，靠建立的时刻区分。 */}
        <span className="shrink-0 text-meta text-fg-subtle">
          {s.createdAt && labels.filter((other) => other === label(s)).length > 1
            ? t("composer.mentionCreated", { time: `${dayText(s.createdAt)} ${hourMinute(s.createdAt)}` }) : s.updatedAt && ago(s.updatedAt)}
        </span>
      </>,
      pick() {
        const title = titleOf(s).replace(/\s+/g, " ").trim();
        fill("@" + title, { id: s.id, title, ...(peerId && { peerId }) });
      },
    });
    return [
      ...(partners ?? []).filter(({ id, name }) => name.toLowerCase().includes(needle) && !mentions.some((m) => !m.resource && m.id === id)).map((partner): Option => ({
        key: partner.id, group: t("pages.settings.partners"), title: [partner.name, partner.description].filter(Boolean).join("\n"),
        content: () => <PartnerLine partner={partner} />,
        pick: () => fill("@" + partner.name, { id: partner.id, title: partner.name, partner: true }),
      })),
      ...local.map((s) => task(s, t("composer.mentionTasks"))),
      ...sources.flatMap(host => [
        ...resources(host, "todo", todosOnline(host) ? host.todos : []),
        ...resources(host, "note", todosOnline(host) ? host.notes : []),
        ...resources(host, "artifact", artifactsEnabled(host) ? host.artifacts : []),
      ]),
      ...remote.flatMap(({ host, list }) => list.map((s) => task(s, t("composer.mentionRemote", { name: host.name }), hostPeerId(state, host.id)))),
      ...files.map((path): Option => {
        const at = path.lastIndexOf("/") + 1;
        return {
          key: "file:" + path, group: t("composer.mentionFiles"), title: path,
          content: () => <>
            <span className="max-w-2/3 shrink-0 truncate">{path.slice(at)}</span>
            <span className="min-w-0 flex-1 truncate text-meta text-fg-muted">{path.slice(0, at)}</span>
          </>,
          pick: () => fill(path),
        };
      }),
    ];
  }
  const { options, best } = kind === "command" ? commandOptions() : { options: kind ? mentionOptions() : [], best: 0 };
  // 按候选本身记住选中的是哪一个，列表刷新后不会换成别的。
  const kept = options.findIndex((option) => option.key === chosen);
  const current = kept < 0 ? best : kept;
  const waiting = kind === "command" ? loading : searching || sources.some(h => h.todoStatus === "loading" || h.noteStatus === "loading" ||
    (artifactsEnabled(h) && (!h.artifactStatus || h.artifactStatus === "loading"))) || (remoteProjects && computers === undefined);
  const none = kind === "mention" && !!query && !waiting && options.length === 0;
  if (none && missed !== query) setMissed(query);
  const stillMissed = kind === "mention" && !!missed && query.startsWith(missed);
  // 读完后没有相符的就收起，“/usr”这样的开头和普通的 @ 照常输入。
  const open = !!kind && (options.length > 0 || !query || (waiting && !stillMissed));
  const note = kind === "command"
    ? loading ? t("command.loading") : incomplete ? t("command.incomplete") : options.length === 0 && t("command.none")
    : options.length === 0 && t(waiting ? "composer.finding" : "composer.noMatches");
  useEffect(() => {
    if (open) document.getElementById("lookup-" + current)?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      if (kind === "mention") dismissed.current = { key, start: lookup!.start };
      setLookup(undefined);
    } else if (open && options.length && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(event.key) && !event.shiftKey) {
      event.preventDefault();
      if (event.key === "Enter" || event.key === "Tab") options[current]!.pick();
      else setChosen(options[(current + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]!.key);
    } else if (open && waiting && ["Enter", "Tab"].includes(event.key) && !event.shiftKey) {
      // 还没有候选可选，也不能把没写完的查找词发出去。
      event.preventDefault();
    } else if (event.key === "Tab" && event.shiftKey && onCycle) {
      event.preventDefault();
      onCycle();
    } else if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && onTab) {
      event.preventDefault();
      onTab();
      focus();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      setLookup(undefined);
      onEnter(event.metaKey || event.ctrlKey);
    }
  }

  const label = t(kind === "command" ? "command.menu" : "composer.mention");
  // 焦点一直留在输入框里，弹层只负责定位：上方放不下时翻到下面。
  const popup = (
    <Popover open={open} onOpenChange={(next) => !next && setLookup(undefined)}>
      <PopoverPopup anchor={box} collisionPadding={belowTopBar} initialFocus={false} finalFocus={false} aria-label={label} className="flex w-(--anchor-width) flex-col p-1.5">
        {/* 弹层已经按剩余高度封顶，列表跟着收，提示一直看得见。 */}
        <div role="listbox" id="lookup" aria-label={label} className="max-h-64 min-h-0 overflow-auto">
          {[...new Map(options.map((option) => [option.group, option.peerId]))].map(([group, peerId]) => (
            <div key={group} role="group" aria-label={group}>
              <p className="flex items-center gap-1 px-2 pt-1.5 pb-1 text-meta text-fg-muted"><LocalMark peerId={peerId} /><span aria-hidden>{group}</span></p>
              {options.map((option, at) => option.group === group && (
                <button key={option.key} type="button" role="option" aria-selected={at === current} id={"lookup-" + at} title={option.title}
                  onMouseDown={(event) => event.preventDefault()} onClick={option.pick}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover", kind === "command" && "items-baseline", at === current && "bg-selected")}>
                  {option.content(at === current)}
                </button>
              ))}
            </div>
          ))}
        </div>
        {note && <p role="status" className="shrink-0 p-2 text-meta text-fg-muted">{note}</p>}
      </PopoverPopup>
    </Popover>
  );
  const cardView = card?.resource && (
    <div className="mb-2.5 flex items-center gap-2 rounded-md bg-selected px-3 py-2">
      <WorkbenchLink hostId={hostId} kind={card.resource} {...card} card draft />
      <Button size="icon-sm" variant="ghost" aria-label={t("composer.forgetLink", { title: card.title })}
        onClick={() => setInput(key, { text, mentions: mentions.filter(m => m !== card), ...(attachments && { attachments }) })}><XIcon /></Button>
    </div>
  );
  const trigger = enabled && (
    <Tooltip content={t("composer.mention")}>
      <ToolButton aria-label={t("composer.mention")} className="px-1.5" onClick={() => {
        const caret = ref.current?.selectionStart ?? text.length;
        const start = text.slice(0, caret) + (caret && !/\s$/.test(text.slice(0, caret)) ? " @" : "@");
        const value = start + text.slice(ref.current?.selectionEnd ?? caret);
        const next = change(value, start.length);
        search(value, start.length, next);
        focus(start.length);
      }}><AtIcon /></ToolButton>
    </Tooltip>
  );
  return { text, mentions, attachments, card, cardView, fillPrompt(value: string) { change(value, value.length); focus(); }, focus, box, popup, trigger, field: {
    ref, value: text, onKeyDown, onBlur: () => setLookup(undefined),
    "aria-controls": open ? "lookup" : undefined,
    "aria-activedescendant": open && options.length ? "lookup-" + current : undefined,
    onChange: ({ currentTarget: el }: React.ChangeEvent<HTMLTextAreaElement>) => {
      const next = change(el.value, el.selectionStart);
      search(el.value, el.selectionStart, next);
    },
    onKeyUp: ({ currentTarget: el }: KeyboardEvent<HTMLTextAreaElement>) => {
      if (el.selectionStart !== checked.current) search(el.value, el.selectionStart);
    },
    onClick: ({ currentTarget: el }: React.MouseEvent<HTMLTextAreaElement>) => search(el.value, el.selectionStart),
  } };
}
