// 跨机委派的配对与授权。只管理本机 daemon：配对目标机、开启向它委派（出站），
// 以及作为目标机时给来源机器的授权（入站）。两个方向都默认关闭，只在用户点击时修改。
import type { PeerAccess, PeerGrant, PeerTarget, Project } from "@tenonade/protocol";
import { Check, Copy, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { PairLinkForm } from "@/components/pair-link-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { ACCESS_LABEL, PEER_STATE_LABEL, peerProblem } from "@/lib/peers";
import { errorCode, errorText, forgetPeer, getPeerGrant, pairPeer, setPeerEnabled, setPeerGrant } from "@/state/actions";
import { isScratch, useApp } from "@/state/store";
import { Toggle } from "@/components/ui/toggle";

const ACCESS_DETAIL: Record<PeerAccess, string> = {
  "read-only": "只能查询可委派目标、项目匹配结果和自己派出的委派状态，不能在本机新建会话。",
  collaborate: "子会话最高为 auto，不允许 full-access 和无人值守，也不能派给 Pi。",
  full: "子会话可以使用 full-access，仍受发起会话自身权限的约束。",
};

const RISK = "完全档允许受托会话以 full-access 运行，可能读写本机同一系统用户的其他文件和凭据。"
  + "权限档位约束 Tenon 和 harness 的权限，不提供操作系统级隔离。";

const STATE_TONE: Partial<Record<PeerTarget["state"], string>> = {
  online: "text-status-success",
  offline: "text-status-error",
  error: "text-status-error",
  connecting: "text-status-running",
};

function CopyText({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code aria-label={label} className="selectable min-w-0 truncate rounded bg-sunken px-1.5 py-0.5 font-mono text-[11px]">{text}</code>
      <Button variant="ghost" size="icon-sm" aria-label={"复制" + label} onClick={() => {
        navigator.clipboard.writeText(text).then(() => setCopied(true), () => toastError("复制失败"));
      }}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

function ProjectGrants({ grant, projects, onChange }: {
  grant: PeerGrant; projects: Project[]; onChange(projectId: string, access: PeerAccess | undefined): void;
}) {
  if (!projects.length) return null;
  return (
    <div className="mt-2">
      <div className="mb-1 text-xs text-fg-muted">按项目调低（不能高于机器档）</div>
      <div className="flex flex-col gap-1">
        {projects.map((project) => {
          const current = grant.projectOverrides.find((item) => item.projectId === project.id)?.access;
          return (
            <label key={project.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
              <select
                aria-label={`${project.name} 的授权`}
                className="h-6 rounded-md border border-line bg-raised px-1 text-xs"
                value={current ?? ""}
                onChange={(event) => onChange(project.id, (event.target.value || undefined) as PeerAccess | undefined)}
              >
                <option value="">跟随机器档</option>
                <option value="collaborate">协作</option>
                <option value="read-only">只读</option>
              </select>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function PeerRow({ peer }: { peer: PeerTarget }) {
  const projects = useApp((state) => state.projects).filter((project) => !isScratch(project));
  // undefined 读取中，null 表示这台机器没有向本机配对过，不是来源。
  const [grant, setGrant] = useState<PeerGrant | null>();
  const [confirm, setConfirm] = useState<"enable" | "forget">();
  const [outboundError, setOutboundError] = useState("");

  // 授权变化也会推送 PeerUpdated，随之重新读取。
  useEffect(() => {
    let active = true;
    getPeerGrant(peer.peerId).then((next) => { if (active) setGrant(next); },
      (error) => { if (active) toastError("读取授权失败", errorText(error)); });
    return () => { active = false; };
  }, [peer]);

  async function outbound(enabled: boolean) {
    setOutboundError("");
    try {
      await setPeerEnabled(peer.peerId, enabled);
    } catch (error) {
      setOutboundError(errorCode(error) === "NotFound"
        ? "这台机器只向本机发起过配对。要向它委派，请在它那里生成邀请，粘贴到上方完成配对。"
        : errorText(error));
    }
  }

  async function change(update: Parameters<typeof setPeerGrant>[1]) {
    try {
      setGrant(await setPeerGrant(peer.peerId, update));
    } catch (error) {
      toastError("修改授权失败", errorText(error));
    }
  }

  function override(projectId: string, access: PeerAccess | undefined) {
    if (!grant) return;
    const others = grant.projectOverrides.filter((item) => item.projectId !== projectId);
    void change({ projectOverrides: access ? [...others, { projectId, access }] : others });
  }

  async function forget() {
    try {
      await forgetPeer(peer.peerId);
    } catch (error) {
      toastError("忘记失败", errorText(error));
    }
  }

  const problem = peer.outboundEnabled ? peerProblem(peer) : undefined;
  return (
    <li aria-label={`机器 ${peer.name}`} className="rounded-lg border border-line p-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-medium">{peer.name}</span>
        <span className="min-w-0 truncate text-xs text-fg-subtle">{peer.deviceId}</span>
        {peer.outboundEnabled && <Pill className={STATE_TONE[peer.state]}>{PEER_STATE_LABEL[peer.state]}</Pill>}
        <Button className="ml-auto" size="sm" variant="ghost" onClick={() => setConfirm("forget")}>忘记</Button>
      </div>
      <CopyText label={`${peer.name} 的公钥`} text={peer.peerId} />

      <Toggle
        label="向此机器委派"
        description="开启后，本机会话可以把任务派到这台机器执行。对方还需要在它的设置里授权本机。"
        checked={peer.outboundEnabled}
        onChange={(enabled) => void outbound(enabled)}
      />
      {(problem || outboundError) && (
        <p role="alert" className="ml-6 text-xs text-status-error">{outboundError || problem}</p>
      )}

      {grant && (
        <div className="mt-2 border-t border-line-subtle pt-2">
          <Toggle
            label="允许这台机器向本机委派"
            description={grant.enabled ? "关闭即撤销授权，已有任务按剩余授权核对。" : "首次开启默认完全档，可以随后调低。"}
            checked={grant.enabled}
            onChange={(enabled) => (enabled ? setConfirm("enable") : void change({ enabled: false }))}
          />
          {grant.enabled && (
            <div className="ml-6">
              <div role="radiogroup" aria-label="机器档" className="flex flex-col gap-1">
                {(["read-only", "collaborate", "full"] as const).map((access) => (
                  <label key={access} className="flex items-start gap-2 text-xs">
                    <input
                      type="radio" name={`access-${peer.peerId}`} className="mt-0.5 accent-accent"
                      aria-label={ACCESS_LABEL[access]} checked={grant.access === access}
                      onChange={() => void change({ access })}
                    />
                    <span><span className="text-[13px]">{ACCESS_LABEL[access]}</span>
                      <span className="block text-fg-muted">{ACCESS_DETAIL[access]}</span></span>
                  </label>
                ))}
              </div>
              {grant.access === "full" && (
                <p className="mt-2 flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
                  <ShieldAlert className="mt-px size-3.5 shrink-0" />{RISK}
                </p>
              )}
              <ProjectGrants grant={grant} projects={projects} onChange={override} />
            </div>
          )}
        </div>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "enable" && grant ? (
          <DialogPopup title={`允许 ${peer.name} 向本机委派`} description={`将使用${ACCESS_LABEL[grant.access]}档。${ACCESS_DETAIL[grant.access]}`}>
            {grant.access === "full" && (
              <p className="mb-3 flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
                <ShieldAlert className="mt-px size-3.5 shrink-0" />{RISK}
              </p>
            )}
            <p className="mb-3 text-xs text-fg-muted">任何一档都不能管理本机的设备、授权、服务和密钥，也不能经本机转派到其他机器。</p>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void change({ enabled: true }); }}>
                允许委派
              </Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup
            title={`忘记 ${peer.name}`}
            description="移除本机对这台机器的配对登记、出站开关和入站授权。对方保留它自己的记录。如需同时撤销它在本机的用户配对，运行 tenon clients revoke。"
          >
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void forget(); }}>忘记</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </li>
  );
}

export function PeerPanel() {
  const local = useApp((state) => state.host === null);
  const open = useApp((state) => state.connection.status === "open");
  const supported = useApp((state) => state.features.peerBinding);
  const identity = useApp((state) => state.peerIdentity);
  const peers = useApp((state) => state.peers);
  const [paired, setPaired] = useState("");

  if (!local) return <p className="text-xs text-fg-muted">配对和授权只能在本机管理。切换到“本机”，或在那台主机上用桌面端或 tenon peer 命令设置。</p>;
  if (!open) return <p className="text-xs text-fg-muted">连上本机 daemon 后可用。</p>;
  if (!supported) {
    return <p role="alert" className="text-xs text-status-error">本机 daemon 版本过旧，不支持跨机委派。请升级 daemon 后重新连接。</p>;
  }

  async function pair(link: string) {
    setPaired("");
    try {
      const peer = await pairPeer(link);
      setPaired(`已配对 ${peer.name}。需要时再开启“向此机器委派”。`);
    } catch (error) {
      return errorText(error);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {identity && (
        <div className="text-xs">
          <div className="text-fg-muted">本机身份：{identity.name} · {identity.deviceId}</div>
          <CopyText label="本机公钥" text={identity.peerId} />
        </div>
      )}
      <div>
        <div className="mb-1 text-xs text-fg-muted">
          配对目标机：在目标机开启局域网监听后运行 tenon pair，或在它的桌面端生成配对链接，粘贴到这里。配对不会打开任何开关。
        </div>
        <PairLinkForm label="目标机邀请" placeholder="粘贴目标机的一次性邀请" submitLabel="配对" onSubmit={pair} />
        {paired && <p role="status" className="mt-1 text-xs text-status-success">{paired}</p>}
      </div>
      {peers.length ? (
        <ul aria-label="已配对的机器" className="flex flex-col gap-2">
          {peers.map((peer) => <PeerRow key={peer.peerId} peer={peer} />)}
        </ul>
      ) : (
        <p className="text-xs text-fg-subtle">还没有配对的机器。</p>
      )}
    </div>
  );
}
