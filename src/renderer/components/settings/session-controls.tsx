// 任务设置弹窗和总管设置页共用的部分：自动放行、交办工具、换助手、插件绑定和附加内容明细。
import type { SessionInjections } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { LocalMark } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { joinList, localized, useT } from "@/i18n";
import { bindableIds, bindingBlocked, pluginStatusLabel, toggleBinding } from "@/lib/plugins";
import { handoffChoices, peerName, type RuntimeChoice } from "@/lib/remote";
import {
  errorText, getSessionInjections, handoff, loadRemoteRuntimes, setDelegationTools, setSessionPlugins, setUnattended,
} from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { sessionHost, pluginName, sessionRuntimeLabel, useApp, type AppState } from "@/state/store";
import { Picker } from "../composer";
import { EnableMirror } from "../composer/enable-mirror";
import { EnableRemote } from "../composer/enable-remote";

const INTRO_KEY = "tenon:unattended-intro-seen";

/** 说明只在本机看过一次，记在客户端本地。 */
const introSeen = () => localStorage.getItem(INTRO_KEY) === "1";

function UnattendedIntro({ open, onConfirm, onCancel }: { open: boolean; onConfirm(): void; onCancel(): void }) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogPopup title={t("session.introTitle")}>
        <ul className="list-disc space-y-1 pl-5 text-ui">
          <li>{t("session.introAll")}</li>
          <li>{t("session.introMode")}</li>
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

