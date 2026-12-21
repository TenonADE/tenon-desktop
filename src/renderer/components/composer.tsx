import { ArrowUp, ChevronDown, RefreshCw, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger,
} from "@/components/ui/menu";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { toggleBinding } from "@/lib/plugins";
import { choiceKey, peerName, runtimeChoices } from "@/lib/remote";
import { discoveryHint, discoveryLabel, discoveryOf } from "@/lib/runtime-status";
import { errorText, loadRemoteRuntimes, refreshRuntime, sendMessage, setDraft, stopTurn } from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { isScratch, runtimeLabel, sessionRuntimeLabel, useApp } from "@/state/store";
import { useT } from "@/i18n";

interface Option {
  id: string;
  name: string;
  detail?: string;
  /** 不可选的原因。 */
  disabled?: string;
}

export function Picker({
  label,
  title,
  value,
  options,
  more,
  onChange,
  onOpen,
}: {
  label: string;
  title: string;
  value: string | undefined;
  options: Option[];
  /** 同一组单选里另起标题的一段，例如其他电脑上的 Runtime。 */
  more?: { title: string; options: Option[] };
  onChange: (id: string) => void;
  onOpen?: () => void;
}) {
  const item = (option: Option) => (
    <MenuRadioItem
      key={option.id} value={option.id} title={option.disabled ?? option.detail} disabled={!!option.disabled} closeOnClick
      className="data-[disabled]:opacity-50"
    >
      {option.name}
      {(option.disabled ?? option.detail) && (
        <span className="max-w-60 truncate text-fg-muted">{option.disabled ?? option.detail}</span>
      )}
    </MenuRadioItem>
  );
  return (
    <Menu onOpenChange={(open) => open && onOpen?.()}>
      <MenuTrigger render={<Button variant="ghost" size="sm" />}>
        {label}
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{title}</MenuLabel>
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as string)}>
          {options.map(item)}
          {more && <MenuLabel>{more.title}</MenuLabel>}
          {more?.options.map(item)}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** 新会话的 Runtime：本机的，以及协商到 remoteRun 时其他电脑上的（会话留在本机项目里，用镜像运行）。 */
function RuntimePicker() {
  const t = useT();
  const runtimes = useApp((state) => state.runtimes);
  const draft = useApp((state) => state.draft);
  const remoteRun = useApp((state) => state.features.remoteRun);
  const remotes = useApp((state) => state.remoteRuntimes);
  const peers = useApp((state) => state.peers);
  const { local, remote } = runtimeChoices(runtimes, remotes, peers, remoteRun);
  const remoteLabel = useApp((state) => draft.remote && sessionRuntimeLabel(state, draft.runtimeId, draft.remote.peerId));
  const status = !draft.remote && runtimes.find((runtime) => runtime.id === draft.runtimeId);
  const draftStatus = status ? discoveryOf(status) : undefined;
  const label = draft.remote
    ? t("composer.remoteLabel", { runtime: String(remoteLabel), computer: peerName(draft.remote.peerId, peers, remotes) })
    : runtimeLabel(runtimes, draft.runtimeId) + (draftStatus && draftStatus !== "ready" ? ` · ${discoveryLabel(draftStatus)}` : "");
  return (
    <Picker
      title="Runtime"
      label={label}
      value={draft.runtimeId && choiceKey(draft.runtimeId, draft.remote)}
      options={local}
      {...(remoteRun ? { more: { title: t("composer.remoteGroup"), options: remote }, onOpen: () => void loadRemoteRuntimes() } : {})}
      onChange={(key) => {
        const choice = [...local, ...remote].find((item) => item.id === key);
        if (choice) setDraft({ runtimeId: choice.runtimeId, remote: choice.remote });
      }}
    />
  );
}

