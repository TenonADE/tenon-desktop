import type { ModelOptionDescriptor, Runtime, SessionConfig } from "@tenonade/protocol";
import { ArrowsClockwiseIcon, CaretDownIcon, LightningIcon } from "@phosphor-icons/react";
import { useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { Button } from "@/components/ui/button";
import { LocalMark, localNote } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { choiceKey, peerName, runtimeChoices, type RuntimeChoice } from "@/lib/remote";
import { discoveryHint, discoveryLabel, discoveryOf } from "@/lib/runtime-status";
import { activeModel, choiceLabel, findModel, fixedModels, optionLabel, optionValue, withModel, withOption } from "@/lib/session-config";
import { carryMode } from "@/lib/topics";
import { changeConfig, errorText, loadRemoteRuntimes, pickHandoff, refreshRuntime, setDraft } from "@/state/actions";
import { canHandOff, composerHost, capitalize, isScratch, isSuperAgent, peerHostId, runtimeLabel, sessionProject, sessionRuntimeLabel, useApp, type Draft } from "@/state/store";
import { EnableMirror } from "./enable-mirror";
import { EnableRemote } from "./enable-remote";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { useTarget } from "./target";
import { ToolButton } from "./tool-button";

/** 重新探测一个助手。 */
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

/** 左列：这台电脑上的助手，以及其他电脑上的助手。新任务、还没开始的话题和可以交接的对话里选。 */
export function Assistants({ hostId, picked: { runtimeId, remote }, remotes = false, mirrors = false, enabling, blocked, onPick, onEnabling }: {
  hostId: string;
  picked: Pick<Draft, "runtimeId" | "remote">;
  /** 列出其他电脑上的助手。 */
  remotes?: boolean;
  /** 也列出只能用镜像的。 */
  mirrors?: boolean;
  enabling?: RuntimeChoice;
  /** 不能选的原因。 */
  blocked?(runtime: Runtime): string | undefined;
  onPick(choice: RuntimeChoice): void;
  onEnabling?(choice?: RuntimeChoice): void;
}) {
  const t = useT();
  const groupId = useId();
  const mirrorId = useId();
  const runtimes = useApp((state) => state.hosts[hostId]!.runtimes);
  const catalog = useApp((state) => state.hosts[hostId]!.remoteRuntimes);
  const peers = useApp((state) => state.hosts[hostId]!.peers);
  const listed = runtimeChoices(runtimes, catalog, peers, remotes);
  const local = listed.local.map((choice) => ({ ...choice, disabled: blocked?.(choice.runtime) }));
  const mirror = mirrors ? listed.mirror : [];
  const current = enabling?.id ?? (runtimeId && choiceKey(runtimeId, remote));
  const all = [...local, ...listed.remote, ...mirror];
  // 只有一项能用 Tab 走到，其余用方向键。
  const tabStop = all.some((choice) => choice.id === current) ? current : all[0]?.id;

  const row = (choice: RuntimeChoice) => {
    const { peerId, runtime: { harness, accountId } } = choice;
    const needsEnable = choice.needsEnable || !!choice.enablePeer;
    return (
      <button
        key={choice.id} type="button" role="menuitemradio" aria-label={choice.name} aria-description={peerId && localNote(peerHostId(useApp.getState(), peerId))} aria-checked={choice.id === current}
        aria-disabled={!!choice.disabled} tabIndex={choice.id === tabStop ? 0 : -1} title={choice.disabled ?? choice.detail}
        onClick={() => {
          if (choice.disabled || (choice.id === current && !needsEnable)) return;
          onEnabling?.(needsEnable ? choice : undefined);
          if (!needsEnable) onPick(choice);
        }}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus",
          choice.id === current && "bg-selected text-fg hover:bg-selected", choice.disabled && "opacity-50",
        )}
      >
        <HarnessMark name={harness} className="size-icon-toolbar shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex gap-1.5">
            <span className="shrink-0">{capitalize(harness)}</span>
            <span className="truncate text-fg-subtle">{accountId}</span>
          </span>
          <span className="flex items-center gap-1 text-meta text-fg-subtle">
            <LocalMark peerId={peerId} />
            <span className="truncate">{[peerId && peerName(peerId, peers, catalog), choice.disabled ?? choice.detail].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
      </button>
    );
  };
  const group = (id: string, title: string, choices: RuntimeChoice[]) => choices.length > 0 && (
    <div role="group" aria-labelledby={id} className="space-y-0.5">
      <div id={id} className="px-2 pt-2.5 pb-1 text-meta text-fg-subtle">{title}</div>
      {choices.map(row)}
    </div>
  );

  return (
    <div role="menu" aria-label={t("assistant.list")} onKeyDown={moveFocus} className="w-46 shrink-0 space-y-0.5 overflow-y-auto border-r border-line-subtle p-1.5">
      {local.map(row)}
      {group(groupId, t("composer.remoteGroup"), listed.remote)}
      {group(mirrorId, t("composer.mirrorGroup"), mirror)}
    </div>
  );
}