export function Injections({ value }: { value: SessionInjections | undefined }) {
  const t = useT();
  if (!value) return <p className="text-meta text-fg-muted">{t("session.injectionsLoading")}</p>;
  return (
    <div className="text-meta text-fg-muted">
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

/** 自动放行的开关和首次开启前的说明。说明是另一个弹窗，由调用方放在自己的弹窗外面。 */
export function useUnattended(sessionId: string) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const [intro, setIntro] = useState(false);
  return {
    toggle: (
      <Toggle
        label={t("session.unattended")}
        description={t(session?.readOnly ? "session.unattendedChild" : "session.unattendedDesc")}
        checked={session?.unattended ?? false}
        disabled={session?.readOnly}
        onChange={(enabled) => {
          if (enabled && !introSeen()) setIntro(true);
          else void setUnattended(sessionId, enabled);
        }}
      />
    ),
    intro: (
      <UnattendedIntro
        open={intro}
        onCancel={() => setIntro(false)}
        onConfirm={() => {
          localStorage.setItem(INTRO_KEY, "1");
          setIntro(false);
          void setUnattended(sessionId, true);
        }}
      />
    ),
  };
}

/** 显示期间的附加内容明细。打开时和总管的设置变化后重查，其余由改动方写回。 */
export function useInjections(sessionId: string, open: boolean) {
  const t = useT();
  const [injections, setInjections] = useState<SessionInjections>();
  useEffect(() => {
    if (!open) return;
    let live = true;
    const load = () => getSessionInjections(sessionId).then(
      (value) => live && setInjections(value),
      (error) => live && toastError(t("session.injectionsFailed"), errorText(error)),
    );
    void load();
    const settings = (state: AppState) => state.sessions[sessionId]?.session?.superAgentSettings;
    const stop = useApp.subscribe((state, before) => {
      if (settings(state) !== settings(before)) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [open, sessionId, t]);
  return [injections, setInjections] as const;
}

/** 交办工具的开关。blocked 是现在不能改的原因。 */
export function DelegationTools({ sessionId, injections, blocked, onChanged }: {
  sessionId: string; injections: SessionInjections | undefined; blocked?: string; onChanged(injections: SessionInjections): void;
}) {
  const t = useT();
  const allowed = useApp((state) => {
    const session = state.sessions[sessionId]?.session;
    return !!session?.canDelegate && !session.readOnly;
  });
  const [busy, setBusy] = useState(false);
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      onChanged(await setDelegationTools(sessionId, enabled));
    } catch (error) {
      toastError(t("session.toolsFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Toggle
      label={t("session.toolsLabel")}
      description={!allowed ? t("session.toolsNoGrant") : blocked
        ?? t(injections?.globalDelegationTools === false ? "session.toolsGlobalOff" : "session.toolsDesc")}
      checked={injections?.sessionDelegationTools ?? injections?.delegationToolsEnabled}
      disabled={busy || !allowed || !!blocked}
      onChange={(enabled) => void toggle(enabled)}
    />
  );
}

/** 任务绑定的插件和修改入口，只在轮次之间可改。每次都整份替换，同时显示几处时共用一个，免得互相覆盖。 */
export function usePluginBindings(sessionId: string, onChanged: (injections: SessionInjections) => void) {
  const t = useT();
  const bound = useApp((state) => state.sessions[sessionId]?.session?.plugins) ?? [];
  const blocked = useApp((state) => bindingBlocked(state.sessions[sessionId]));
  const [busy, setBusy] = useState(false);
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
  return { bound, blocked, disabled: busy || !!blocked, change };
}

export type PluginBindings = ReturnType<typeof usePluginBindings>;

/** 绑定插件的开关。总管插件只在新建总管时绑定，这里不列。 */
export function SessionPlugins({ sessionId, bindings: { bound, blocked, disabled, change } }: { sessionId: string; bindings: PluginBindings }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const plugins = useApp((state) => sessionHost(state, sessionId)?.plugins) ?? [];
  const ids = bindableIds(plugins, bound).filter((id) => !plugins.find((p) => p.manifest.id === id)?.manifest.contributes.coordinator);
  const provider = session?.remote?.workspaceProvider;
  const everywhere = plugins.filter((plugin) => plugin.enabled && plugin.autoBind).map((plugin) => localized(plugin.manifest.name));

  return (
    <div>
      <p className="text-meta text-fg-muted">{blocked ?? t("session.pluginsHint")}</p>
      {provider && <p className="text-meta text-fg-muted">{t("session.workspaceProvidedBy", { name: pluginName(plugins, provider) })}</p>}
      {everywhere.length > 0 && <p className="text-meta text-fg-muted">{t("session.pluginsEverywhere", { names: joinList(everywhere) })}</p>}
      {ids.length === 0 && everywhere.length === 0 && <p className="text-meta text-fg-subtle">{t("session.noPlugins")}</p>}
      {ids.map((id) => {
        const info = plugins.find((plugin) => plugin.manifest.id === id);
        return (
          <Toggle
            key={id}
            label={t("session.bind", { name: pluginName(plugins, id) })}
            description={info ? (info.enabled ? undefined : t("session.pluginInactive", { status: pluginStatusLabel(info.status) })) : t("session.pluginMissing")}
            checked={bound.some((item) => item.pluginId === id)}
            disabled={disabled}
            onChange={(on) => void change(toggleBinding(bound, id, on))}
          />
        );
      })}
    </div>
  );
}

/** 给总管或话题换助手，留在原对话：换一个本机 Runtime，或换到其他电脑上的 Runtime（协商到 remoteRun 时）。只在轮次之间可用。 */
export function SessionHandoff({ sessionId }: { sessionId: string }) {
  const t = useT();
  const slice = useApp((state) => state.sessions[sessionId]);
  const host = useApp((state) => sessionHost(state, sessionId));
  const peer = slice && currentPeer(slice);
  const current = useApp((state) => sessionRuntimeLabel(state, sessionId));
  const [busy, setBusy] = useState(false);
  const [enabling, setEnabling] = useState<RuntimeChoice>();
  if (!slice?.session || !host) return null;
  const { runtimes, remoteRuntimes: remotes, peers, features: { remoteRun } } = host;
  const session = slice.session;
  const blocked = session.readOnly ? t("session.handoffReadOnly")
    : slice.activeTurnId || slice.sending ? t("session.handoffBusy") : undefined;
  const { local, remote, mirror } = handoffChoices(session, runtimes, remotes, peers, remoteRun);
  const go = async (choice: RuntimeChoice) => {
    setEnabling(undefined);
    setBusy(true);
    await handoff(sessionId, choice.runtimeId, choice.remote);
    setBusy(false);
  };
  const pick = (key: string) => {
    const choice = [...local, ...remote, ...mirror].find((item) => item.id === key);
    if (choice?.needsEnable || choice?.enablePeer) setEnabling(choice);
    else if (choice) void go(choice);
  };
  return (
    <div>
      <div className="flex items-center gap-2 text-ui">
        <span>{t("session.handoff")}</span>
        <span className="text-fg-muted">{t("session.handoffCurrent", { runtime: current, where: peer ? t(session.remote?.workspaceProvider ? "session.handoffMirror" : "session.handoffRemote", { name: peerName(peer, peers, remotes) }) : host.name })}</span>
        <LocalMark {...(peer ? { peerId: peer } : { hostId: host.id })} />
      </div>
      <p className="text-meta text-fg-muted">{blocked ?? t("session.handoffHint")}</p>
      {!blocked && (
        <Picker
          title={t("session.handoffTo")}
          label={busy ? t("session.handoffRunning") : t("session.handoffPick")}
          value={undefined}
          options={local}
          {...(remoteRun ? { more: [{ title: t("composer.remoteGroup"), options: remote }, { title: t("composer.mirrorGroup"), options: mirror }], onOpen: () => void loadRemoteRuntimes(host.id) } : {})}
          onChange={pick}
        />
      )}
      {!blocked && enabling?.enablePeer && (
        <EnableMirror hostId={host.id} peerId={enabling.enablePeer} className="mt-1 rounded-md bg-sunken p-2.5" onEnabled={() => setEnabling(undefined)} />
      )}
      {!blocked && enabling?.needsEnable && (
        <EnableRemote hostId={host.id} choice={enabling} className="mt-1 rounded-md bg-sunken p-2.5" onEnabled={() => void go(enabling)} />
      )}
    </div>
  );
}