/** 新会话可选绑定的插件，默认不绑定，代批一律关闭，在会话设置里再打开。 */
function PluginPicker() {
  const t = useT();
  const supported = useApp((state) => state.features.plugins);
  const plugins = useApp((state) => state.plugins);
  const bound = useApp((state) => state.draft.plugins) ?? [];
  if (!supported || plugins.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" />}>
        {bound.length ? t("composer.pluginsBound", { count: bound.length }) : t("composer.plugins")}
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{t("composer.bindPlugins")}</MenuLabel>
        {plugins.map(({ manifest }) => (
          <MenuCheckboxItem
            key={manifest.id}
            checked={bound.some((item) => item.pluginId === manifest.id)}
            onCheckedChange={(checked) => setDraft({ plugins: toggleBinding(bound, manifest.id, checked) })}
          >
            {manifest.name}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** 输入框：草稿时选择项目、Runtime 和插件；会话运行中时发送按钮变为停止。 */
export function Composer() {
  const t = useT();
  const [text, setText] = useState("");
  const selectedId = useApp((state) => state.selectedId);
  const connected = useApp((state) => state.connection.status === "open");
  const allProjects = useApp((state) => state.projects);
  // 临时工作区只在侧栏“无项目”下出现，不能当普通项目选。
  const projects = allProjects.filter((project) => !isScratch(project));
  const [refreshing, setRefreshing] = useState(false);
  const runtimes = useApp((state) => state.runtimes);
  const draft = useApp((state) => state.draft);
  const draftRuntime = draft.remote ? undefined : runtimes.find((runtime) => runtime.id === draft.runtimeId);
  const sessionRuntime = useApp((state) => {
    const slice = selectedId ? state.sessions[selectedId] : undefined;
    return sessionRuntimeLabel(state, slice?.session?.runtimeId, slice && currentPeer(slice));
  });
  const running = useApp((state) => (selectedId ? state.sessions[selectedId]?.activeTurnId !== undefined : false));
  // harness 子 agent 的会话只读，由 harness 驱动。
  const readOnly = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.readOnly === true : false));

  const canSend = connected && text.trim().length > 0 && !running && !readOnly;
  const draftStatus = draftRuntime && discoveryOf(draftRuntime);
  const hint = !selectedId && draftRuntime ? discoveryHint(draftRuntime) : undefined;
  const refresh = async () => {
    if (!draftRuntime) return;
    setRefreshing(true);
    try {
      await refreshRuntime(draftRuntime.id);
    } catch (error) {
      toastError(t("common.refreshFailed"), errorText(error));
    } finally {
      setRefreshing(false);
    }
  };
  const submit = () => {
    if (!canSend) return;
    void sendMessage(text.trim());
    setText("");
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-4">
      {hint && draftStatus && (
        <div role="note" className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-1.5 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">{draftStatus === "failed" ? t("composer.probeFailed", { hint }) : hint}</span>
          <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? <Spinner /> : <RefreshCw />}{t("common.refresh")}
          </Button>
        </div>
      )}
      <div className="rounded-xl border border-line bg-raised shadow-sm focus-within:border-line-strong">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1}
          aria-label={t("composer.messageLabel")}
          disabled={readOnly || (!!selectedId && !connected)}
          placeholder={t(readOnly ? "composer.placeholderReadOnly"
            : selectedId && !connected ? "composer.placeholderOffline"
              : selectedId ? "composer.placeholderContinue" : "composer.placeholderNew")}
          className="selectable block max-h-52 min-h-10 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 outline-none [field-sizing:content] placeholder:text-fg-subtle"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          {selectedId ? (
            <Pill>{sessionRuntime}</Pill>
          ) : (
            <>
              <Picker
                title={t("composer.project")}
                label={projects.find((project) => project.id === draft.projectId)?.name ?? t("composer.selectProject")}
                value={draft.projectId}
                options={projects}
                onChange={(projectId) => setDraft({ projectId })}
              />
              <RuntimePicker />
              <PluginPicker />
            </>
          )}
          <span className="ml-auto flex items-center gap-1 pr-1 text-[11px] text-fg-subtle">
            <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> {t("composer.newline")}
          </span>
          {running && selectedId ? (
            <Button variant="secondary" size="icon-sm" aria-label={t("composer.stop")} disabled={!connected} onClick={() => void stopTurn(selectedId)}>
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button variant="primary" size="icon-sm" aria-label={t("composer.send")} disabled={!canSend} onClick={submit}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