function Option({ option, config, onChange }: { option: ModelOptionDescriptor; config: SessionConfig; onChange(change: SessionConfig): void }) {
  const t = useT();
  const label = optionLabel(option);
  const value = optionValue(config, option);
  const set = (next: string | boolean | undefined) => onChange(withOption(config, option.id, next));
  if (option.type === "boolean") return <Toggle label={label} checked={value === true} onChange={set} />;
  const choice = (id: string | undefined, name: string) => (
    <button
      key={id ?? ""} type="button" role="radio" aria-checked={value === id} onClick={() => set(id)}
      className={cn("h-button-sm flex-auto rounded-full px-1.5 text-center text-meta text-fg-muted outline-none transition-colors hover:text-fg focus-visible:ring-2 focus-visible:ring-focus",
        value === id && "bg-raised font-semibold text-fg shadow-1 dark:bg-selected")}
    >
      {name}
    </button>
  );
  return (
    <div>
      <div className="mb-1 text-meta text-fg-muted">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-0.5 rounded-full bg-field p-0.75">
        {/* 助手没说默认是哪一档时，才需要一个“默认”。 */}
        {option.defaultValue === undefined && choice(undefined, t("option.default"))}
        {option.options.map((item) => choice(item.id, choiceLabel(option, item)))}
      </div>
    </div>
  );
}

/** 右列：选中助手的模型清单和模型选项。 */
export function Models({ hostId, runtime, config, note, onChange }: {
  hostId: string; runtime: Runtime; config: SessionConfig; note?: string | undefined; onChange(change: SessionConfig): void;
}) {
  const t = useT();
  const status = discoveryOf(runtime);
  const model = findModel(runtime, config);
  const fallback = activeModel(runtime, {});
  const local = useApp((state) => state.hosts[hostId]!.runtimes.includes(runtime));
  let body: ReactNode;
  if (status !== "ready") {
    body = (
      <div className="flex-1 space-y-2 border-t border-line-subtle p-3 text-meta text-fg-muted">
        <p className="selectable break-words">{discoveryHint(runtime) ?? discoveryLabel(status)}</p>
        {local && status !== "discovering" && <RefreshButton hostId={hostId} runtimeId={runtime.id} />}
      </div>
    );
  } else if (runtime.models.length === 0) {
    body = <p className="flex-1 border-t border-line-subtle p-3 text-meta text-fg-muted">{t("assistant.noModels")}</p>;
  } else {
    body = (
      <SearchList
        key={runtime.id} label={t("assistant.models")} placeholder={t("assistant.searchModel")} empty={t("assistant.noModelMatches")}
        value={config.modelId ?? ""} onPick={(id) => onChange(withModel(runtime, config, id || undefined))}
        items={[
          { id: "", name: t("mode.default"), detail: fallback ? t("assistant.defaultModelNow", { model: fallback.label }) : t("assistant.defaultModelHint") },
          ...fixedModels(runtime, config).map(({ id, label }) => ({ id, name: label, detail: id === label ? undefined : id, group: t("assistant.fixedModels") })),
        ]}
      />
    );
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 px-3 text-meta">
        <span className="font-medium text-fg">{capitalize(runtime.harness)}</span>
        <span className="truncate text-fg-subtle">{runtime.accountId}</span>
      </div>
      {body}
      {!!model?.optionDescriptors.length && (
        <div className="max-h-1/2 shrink-0 space-y-2.5 overflow-y-auto border-t border-line-subtle px-3 py-2.5">
          {model.optionDescriptors.map((option) => <Option key={option.id} option={option} config={config} onChange={onChange} />)}
        </div>
      )}
      {note && <p className="shrink-0 border-t border-line-subtle px-3 py-2 text-meta text-fg-subtle">{note}</p>}
    </div>
  );
}

