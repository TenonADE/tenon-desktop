// 会话设置：无人值守开关（首次开启先看说明）、委派授权（只读）、委派工具注入、交接、插件绑定，以及当前注入量。
import type { SessionInjections } from "@tenonade/protocol";
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { LocalMark } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { bindableIds, bindingBlocked, manageProjects, pluginStatusLabel, superAgent, toggleBinding } from "@/lib/plugins";
import { handoffChoices, peerName } from "@/lib/remote";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "@/lib/remote-projects";
import {
  errorText, getSessionInjections, handoff, loadRemoteRuntimes, setDelegationTools, setSessionPlugins, setUnattended,
} from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { useShell } from "@/state/shell";
import { sessionHost, pluginName, sessionRuntimeLabel, useApp } from "@/state/store";
import { Picker } from "../composer";
import { EnableMirror } from "../composer/enable-mirror";
import { useComputers } from "../computers/use-computers";
import { Toggle } from "@/components/ui/toggle";
import { joinList, localized, useT } from "@/i18n";

const INTRO_KEY = "tenon:unattended-intro-seen";

/** 说明只在本机看过一次，记在客户端本地。 */
const introSeen = () => localStorage.getItem(INTRO_KEY) === "1";

export function UnattendedIntro({ open, onConfirm, onCancel }: { open: boolean; onConfirm(): void; onCancel(): void }) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogPopup title={t("session.introTitle")}>
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          <li>{t("session.introAll")}</li>
          <li>{t("session.introChildren")}</li>
          <li>{t("session.introAlways")}</li>
          <li>{t("session.elevation")}</li>
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onCancel}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={onConfirm}>{t("session.introConfirm")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Injections({ value }: { value: SessionInjections | undefined }) {
  const t = useT();
  if (!value) return <p className="text-xs text-fg-muted">{t("session.injectionsLoading")}</p>;
  return (
    <div className="text-xs text-fg-muted">
      <p>{t("session.injectionsBefore")} <span className="text-fg tabular-nums">{value.totalEstimatedTokens}</span> {t("session.injectionsAfter")}</p>
      {value.items.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {value.items.map((item) => (
            <li key={`${item.kind}:${item.source}:${item.name}`} className="flex gap-2">
              <span className="min-w-0 flex-1 truncate">{item.source} · {item.name}</span>
              <span className="tabular-nums">{item.estimatedTokens}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 绑定插件的开关，只在轮次之间可改。 */
export function SessionPlugins({ sessionId, onChanged }: { sessionId: string; onChanged(injections: SessionInjections): void }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const blocked = useApp((state) => bindingBlocked(state.sessions[sessionId]));
  const plugins = useApp((state) => sessionHost(state, sessionId)?.plugins) ?? [];
  const [busy, setBusy] = useState(false);
  const bound = session?.plugins ?? [];
  const collaboration = useApp((state) => sessionHost(state, sessionId)?.features.sessionCollaboration);
  const projects = useApp((state) => sessionHost(state, sessionId)?.projects) ?? [];
  const ids = bindableIds(plugins, bound).filter((id) => !session?.delegatedFrom ||
    !plugins.find((p) => p.manifest.id === id)?.manifest.contributes.coordinator);
  const provider = session?.remote?.workspaceProvider;
  const computers = useComputers(useApp((state) => state.sessions[sessionId]?.hostId), !!superAgent(bound, plugins), sessionId);
  const everywhere = plugins.filter((plugin) => plugin.enabled && plugin.autoBind).map((plugin) => localized(plugin.manifest.name));

  const change = async (next: typeof bound) => {
    setBusy(true);
    try {
      await setSessionPlugins(sessionId, next);
      onChanged(await getSessionInjections(sessionId));
    } catch (error) {
      toastError(t("session.bindFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="text-[13px]">{t("session.plugins")}</div>
      <p className="text-xs text-fg-muted">{blocked ?? t("session.pluginsHint")}</p>
      {provider && <p className="text-xs text-fg-muted">{t("session.workspaceProvidedBy", { name: pluginName(plugins, provider) })}</p>}
      {everywhere.length > 0 && <p className="text-xs text-fg-muted">{t("session.pluginsEverywhere", { names: joinList(everywhere) })}</p>}
      {ids.length === 0 && everywhere.length === 0 && <p className="text-xs text-fg-subtle">{t("session.noPlugins")}</p>}
      {ids.map((id) => {
        const info = plugins.find((plugin) => plugin.manifest.id === id);
        const binding = bound.find((p) => p.pluginId === id);
        const managed: string[] = binding?.projectIds ?? (session ? [session.projectId] : []);
        const remote = binding?.remoteProjects ?? [];
        return (
          <div key={id}>
            <Toggle
              label={t("session.bind", { name: pluginName(plugins, id) })}
              description={info ? (info.enabled ? undefined : t("session.pluginInactive", { status: pluginStatusLabel(info.status) })) : t("session.pluginMissing")}
              checked={bound.some((item) => item.pluginId === id)}
              disabled={busy || !!blocked}
              onChange={(on) => void change(toggleBinding(bound, id, on))}
            />
            {session && collaboration && binding && info?.manifest.contributes.coordinator && (
              <fieldset className="ml-5 mb-2">
                <legend className="text-xs text-fg-muted">{t("composer.managed")}</legend>
                {projects.filter((p) => p.kind !== "scratch").map((project) => (
                  <Toggle key={project.id} label={project.name} checked={managed.includes(project.id)}
                    description={project.id === session.projectId ? t("composer.primary") : undefined}
                    disabled={busy || !!blocked || project.id === session.projectId}
                    onChange={(on) => void change(manageProjects(bound, id, session.projectId,
                      on ? [...managed, project.id] : managed.filter((p) => p !== project.id)))}
                  />
                ))}
                {computers && projectGroups(computers, remote).map((computer) => {
                  const { peerId, name } = computer;
                  const note = computerNote(computer);
                  return (
                    <div key={peerId} role="group" aria-label={name}>
                      <p className="mt-1 text-xs text-fg-muted">{note ? `${name} · ${note}` : name}</p>
                      {computer.projects.map((project) => {
                        const checked = managesRemote(remote, peerId, project.id);
                        return (
                          <Toggle key={project.id} label={project.name} checked={checked} description={note ? undefined : projectNote(project)}
                            disabled={busy || !!blocked || (!checked && !!project.unavailable)}
                            onChange={(on) => void change(manageProjects(bound, id, session.projectId, managed,
                              toggleRemote(remote, { peerId, projectId: project.id }, on)))}
                          />
                        );
                      })}
                    </div>
                  );
                })}
              </fieldset>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 交接：换一个本机 Runtime，或换到其他电脑上的 Runtime 用镜像运行（协商到 remoteRun 时）。只在轮次之间可用。 */
export function SessionHandoff({ sessionId }: { sessionId: string }) {
  const t = useT();
  const slice = useApp((state) => state.sessions[sessionId]);
  const host = useApp((state) => sessionHost(state, sessionId));
  const peer = slice && currentPeer(slice);
  const current = useApp((state) => sessionRuntimeLabel(state, sessionId));
  const [busy, setBusy] = useState(false);
  const [enablePeer, setEnablePeer] = useState<string>();
  if (!slice?.session || !host) return null;
  const { runtimes, remoteRuntimes: remotes, peers, features: { remoteRun } } = host;
  const session = slice.session;
  const blocked = session.readOnly ? t("session.handoffReadOnly")
    : slice.activeTurnId || slice.sending ? t("session.handoffBusy") : undefined;
  const { local, remote } = handoffChoices(session, peer, runtimes, remotes, peers, remoteRun);
  const go = async (key: string) => {
    const choice = [...local, ...remote].find((item) => item.id === key);
    if (!choice) return;
    setEnablePeer(choice.enablePeer);
    if (choice.enablePeer) return;
    setBusy(true);
    await handoff(sessionId, choice.runtimeId, choice.remote);
    setBusy(false);
  };
  return (
    <div>
      <div className="flex items-center gap-2 text-[13px]">
        <span>{t("session.handoff")}</span>
        <span className="text-fg-muted">{t("session.handoffCurrent", { runtime: current, where: peer ? t("session.handoffRemote", { name: peerName(peer, peers, remotes) }) : host.name })}</span>
        <LocalMark {...(peer ? { peerId: peer } : { hostId: host.id })} />
      </div>
      <p className="text-xs text-fg-muted">{blocked ?? t("session.handoffHint")}</p>
      {!blocked && (
        <Picker
          title={t("session.handoffTo")}
          label={busy ? t("session.handoffRunning") : t("session.handoffPick")}
          value={undefined}
          options={local}
          {...(remoteRun ? { more: { title: t("composer.remoteGroup"), options: remote }, onOpen: () => void loadRemoteRuntimes(host.id) } : {})}
          onChange={(key) => void go(key)}
        />
      )}
      {!blocked && enablePeer && (
        <EnableMirror hostId={host.id} peerId={enablePeer} className="mt-1 rounded-md bg-sunken p-2.5" onEnabled={() => setEnablePeer(undefined)} />
      )}
    </div>
  );
}

export function SessionSettings({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  // 输入框的 /handoff 也会打开它。
  const open = useShell((state) => state.taskSettings);
  const setOpen = (taskSettings: boolean) => useShell.setState({ taskSettings });
  const [intro, setIntro] = useState(false);
  const [injections, setInjections] = useState<SessionInjections>();
  const [busy, setBusy] = useState(false);
  const plugins = useApp((state) => sessionHost(state, sessionId)?.features.plugins);

  useEffect(() => () => { useShell.setState({ taskSettings: false }); }, []);
  // 打开时和开关变化后重查注入量。
  useEffect(() => {
    if (!open) return;
    let live = true;
    getSessionInjections(sessionId).then(
      (value) => live && setInjections(value),
      (error) => live && toastError(t("session.injectionsFailed"), errorText(error)),
    );
    return () => {
      live = false;
    };
  }, [open, sessionId, t]);

  if (!session) return null;
  const unattended = session.unattended ?? false;
  const global = injections?.globalDelegationTools;

  const toggleUnattended = (enabled: boolean) => {
    if (enabled && !introSeen()) return setIntro(true);
    void setUnattended(sessionId, enabled);
  };
  const toggleTools = async (enabled: boolean) => {
    setBusy(true);
    try {
      setInjections(await setDelegationTools(sessionId, enabled));
    } catch (error) {
      toastError(t("session.toolsFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Tooltip content={t("session.title")} side="bottom">
        <Button variant="ghost" size="icon-sm" aria-label={t("session.title")} onClick={() => setOpen(true)}>
          <Settings2 />
        </Button>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup title={t("session.title")} description={session.title || t("common.unnamedSession")}>
          <div className="flex flex-col gap-3">
            <Toggle
              label={t("session.unattended")}
              description={t(session.readOnly ? "session.unattendedChild" : "session.unattendedDesc")}
              checked={unattended}
              disabled={session.readOnly}
              onChange={toggleUnattended}
            />
            <div className="flex items-center gap-2 text-[13px]">
              <span>{t("session.canDelegate")}</span>
              <span className="text-fg-muted">{t(session.canDelegate ? "session.canDelegateYes" : "session.canDelegateNo")}</span>
            </div>
            <Toggle
              label={t("session.toolsLabel")}
              description={t(!session.canDelegate || session.readOnly ? "session.toolsNoGrant"
                : global === false ? "session.toolsGlobalOff" : "session.toolsDesc")}
              checked={injections?.sessionDelegationTools ?? injections?.delegationToolsEnabled}
              disabled={busy || !session.canDelegate || session.readOnly}
              onChange={(enabled) => void toggleTools(enabled)}
            />
            <SessionHandoff sessionId={sessionId} />
            {plugins && <SessionPlugins sessionId={sessionId} onChanged={(value) => setInjections(value)} />}
            <Injections value={injections} />
          </div>
        </DialogPopup>
      </Dialog>
      <UnattendedIntro
        open={intro}
        onCancel={() => setIntro(false)}
        onConfirm={() => {
          localStorage.setItem(INTRO_KEY, "1");
          setIntro(false);
          void setUnattended(sessionId, true);
        }}
      />
    </>
  );
}
