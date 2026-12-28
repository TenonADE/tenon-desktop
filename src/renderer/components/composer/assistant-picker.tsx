import type { ModelOptionDescriptor, Runtime, SessionConfig } from "@tenonade/protocol";
import { ArrowsClockwiseIcon, CaretDownIcon, LightningIcon } from "@/components/ui/icons.gen";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { HarnessMark } from "@/components/harness-mark";
import { Button } from "@/components/ui/button";
import { LocalMark, localNote } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { choiceKey, peerName, runtimeChoices, type RuntimeChoice } from "@/lib/remote";
import { discoveryHint, discoveryLabel, discoveryOf, runtimeStatusText } from "@/lib/runtime-status";
import { activeModel, choiceLabel, isEffort, listedModels, optionLabel, optionValue, withModel, withOption } from "@/lib/session-config";
import { carryMode } from "@/lib/topics";
import { changeConfig, errorText, handoff as handOver, loadRemoteRuntimes, pickHandoff, refreshRuntime, setDraft } from "@/state/actions";
import { lastModel } from "@/state/last-choice";
import { canHandOff, composerHost, capitalize, isSuperAgent, peerHostId, remotePlace, runtimeLabel, sessionRuntimeLabel, useApp, type Draft } from "@/state/store";
import { EffortSlider } from "./effort-slider";
import { EnableRemote } from "./enable-remote";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { useTarget } from "./target";
import { ToolButton } from "./tool-button";

/** 重新探测一个 Agent。 */
export function RefreshButton({ hostId, runtimeId }: { hostId: string; runtimeId: string }) {
  const t = useT();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshRuntime(hostId, runtimeId);
    } catch (error) {
      toastError(t("common.refreshFailed"), errorText(error));
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => void refresh()}>
      {refreshing ? <Spinner /> : <ArrowsClockwiseIcon />}{t("common.refresh")}
    </Button>
  );
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
}

/** 左列：这台电脑上的 Agent，以及其他电脑上的 Agent。新任务、还没开始的话题和可以交接的对话里选。 */
export function Assistants({ hostId, picked: { runtimeId, remote }, remotes = false, enabling, blocked, onPick, onEnabling }: {
  hostId: string;
  picked: Pick<Draft, "runtimeId" | "remote">;
  /** 列出其他电脑上的 Agent。 */
  remotes?: boolean;
  enabling?: RuntimeChoice;
  /** 不能选的原因。 */
  blocked?: ((runtime: Runtime) => string | undefined) | undefined;
  onPick(choice: RuntimeChoice): void;
  onEnabling?(choice?: RuntimeChoice): void;
}) {
  const t = useT();
  const groupId = useId();
  const runtimes = useApp((state) => state.hosts[hostId]!.runtimes);
  const catalog = useApp((state) => state.hosts[hostId]!.remoteRuntimes);
  const peers = useApp((state) => state.hosts[hostId]!.peers);
  const listed = runtimeChoices(runtimes, catalog, peers, remotes);
  const local = listed.local.map((choice) => ({ ...choice, disabled: blocked?.(choice.runtime) }));
  const current = enabling?.id ?? (runtimeId && choiceKey(runtimeId, remote));
  const all = [...local, ...listed.remote];
  // 只有一项能用 Tab 走到，其余用方向键。
  const tabStop = all.some((choice) => choice.id === current) ? current : all[0]?.id;

  const row = (choice: RuntimeChoice) => {
    const { peerId, runtime } = choice;
    const { harness, accountId } = runtime;
    const note = choice.disabled ?? (choice.needsEnable ? choice.detail : runtimeStatusText(runtime));
    const showAccount = accountId !== "default" || all.some((other) => other.peerId === peerId && other.runtime.harness === harness && other.runtime.accountId !== accountId);
    return (
      <button
        key={choice.id} type="button" role="menuitemradio" aria-label={choice.name} aria-description={peerId && localNote(peerHostId(useApp.getState(), peerId))} aria-checked={choice.id === current}
        aria-disabled={!!choice.disabled} tabIndex={choice.id === tabStop ? 0 : -1} title={choice.disabled ?? choice.detail}
        onClick={() => {
          if (choice.disabled || (choice.id === current && !choice.needsEnable)) return;
          onEnabling?.(choice.needsEnable ? choice : undefined);
          if (!choice.needsEnable) onPick(choice);
        }}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus",
          choice.id === current && "bg-selected text-fg hover:bg-selected", choice.disabled && "opacity-50",
        )}
      >
        <HarnessMark name={harness} className="size-icon-toolbar shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex gap-1.5">
            <span className="shrink-0 font-medium">{capitalize(harness)}</span>
            {showAccount && <span className="truncate text-fg-subtle">{accountId}</span>}
          </span>
          <span className="flex items-center gap-1 text-meta text-fg-subtle">
            {peerId && <span className="truncate">{peerName(peerId, peers, catalog)}</span>}
            <LocalMark peerId={peerId} />
            <span className="min-w-0 truncate">{peerId && "· "}{note}</span>
          </span>
        </span>
      </button>
    );
  };

  return (
    <div role="menu" aria-label={t("assistant.list")} onKeyDown={moveFocus} className="w-46 shrink-0 space-y-0.5 overflow-y-auto border-r border-line-subtle p-1.5">
      {local.map(row)}
      {listed.remote.length > 0 && (
        <div role="group" aria-labelledby={groupId} className="space-y-0.5">
          <div id={groupId} className="px-2 pt-2.5 pb-1 text-meta text-fg-subtle">{t("composer.remoteGroup")}</div>
          {listed.remote.map(row)}
        </div>
      )}
    </div>
  );
}