interface Choice {
  hostId: string;
  /** 已有任务的 ID，名字取它自己的助手。 */
  taskId?: string | null;
  picked: Pick<Draft, "runtimeId" | "remote">;
  runtime: Runtime | undefined;
  config: SessionConfig;
}

/** 按钮上的名字：显示实际会用的模型，助手没说明默认模型时显示助手。新任务选了其他电脑时带上电脑名。 */
function useLabel({ hostId, taskId, picked: { runtimeId, remote }, runtime, config }: Choice): string {
  const t = useT();
  const model = activeModel(runtime, config)?.label;
  return useApp((state) => {
    if (taskId) return model ?? sessionRuntimeLabel(state, taskId);
    const host = state.hosts[hostId]!;
    if (remote) {
      return t(remote.workspaceProvider ? "composer.mirrorLabel" : "composer.remoteLabel", {
        runtime: model ?? (runtime ? capitalize(runtime.harness) : runtimeLabel([], runtimeId)), computer: peerName(remote.peerId, host.peers, host.remoteRuntimes),
      });
    }
    const status = runtime && discoveryOf(runtime);
    return (model ?? runtimeLabel(host.runtimes, runtimeId)) + (status && status !== "ready" ? ` · ${discoveryLabel(status)}` : "");
  });
}

type PopoverState = Pick<ComponentProps<typeof Popover>, "open"> & { onOpenChange?(open: boolean): void };

/** 输入框里选助手、模型和深度。已有任务改模型和选项随下一轮生效，换助手等发送时交接。 */
export function AssistantPicker(popover: PopoverState) {
  const t = useT();
  const { runtime, config } = useTarget();
  const hostId = useApp((state) => composerHost(state).id);
  const taskId = useApp((state) => state.selectedId);
  const draft = useApp((state) => state.draft);
  const session = useApp((state) => taskId ? state.sessions[taskId]?.session : undefined);
  const handoff = useApp((state) => taskId ? state.handoffs[taskId] : undefined);
  const switchable = useApp((state) => !taskId || canHandOff(state, taskId));
  const inPlace = useApp((state) => !!taskId && (!!session?.topicOf || isSuperAgent(state, taskId)));
  // 新话题不能指定其他电脑，镜像要有项目。
  const remotes = useApp((state) => composerHost(state).features.remoteRun) && (!!taskId || !draft.topic);
  const mirrors = useApp((state) => !taskId || !isScratch(sessionProject(state, taskId))) && remotes;
  const pick = ({ runtimeId, remote }: RuntimeChoice) => {
    if (taskId) return pickHandoff(taskId, { runtimeId, remote });
    const { sessions } = useApp.getState();
    const next = composerHost(useApp.getState()).runtimes.find(({ id }) => id === runtimeId);
    // 话题换助手时，放行方式仍沿用主对话的。
    const carried = draft.topic && next && carryMode(next, sessions[draft.topic.mainId]?.session?.config.permissionMode);
    setDraft({ runtimeId, remote, config: carried });
  };
  return (
    <AssistantField
      hostId={hostId} taskId={handoff ? null : taskId} picked={taskId ? handoff ?? session ?? {} : draft} runtime={runtime} config={config} remotes={remotes} mirrors={mirrors}
      note={taskId && !handoff ? [t("mode.next"), inPlace && t("assistant.switchHint")].filter(Boolean).join(" · ") : undefined}
      onPick={switchable ? pick : undefined} onChange={changeConfig} {...popover}
    />
  );
}

