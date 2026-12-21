// 会话设置：无人值守开关（首次开启先看说明）、委派授权（只读）、委派工具注入、交接、插件绑定与代批，以及当前注入量。
import type { SessionInjections } from "@tenonade/protocol";
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { bindingBlocked, pluginStatusLabel, setAutoApprove, toggleBinding } from "@/lib/plugins";
import { handoffChoices, peerName } from "@/lib/remote";
import {
  errorText, getSessionInjections, handoff, loadRemoteRuntimes, setDelegationTools, setSessionPlugins, setUnattended,
} from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { pluginName, sessionRuntimeLabel, useApp } from "@/state/store";
import { Picker } from "../composer";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";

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

/** 绑定插件和代批开关，只在轮次之间可改。新绑定的代批默认关闭。 */
export function SessionPlugins({ sessionId, onChanged }: { sessionId: string; onChanged(injections: SessionInjections): void }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const blocked = useApp((state) => bindingBlocked(state.sessions[sessionId]));
  const plugins = useApp((state) => state.plugins);
  const [busy, setBusy] = useState(false);
  const bound = session?.plugins ?? [];
  // 已绑定但本机列表里没有的插件也列出来，方便解绑。
  const ids = [...new Set([...plugins.map((plugin) => plugin.manifest.id), ...bound.map((item) => item.pluginId)])];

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
      {ids.length === 0 && <p className="text-xs text-fg-subtle">{t("session.noPlugins")}</p>}
      {ids.map((id) => {
        const info = plugins.find((plugin) => plugin.manifest.id === id);
        const binding = bound.find((item) => item.pluginId === id);
        return (
          <div key={id}>
            <Toggle
              label={t("session.bind", { name: pluginName(plugins, id) })}
              description={info ? (info.enabled ? undefined : t("session.pluginInactive", { status: pluginStatusLabel(info.status) })) : t("session.pluginMissing")}
              checked={!!binding}
              disabled={busy || !!blocked}
              onChange={(on) => void change(toggleBinding(bound, id, on))}
            />
            {binding && info?.manifest.contributes.approvalReview && (
              <div className="ml-6">
                <Toggle
                  label={t("session.autoApproveLabel")}
                  description={t("session.autoApprove")}
                  checked={binding.autoApprove}
                  disabled={busy || !!blocked}
                  onChange={(on) => void change(setAutoApprove(bound, id, on))}
                />
              </div>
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
  const runtimes = useApp((state) => state.runtimes);
  const remotes = useApp((state) => state.remoteRuntimes);
  const peers = useApp((state) => state.peers);
  const remoteRun = useApp((state) => state.features.remoteRun);
  const peer = slice && currentPeer(slice);
  const current = useApp((state) => sessionRuntimeLabel(state, slice?.session?.runtimeId, peer));
  const [busy, setBusy] = useState(false);
  if (!slice?.session) return null;
  const session = slice.session;
  const blocked = session.readOnly ? t("session.handoffReadOnly")
    : slice.activeTurnId || slice.sending ? t("session.handoffBusy") : undefined;
  const { local, remote } = handoffChoices(session, peer, runtimes, remotes, peers, remoteRun);
  const go = async (key: string) => {
    const choice = [...local, ...remote].find((item) => item.id === key);
    if (!choice) return;
    setBusy(true);
    await handoff(sessionId, choice.runtimeId, choice.remote);
    setBusy(false);
  };
  return (
    <div>
      <div className="flex items-center gap-2 text-[13px]">
        <span>{t("session.handoff")}</span>
        <span className="text-fg-muted">{t("session.handoffCurrent", { runtime: current, where: peer ? t("session.handoffRemote", { name: peerName(peer, peers, remotes) }) : t("common.localHost") })}</span>
      </div>
      <p className="text-xs text-fg-muted">{blocked ?? t("session.handoffHint")}</p>
      {!blocked && (
        <Picker
          title={t("session.handoffTo")}
          label={busy ? t("session.handoffRunning") : t("session.handoffPick")}
          value={undefined}
          options={local}
          {...(remoteRun ? { more: { title: t("composer.remoteGroup"), options: remote }, onOpen: () => void loadRemoteRuntimes() } : {})}
          onChange={(key) => void go(key)}
        />
      )}
    </div>
  );
}

export function SessionSettings({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const [open, setOpen] = useState(false);
  const [intro, setIntro] = useState(false);
  const [injections, setInjections] = useState<SessionInjections>();
  const [busy, setBusy] = useState(false);
  const plugins = useApp((state) => state.features.plugins);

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
        <Button variant="ghost" size="icon-sm" aria-label={t("session.title")} className="no-drag ml-auto" onClick={() => setOpen(true)}>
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