/** 少量选项优先同排。按文字的实际宽度判断，字号、语言和窄窗口都适用。 */
function ShortChoices({ label, options, value, onChange }: ComponentProps<typeof Segmented<string>>) {
  const lane = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const space = lane.current!;
    const row = space.firstElementChild!;
    const measure = () => setFits(row.getBoundingClientRect().width <= space.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(space);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative">
      <div ref={lane} className={cn(
        "[&>div]:w-max [&>div]:min-w-full [&_button]:flex-auto [&_button]:px-2",
        !fits && "invisible absolute inset-x-0 top-0 overflow-hidden",
      )}>
        <Segmented label={label} options={options} value={value} onChange={onChange} />
      </div>
      {!fits && <Select label={label} options={options} value={value} onChange={onChange} className="w-full" align="start" />}
    </div>
  );
}

function Option({ option, config, onChange }: { option: ModelOptionDescriptor; config: SessionConfig; onChange(change: SessionConfig): void }) {
  const label = optionLabel(option);
  const value = optionValue(config, option);
  const set = (next: string | boolean) => onChange(withOption(config, option.id, next));
  if (option.type === "boolean") return <Toggle label={label} checked={value === true} onChange={set} />;
  const chosen = typeof value === "string" ? value : "";
  if (isEffort(option)) return <EffortSlider option={option} value={chosen} onChange={set} />;
  const props = { label, options: option.options.map((item) => ({ value: item.id, label: choiceLabel(option, item) })), value: chosen, onChange: set };
  return (
    <div className="space-y-1">
      <div className="text-meta text-fg-muted">{label}</div>
      {option.options.length <= 4 ? <ShortChoices {...props} /> : <Select {...props} className="w-full" align="start" />}
    </div>
  );
}

