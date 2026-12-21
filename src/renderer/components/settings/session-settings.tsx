// 会话设置：无人值守开关（首次开启先看说明）、委派授权（只读）、委派工具注入、交接、插件绑定与代批，以及当前注入量。
import type { SessionInjections } from "@tenonade/protocol";
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { bindingBlocked, PLUGIN_STATUS_LABEL, setAutoApprove, toggleBinding } from "@/lib/plugins";
import { handoffChoices, peerName } from "@/lib/remote";
import {
  errorText, getSessionInjections, handoff, loadRemoteRuntimes, setDelegationTools, setSessionPlugins, setUnattended,
} from "@/state/actions";
import { currentPeer } from "@/state/session-reducer";
import { pluginName, sessionRuntimeLabel, useApp } from "@/state/store";
import { Picker } from "../composer";
import { Toggle } from "@/components/ui/toggle";

const INTRO_KEY = "tenon:unattended-intro-seen";

/** 说明只在本机看过一次，记在客户端本地。 */
const introSeen = () => localStorage.getItem(INTRO_KEY) === "1";

export function UnattendedIntro({ open, onConfirm, onCancel }: { open: boolean; onConfirm(): void; onCancel(): void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogPopup title="开启无人值守？">
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          <li>本会话的所有审批都会自动通过，不分轻重。</li>
          <li>从本会话派出的下级会话自动继承无人值守。</li>
          <li>“总是允许”类审批和提问（包括 MCP 表单和网址确认）仍会等你处理。</li>
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onCancel}>取消</Button>
          <Button variant="primary" onClick={onConfirm}>开启</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Injections({ value }: { value: SessionInjections | undefined }) {
  if (!value) return <p className="text-xs text-fg-muted">正在读取注入量…</p>;
  return (
    <div className="text-xs text-fg-muted">
      <p>当前注入约 <span className="text-fg tabular-nums">{value.totalEstimatedTokens}</span> tokens（估算）</p>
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

const AUTO_APPROVE = "默认关闭。打开后，本会话派出的子会话有审批时，由插件唤醒本会话判断，只能允许一次或交给你；"
  + "你随时可以抢先作答，提问和表单始终等你处理。";

/** 绑定插件和代批开关，只在轮次之间可改。新绑定的代批默认关闭。 */
export function SessionPlugins({ sessionId, onChanged }: { sessionId: string; onChanged(injections: SessionInjections): void }) {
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
      toastError("修改插件绑定失败", errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="text-[13px]">插件</div>
      <p className="text-xs text-fg-muted">{blocked ?? "绑定后下一轮开始注入插件的工具和说明。"}</p>
      {ids.length === 0 && <p className="text-xs text-fg-subtle">还没有安装插件，可在设置里安装。</p>}
      {ids.map((id) => {
        const info = plugins.find((plugin) => plugin.manifest.id === id);
        const binding = bound.find((item) => item.pluginId === id);
        return (
          <div key={id}>
            <Toggle
              label={`绑定 ${pluginName(plugins, id)}`}
              description={info ? (info.enabled ? undefined : `插件${PLUGIN_STATUS_LABEL[info.status]}，启用后才会注入。`) : "本机没有安装这个插件。"}
              checked={!!binding}
              disabled={busy || !!blocked}
              onChange={(on) => void change(toggleBinding(bound, id, on))}
            />
            {binding && info?.manifest.contributes.approvalReview && (
              <div className="ml-6">
                <Toggle
                  label="代批"
                  description={AUTO_APPROVE}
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
  const blocked = session.readOnly ? "只读会话不能交接"
    : slice.activeTurnId || slice.sending ? "这一轮结束后才能交接" : undefined;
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
        <span>交接</span>
        <span className="text-fg-muted">当前 {current} · {peer ? `在 ${peerName(peer, peers, remotes)} 上运行（镜像）` : "本机"}</span>
      </div>
      <p className="text-xs text-fg-muted">{blocked ?? "换一个 Runtime 继续这个会话，历史留在本机。"}</p>
      {!blocked && (
        <Picker
          title="交接到"
          label={busy ? "交接中…" : "选择目标"}
          value={undefined}
          options={local}
          {...(remoteRun ? { more: { title: "其他电脑上的 Runtime · 镜像", options: remote }, onOpen: () => void loadRemoteRuntimes() } : {})}
          onChange={(key) => void go(key)}
        />
      )}
    </div>
  );
}

export function SessionSettings({ sessionId }: { sessionId: string }) {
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
      (error) => live && toastError("读取注入量失败", errorText(error)),
    );
    return () => {
      live = false;
    };
  }, [open, sessionId]);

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
      toastError("修改委派工具注入失败", errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Tooltip content="会话设置" side="bottom">
        <Button variant="ghost" size="icon-sm" aria-label="会话设置" className="no-drag ml-auto" onClick={() => setOpen(true)}>
          <Settings2 />
        </Button>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup title="会话设置" description={session.title || "未命名会话"}>
          <div className="flex flex-col gap-3">
            <Toggle
              label="无人值守"
              description={session.readOnly ? "只读子会话跟随所属会话。" : "开启后本会话的审批自动通过；“总是允许”和提问仍等你处理。"}
              checked={unattended}
              disabled={session.readOnly}
              onChange={toggleUnattended}
            />
            <div className="flex items-center gap-2 text-[13px]">
              <span>能否继续委派</span>
              <span className="text-fg-muted">{session.canDelegate ? "可以" : "不可以"}</span>
            </div>
            <Toggle
              label="委派工具注入"
              description={!session.canDelegate || session.readOnly ? "这个会话没有委派授权，不注入委派工具。"
                : global === false ? "全局总开关已关闭，本设置暂不生效。" : "关闭后不再注入委派工具，下一轮开始生效。"}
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