/** 选助手、模型和深度，选中的由调用方保存。 */
export function AssistantField({ remotes, mirrors, note, onPick, onChange, open, onOpenChange, ...current }: Choice & PopoverState & {
  /** 列出其他电脑上的助手。 */
  remotes: boolean;
  /** 也列出只能用镜像的。 */
  mirrors: boolean;
  note?: string | undefined;
  /** 省略时不能换助手，只能改模型和选项。 */
  onPick: ((choice: RuntimeChoice) => void) | undefined;
  onChange(change: SessionConfig): void;
}) {
  const t = useT();
  const { hostId, picked, runtime, config } = current;
  const label = useLabel(current);
  const options = activeModel(runtime, config)?.optionDescriptors ?? [];
  const [depth] = options.flatMap((option) => {
    if (option.type !== "select") return [];
    const chosen = option.options.find((item) => item.id === optionValue(config, option));
    return chosen ? [choiceLabel(option, chosen)] : [];
  });
  // 窗口窄时深度会收起，提示里仍写全。
  const name = depth ? `${label} · ${depth}` : label;
  const popup = useRef<HTMLDivElement>(null);
  // 选中但还要先开启的助手，开启后才写进草稿。
  const [enabling, setEnabling] = useState<RuntimeChoice>();
  const selectEnabled = () => {
    const { runtimes, remoteRuntimes, peers } = useApp.getState().hosts[hostId]!;
    const ready = runtimeChoices(runtimes, remoteRuntimes, peers, true).mirror
      .find((choice) => choice.runtimeId === enabling?.runtimeId && choice.remote?.peerId === enabling.enablePeer);
    if (!ready) return;
    onPick!(ready);
    setEnabling(undefined);
  };
  const fast = options.some((option) => option.id === "fast" && optionValue(config, option) === true);

  return (
    <Popover open={open} onOpenChange={(next) => {
      setEnabling(undefined);
      onOpenChange?.(next);
      if (next && onPick && remotes) void loadRemoteRuntimes(hostId);
    }}>
      <Tooltip content={name}>
        <PopoverTrigger render={<ToolButton aria-label={name} data-harness={runtime?.harness} />}>
          <HarnessMark name={runtime?.harness ?? ""} />
          <span className="max-w-48 truncate font-medium text-fg">{label}</span>
          {depth && <span className="@max-[560px]:hidden">{depth}</span>}
          {fast && <LightningIcon className="size-icon-sm! @max-[560px]:hidden" aria-label={t("option.fast")} />}
          <CaretDownIcon className="size-icon-sm!" />
        </PopoverTrigger>
      </Tooltip>
      <PopoverPopup
        ref={popup} align="end" aria-label={t("assistant.title")}
        // 打开就能搜模型；没有模型清单时按默认规则落焦。
        initialFocus={() => popup.current?.querySelector("input") ?? true}
        className={cn("flex h-95 overflow-hidden", onPick ? "w-115" : "w-72")}
      >
        {onPick && <Assistants hostId={hostId} picked={picked} remotes={remotes} mirrors={mirrors} enabling={enabling} onPick={onPick} onEnabling={setEnabling} />}
        {enabling?.enablePeer ? <EnableMirror hostId={hostId} peerId={enabling.enablePeer} className="min-w-0 flex-1 p-3" onEnabled={selectEnabled} />
          : enabling ? <EnableRemote hostId={hostId} choice={enabling} className="min-w-0 flex-1 p-3" onEnabled={() => { onPick!(enabling); setEnabling(undefined); }} />
          : runtime ? <Models hostId={hostId} runtime={runtime} config={config} note={note} onChange={onChange} />
          : <p className="p-3 text-meta text-fg-muted">{t("common.unselected")}</p>}
      </PopoverPopup>
    </Popover>
  );
}