/** 右列：选中 Agent 的模型清单和模型选项。 */
export function Models({ hostId, peerId, runtime, config, modelOnly, note, onChange }: {
  hostId: string;
  /** Agent 在其他电脑上时是哪一台。 */
  peerId?: string | undefined;
  runtime: Runtime; config: SessionConfig; modelOnly?: boolean | undefined; note?: string | undefined; onChange(change: SessionConfig): void;
}) {
  const t = useT();
  const status = discoveryOf(runtime);
  const options = modelOnly ? [] : activeModel(runtime, config)?.optionDescriptors ?? [];
  const local = useApp((state) => state.hosts[hostId]!.runtimes.includes(runtime));
  const place = useApp(useShallow((state) => remotePlace(state.hosts[hostId]!, runtime.id, peerId)));
  let body: ReactNode;
  if (status !== "ready") {
    body = (
      <div className="flex-1 space-y-2 border-t border-line-subtle p-3 text-meta text-fg-muted">
        <p className="selectable break-words">{discoveryHint(runtime, place) ?? discoveryLabel(status)}</p>
        {local && status !== "discovering" && <RefreshButton hostId={hostId} runtimeId={runtime.id} />}
      </div>
    );
  } else if (runtime.models.length === 0) {
    body = <p className="flex-1 border-t border-line-subtle p-3 text-meta text-fg-muted">{t("assistant.noModels")}</p>;
  } else {
    const models = listedModels(runtime, config);
    const favorites = runtime.favoriteModelIds ?? [];
    const picky = models.some(({ id }) => favorites.includes(id));
    const items = models.map(({ id, label }) => ({
      id, name: label, searchId: id,
      detail: models.some((other) => other.id !== id && other.label === label) ? id : undefined,
      // 勾过常用的，其余收起来。正在用的始终看得到。
      folded: picky && !favorites.includes(id) && id !== config.modelId,
    }));
    body = (
      <SearchList
        key={`${peerId ?? ""}/${runtime.id}`} label={t("assistant.models")} placeholder={t("assistant.searchModel")} empty={t("assistant.noModelMatches")}
        foldLabel={t("assistant.otherModels", { count: items.filter((item) => item.folded).length })}
        value={config.modelId} onPick={(id) => onChange(withModel(runtime, config, id))} items={items}
      />
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 px-3 text-meta">
        <span className="font-medium text-fg">{capitalize(runtime.harness)}</span>
        {runtime.accountId !== "default" && <span className="truncate text-fg-subtle">{runtime.accountId}</span>}
      </div>
      {body}
      {options.length > 0 && (
        <div className="max-h-2/5 shrink-0 space-y-2 overflow-y-auto border-t border-line-subtle px-3 py-2.5">
          {options.map((option) => <Option key={option.id} option={option} config={config} onChange={onChange} />)}
        </div>
      )}
      {note && <p className="shrink-0 border-t border-line-subtle px-3 py-2 text-meta text-fg-subtle">{note}</p>}
    </div>
  );
}

interface Choice {
  hostId: string;
  /** 已有任务的 ID，名字取它自己的 Agent。 */
  taskId?: string | null;
  picked: Pick<Draft, "runtimeId" | "remote">;
  runtime: Runtime | undefined;
  config: SessionConfig;
  /** 只选模型，不选深度和速度。 */
  modelOnly?: boolean;
}

/** 按钮上的名字：显示实际会用的模型，不知道是哪个时显示 Agent。新任务选了其他电脑时带上电脑名。 */
function useLabel({ hostId, taskId, picked: { runtimeId, remote }, runtime, config }: Choice): string {
  const t = useT();
  const model = activeModel(runtime, config)?.label ?? config.modelId;
  return useApp((state) => {
    if (taskId) return model ?? sessionRuntimeLabel(state, taskId);
    const host = state.hosts[hostId]!;
    if (remote) {
      return t("composer.remoteLabel", {
        runtime: model ?? (runtime ? capitalize(runtime.harness) : runtimeLabel([], runtimeId)), computer: peerName(remote.peerId, host.peers, host.remoteRuntimes),
      });
    }
    const status = runtime && discoveryOf(runtime);
    return (model ?? runtimeLabel(host.runtimes, runtimeId)) + (status && status !== "ready" ? ` · ${discoveryLabel(status)}` : "");
  });
}

type PopoverState = Pick<ComponentProps<typeof Popover>, "open"> & { onOpenChange?(open: boolean): void };

/** 输入框里选 Agent、模型和深度。已有任务改模型和选项随下一轮生效。普通对话换 Agent 等发送时交接，Domo 和话题马上在原对话里换。 */
export function AssistantPicker(popover: PopoverState) {
  const t = useT();
  const { runtime, config } = useTarget();
  const hostId = useApp((state) => composerHost(state).id);
  const taskId = useApp((state) => state.selectedId);
  const draft = useApp((state) => state.draft);
  const session = useApp((state) => taskId ? state.sessions[taskId]?.session : undefined);
  const handoff = useApp((state) => taskId ? state.handoffs[taskId] : undefined);
  const inPlace = useApp((state) => !!taskId && (!!session?.topicOf || isSuperAgent(state, taskId)));
  const busy = useApp((state) => !!taskId && (!!state.sessions[taskId]?.activeTurnId || !!state.sessions[taskId]?.sending));
  const [switching, setSwitching] = useState(false);
  const blocked = !inPlace ? undefined : session?.readOnly ? t("session.handoffReadOnly") : busy ? t("session.handoffBusy") : undefined;
  const switchable = useApp((state) => !taskId || (inPlace ? !blocked : canHandOff(state, taskId)));
  // 新话题不能指定其他电脑。
  const remotes = useApp((state) => composerHost(state).features.remoteRun) && (!!taskId || !draft.topic);
  const pick = async ({ runtimeId, remote }: RuntimeChoice) => {
    if (taskId && inPlace) {
      if (switching) return;
      setSwitching(true);
      await handOver(taskId, runtimeId, remote);
      return setSwitching(false);
    }
    if (taskId) return pickHandoff(taskId, { runtimeId, remote });
    const { sessions } = useApp.getState();
    const next = composerHost(useApp.getState()).runtimes.find(({ id }) => id === runtimeId);
    // 不写配置就是用这个 Agent 上次的。话题的放行方式仍沿用主对话的。
    const carried = draft.topic && next && { ...lastModel(next), ...carryMode(next, sessions[draft.topic.mainId]?.session?.config.permissionMode) };
    setDraft({ runtimeId, remote, config: carried });
  };
  return (
    <AssistantField
      hostId={hostId} taskId={handoff ? null : taskId} picked={taskId ? handoff ?? session ?? {} : draft} runtime={runtime} config={config} remotes={remotes}
      note={switching ? t("session.handoffRunning") : taskId && !handoff ? [t("mode.next"), blocked].filter(Boolean).join(" · ") : undefined}
      onPick={switchable ? (choice) => void pick(choice) : undefined} onChange={changeConfig} {...popover}
    />
  );
}

type AssistantOptionsProps = Choice & {
  /** 列出其他电脑上的 Agent。 */
  remotes: boolean;
  /** 不能选的原因。 */
  blocked?(runtime: Runtime): string | undefined;
  note?: string | undefined;
  /** 省略时不能换 Agent，只能改模型和选项。 */
  onPick: ((choice: RuntimeChoice) => void) | undefined;
  onChange(change: SessionConfig): void;
};

/** 浮层和新建 Domo 的二级页共用这两列。 */
export function AssistantOptions({ hostId, picked, runtime, config, modelOnly, remotes, blocked, note, onPick, onChange }: AssistantOptionsProps) {
  const t = useT();
  const [enabling, setEnabling] = useState<RuntimeChoice>();
  const showRemotes = remotes && !!onPick;
  useEffect(() => {
    if (showRemotes) void loadRemoteRuntimes(hostId);
  }, [hostId, showRemotes]);

  return (
    <>
      {onPick && <Assistants hostId={hostId} picked={picked} remotes={remotes} enabling={enabling} blocked={blocked} onPick={onPick} onEnabling={setEnabling} />}
      {enabling && onPick ? <EnableRemote hostId={hostId} choice={enabling} className="min-w-0 flex-1 overflow-y-auto p-3" onEnabled={() => { onPick(enabling); setEnabling(undefined); }} />
        : runtime ? <Models hostId={hostId} peerId={picked.remote?.peerId} runtime={runtime} config={config} modelOnly={modelOnly} note={note} onChange={onChange} />
        : <p className="p-3 text-meta text-fg-muted">{t("common.unselected")}</p>}
    </>
  );
}

export function useAssistantSummary(current: Choice) {
  const t = useT();
  const { runtime, config, modelOnly } = current;
  const label = useLabel(current);
  const options = modelOnly ? [] : activeModel(runtime, config)?.optionDescriptors ?? [];
  const [depth] = options.flatMap((option) => {
    if (option.type !== "select") return [];
    const chosen = option.options.find((item) => item.id === optionValue(config, option));
    return chosen ? [choiceLabel(option, chosen)] : [];
  });
  // 窗口窄时深度会收起，提示里仍写全。
  const name = depth ? `${label} · ${depth}` : label;
  const fast = options.some((option) => option.id === "fast" && optionValue(config, option) === true);
  return {
    name,
    contents: <>
      <HarnessMark name={runtime?.harness ?? ""} />
      <span className="max-w-48 truncate font-medium text-fg">{label}</span>
      {depth && <span className="@max-[560px]:hidden">{depth}</span>}
      {fast && <LightningIcon className="size-icon-sm! @max-[560px]:hidden" aria-label={t("option.fast")} />}
    </>,
  };
}

/** 对话里仍可用靠着输入框的快捷浮层。 */
export function AssistantField({ open, onOpenChange, ...props }: AssistantOptionsProps & PopoverState) {
  const t = useT();
  const { name, contents } = useAssistantSummary(props);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip content={name}>
        <PopoverTrigger render={<ToolButton aria-label={name} data-harness={props.runtime?.harness} />}>
          {contents}
          <CaretDownIcon className="size-icon-sm!" />
        </PopoverTrigger>
      </Tooltip>
      <PopoverPopup
        ref={popup} align="end" aria-label={t("assistant.title")}
        // 打开就能搜模型；没有模型清单时按默认规则落焦。
        initialFocus={() => popup.current?.querySelector("input") ?? true}
        className={cn("flex h-95 overflow-hidden", props.onPick ? "w-115" : "w-72")}
      >
        <AssistantOptions {...props} />
      </PopoverPopup>
    </Popover>
  );
}
