// 新建 Domo 的弹窗：先建好，再进入它的空对话。取消则什么都不建。
import type { AvatarUpdate, ManagedRemoteProject, SessionConfig } from "@tenonade/protocol";
import { ArrowLeftIcon, CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { AvatarPicker } from "@/components/avatar-picker";
import { AssistantOptions, useAssistantSummary } from "@/components/composer/assistant-picker";
import { PermissionField } from "@/components/composer/permission-menu";
import { ManagedProjectPicker } from "@/components/composer/place";
import { ToolButton } from "@/components/composer/tool-button";
import { SettingsRow } from "@/components/settings/group";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { fieldClass, inputClass } from "@/components/ui/field";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { randomAvatar } from "@/lib/avatar";
import { imageUrl } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { manageProjects } from "@/lib/plugins";
import { discoveryHint } from "@/lib/runtime-status";
import { mergeConfig, modesOf } from "@/lib/session-config";
import { createSuperAgent, errorText, startPlugin } from "@/state/actions";
import { ROLE_LIMIT, roleValue } from "@/state/role-drafts";
import { useShell, useShownHosts } from "@/state/shell";
import { hostRuntime, remotePlace, supportsAvatar, useApp, type Draft, type HostState } from "@/state/store";
import { agentPlugin } from "./use-super-agent";

/** 换电脑后要重选的几项。没选 Agent 时用那台电脑的第一个。 */
interface Choices extends Pick<Draft, "runtimeId" | "remote"> {
  config: SessionConfig;
  projectIds: string[];
  remoteProjects: ManagedRemoteProject[];
}

export function NewAgentDialog() {
  const hostId = useShell((state) => state.newAgent);
  const host = useApp((state) => state.hosts[hostId ?? ""]);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const close = () => {
    setPicking(false);
    useShell.setState({ newAgent: undefined });
  };
  return (
    <Dialog open={!!host} onOpenChange={(open, details) => {
      if (open || busy) return;
      if (picking && details.reason === "escape-key") {
        details.cancel();
        setPicking(false);
      } else close();
    }}>
      {host && <NewAgent host={host} busy={busy} setBusy={setBusy} close={close} picking={picking} setPicking={setPicking} />}
    </Dialog>
  );
}

/** 放在哪台电脑。没有 Domo 插件或版本较旧的不能选，插件没启用的选中即启用。 */
function ComputerMenu({ host, onChange }: { host: HostState; onChange(hostId: string): void }) {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const shown = useShownHosts();
  const [enabling, setEnabling] = useState(false);
  const choose = async (id: string) => {
    const plugin = agentPlugin(hosts[id]!)!;
    if (!plugin.enabled) {
      setEnabling(true);
      try {
        await startPlugin(id, plugin.manifest.id);
      } catch (error) {
        return toastError(t("plugin.enableFailed"), errorText(error));
      } finally {
        setEnabling(false);
      }
    }
    onChange(id);
  };
  return (
    <Menu>
      <MenuTrigger disabled={enabling} render={<ToolButton />} aria-label={t("input.computer", { name: host.name })} aria-description={localNote(host.id)}>
        {enabling ? <Spinner /> : <HostIcon hostId={host.id} />}
        <span className="max-w-48 truncate">{host.name}</span>
        <LocalMark hostId={host.id} />
        <CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup value={host.id} onValueChange={(id: string) => { if (id !== host.id) void choose(id); }}>
          {shown.map((id) => {
            const item = hosts[id]!;
            const online = item.connection.status === "open";
            const plugin = agentPlugin(item);
            const note = !online ? "peer.state.offline" : !plugin ? item.features.topics ? "composer.noAgent" : "remoteProject.unsupported" : plugin.enabled ? undefined : "app.enableAgent";
            return (
              <MenuRadioItem key={id} value={id} disabled={!online || !plugin} closeOnClick className="data-disabled:opacity-45">
                <HostIcon hostId={id} className="text-fg-muted" />
                <span className="max-w-56 min-w-0 truncate">{item.name}</span>
                <LocalMark hostId={id} />
                {note && <span className="ml-auto text-meta text-fg-subtle">{t(note)}</span>}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function NewAgent({ host, busy, setBusy, close, picking, setPicking }: {
  host: HostState; busy: boolean; setBusy(busy: boolean): void; close(): void; picking: boolean; setPicking(picking: boolean): void;
}) {
  const t = useT();
  const several = useShownHosts().length > 1;
  const [avatar, setAvatar] = useState<AvatarUpdate | null>(randomAvatar);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [showRole, setShowRole] = useState(false);
  const [error, setError] = useState<string>();
  const [choices, setChoices] = useState<Choices>({ config: {}, projectIds: [], remoteProjects: [] });
  const input = useRef<HTMLInputElement>(null);
  const created = useRef(false);
  const pickingPage = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const assistant = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (picking) {
      returnFocus.current = true;
      (pickingPage.current?.querySelector<HTMLInputElement>("input") ?? back.current)?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      assistant.current?.focus();
    }
  }, [picking]);

  const { config, projectIds, remoteProjects, remote, runtimeId = host.runtimes[0]?.id } = choices;
  const runtime = runtimeId ? hostRuntime(host, runtimeId, remote?.peerId) : undefined;
  const place = remotePlace(host, runtimeId, remote?.peerId);
  const plugin = agentPlugin(host);
  const count = [...role].length;
  const ready = name.trim() && runtimeId && plugin && count <= ROLE_LIMIT && host.connection.status === "open";
  const change = (next: Partial<Choices>) => setChoices((before) => ({ ...before, ...next }));
  const changeConfig = (next: SessionConfig) => change({ config: mergeConfig(config, next) });
  const current = { hostId: host.id, picked: { runtimeId, remote }, runtime, config };
  const summary = useAssistantSummary(current);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    const roleInstructions = roleValue(role);
    const { id: pluginId } = plugin.manifest;
    setBusy(true);
    setError(undefined);
    try {
      await createSuperAgent(host.id, {
        runtimeId, title: name.trim(), ...(remote && { remote }), ...(Object.keys(config).length && { config }),
        plugins: manageProjects([{ pluginId }], pluginId, projectIds, remoteProjects),
      }, { ...(avatar && supportsAvatar(host) && { avatar }), ...(roleInstructions && { roleInstructions }) });
      created.current = true;
      close();
    } catch (failure) {
      setError(errorText(failure, place));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogPopup
      title={t(picking ? "agent.model" : "app.newSuperAgent")} description={picking ? undefined : t("app.agentHint")} initialFocus={input}
      leading={picking && <Button ref={back} variant="ghost" size="icon-sm" aria-label={t("pages.back")} onClick={() => setPicking(false)}><ArrowLeftIcon /></Button>}
      className="flex max-h-[calc(100dvh-48px)] flex-col"
      // 建好后直接能写第一句话。
      finalFocus={() => created.current ? document.querySelector<HTMLElement>("main textarea") : true}
    >
      {picking ? (
        <div ref={pickingPage} className="flex h-96 min-h-0 overflow-hidden rounded-lg bg-sunken text-ui">
          <AssistantOptions
            {...current} remotes={host.features.remoteRun}
            onPick={(choice) => change({ runtimeId: choice.runtimeId, remote: choice.remote, config: {} })} onChange={changeConfig}
          />
        </div>
      ) : (
        <form className="min-h-0 overflow-y-auto px-1" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy} className="min-w-0">
            <div className="mb-2 flex items-center gap-4">
              {supportsAvatar(host) && (
                <AvatarPicker id="draft" avatar={avatar} image={avatar?.type === "image" ? imageUrl(avatar.data) : undefined} size="56px" onPick={setAvatar} />
              )}
              <input
                ref={input} aria-label={t("agent.name")} required placeholder={t("agent.namePlaceholder")} value={name}
                onChange={(event) => setName(event.target.value)} className={cn(inputClass, "flex-1")}
              />
            </div>
            <SettingsRow label={t("composer.managed")}>
              <ManagedProjectPicker key={host.id} hostId={host.id} projectIds={projectIds} remoteProjects={remoteProjects} onChange={(local, others) => change({ projectIds: local, remoteProjects: others })} />
            </SettingsRow>
            {several && (
              <SettingsRow label={t("agent.computer")}>
                <ComputerMenu host={host} onChange={(hostId) => {
                  setChoices({ config: {}, projectIds: [], remoteProjects: [] });
                  useShell.setState({ newAgent: hostId });
                }} />
              </SettingsRow>
            )}
            <SettingsRow label={t("agent.model")} hint={runtime && discoveryHint(runtime, place)}>
              <ToolButton ref={assistant} aria-label={summary.name} aria-description={t("agent.model")} title={summary.name} onClick={() => setPicking(true)} className="max-w-2/3 shrink">
                {summary.contents}<CaretRightIcon className="size-icon-sm!" />
              </ToolButton>
            </SettingsRow>
            <SettingsRow label={t("mode.title")}>
              {runtime && modesOf(runtime).length ? <PermissionField runtime={runtime} config={config} onChange={changeConfig} /> : <span className="text-fg-muted">{t("mode.native")}</span>}
            </SettingsRow>
            {host.features.superAgentSettings && (
              <div className="border-t border-line-subtle py-1.5 text-ui">
                <button
                  type="button" aria-expanded={showRole} onClick={() => setShowRole(!showRole)}
                  className="flex h-row w-full items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <span>{t("agent.role")}</span><span className="flex-1 text-meta text-fg-subtle">{t("agent.optional")}</span>
                  <CaretRightIcon aria-hidden className={cn("size-icon text-fg-subtle transition-transform", showRole && "rotate-90")} />
                </button>
                {showRole && (
                  <>
                    <p className="text-meta text-fg-muted">{t("agent.roleDesc")}</p>
                    <textarea
                      aria-label={t("agent.role")} value={role} rows={4} placeholder={t("agent.rolePlaceholder")} onChange={(event) => setRole(event.target.value)}
                      className={cn(fieldClass, "selectable quiet-scroll mt-2 block max-h-50 min-h-20 w-full resize-none py-1.5 [field-sizing:content]")}
                    />
                  </>
                )}
                {count > ROLE_LIMIT && <p className="mt-1 text-meta text-status-error">{t("agent.roleOver", { count: count - ROLE_LIMIT })}</p>}
              </div>
            )}
            {error && <p role="alert" className="selectable mt-1 text-meta wrap-break-word text-status-error">{t("agent.createFailed", { reason: error })}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
              <Button type="submit" variant="primary" disabled={!ready}>{busy && <Spinner />}{t("agent.create")}</Button>
            </div>
          </fieldset>
        </form>
      )}
    </DialogPopup>
  );
}
