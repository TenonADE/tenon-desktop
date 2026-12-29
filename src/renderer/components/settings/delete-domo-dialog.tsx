// Domo 设置页底部的永久删除危险区与方案 2 二次确认弹窗。
import type { Session } from "@tenonade/protocol";
import { WarningIcon } from "@/components/ui/icons.gen";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { DomoAvatar } from "@/components/domo-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { deleteSession, errorText } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { hostPeerId, titleOf, useApp, useSessionAvatar, useSlice, type AppState, type HostState } from "@/state/store";

export interface DomoDeleteImpact {
  topics: number;
  localTasks: number;
  remoteTasks: number;
  runningCount: number;
}

/** 拉取指定电脑的全部会话（含已归档与因上级归档而隐藏的下级），供删除确认框统计使用。 */
export async function loadHostSessionsWithArchived(hostId: string, signal?: AbortSignal): Promise<Session[]> {
  const client = clientFor(hostId);
  if (!client.features.sessionManagement) return [];
  const { sessions } = await client.request({ type: "ListSessions", includeArchived: true }, undefined, signal);
  return sessions;
}

/** 统计删除某个 Domo 的本机级联范围（含已归档）、跨机任务数与进行中对话/后台命令数。 */
export function domoDeleteImpact(state: AppState, domoId: string, extraSessions: readonly Session[] = []): DomoDeleteImpact {
  const domo = state.sessions[domoId];
  if (!domo) return { topics: 0, localTasks: 0, remoteTasks: 0, runningCount: 0 };
  const { hostId } = domo;
  const host = state.hosts[hostId];

  // 按会话 ID 去重合并同机内存会话与已归档列表，优先保留内存里更新的会话对象。
  const byId = new Map<string, Session>();
  for (const slice of Object.values(state.sessions)) {
    if (slice.hostId === hostId && slice.session) byId.set(slice.id, slice.session);
  }
  for (const session of extraSessions) {
    if (!byId.has(session.id)) byId.set(session.id, session);
  }

  const parentOf = (session: Session) =>
    session.parentSessionId
    ?? session.topicOf
    ?? (session.delegatedFrom?.peerId ? undefined : session.delegatedFrom?.sessionId);

  // 递归收集同机下属会话：Domo 主对话、话题、本机委派任务（含置顶和已归档）与原生子 Agent，不含 fork 出的独立对话。
  const localIds = new Set<string>([domoId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const session of byId.values()) {
      if (localIds.has(session.id)) continue;
      const parentId = parentOf(session);
      if (parentId && localIds.has(parentId)) {
        localIds.add(session.id);
        grew = true;
      }
    }
  }

  const isArchived = (session: Session): boolean => {
    if (session.archived) return true;
    const parentId = parentOf(session);
    const parent = parentId ? byId.get(parentId) : undefined;
    return !!parent && isArchived(parent);
  };

  let topics = 0;
  let localTasks = 0;
  let runningCount = 0;
  const remoteChildIds = new Set<string>();
  const remoteKeys = new Set<string>();

  for (const id of localIds) {
    const session = byId.get(id);
    if (!session) continue;
    if (session.topicOf === domoId) topics++;
    else if (id !== domoId && session.kind !== "subagent") localTasks++;

    const slice = state.sessions[id]?.hostId === hostId ? state.sessions[id] : undefined;
    // 已归档会话不计入进行中数量。
    if (session.kind !== "subagent" && !isArchived(session)) {
      const running = slice?.activeTurnId !== undefined || !!slice?.sending || host?.relayActivities?.[id]?.status === "running";
      if (running) runningCount++;
      const backgroundCount = session.backgroundTasks?.length ?? (session.background ? 1 : 0);
      runningCount += backgroundCount;
    }

    if (slice) {
      for (const item of slice.items) {
        if (item.type !== "delegation" || !item.delegation.targetPeerId) continue;
        const { targetPeerId, childSessionId, id: delegationId } = item.delegation;
        if (childSessionId) remoteChildIds.add(childSessionId);
        remoteKeys.add(`${targetPeerId}:${childSessionId ?? delegationId}`);
      }
    }
  }

  // 补充统计目标电脑上已加载、但发起方尚未加载历史快照的跨机派出任务。
  const domoPeerId = hostPeerId(state, hostId);
  if (domoPeerId) {
    for (const slice of Object.values(state.sessions)) {
      const session = slice.session;
      if (!session || slice.hostId === hostId || session.kind === "subagent") continue;
      if (session.delegatedFrom?.peerId === domoPeerId && localIds.has(session.delegatedFrom.sessionId)) {
        if (!remoteChildIds.has(session.id)) {
          remoteChildIds.add(session.id);
          remoteKeys.add(`remote:${session.id}`);
        }
      }
    }
  }

  return { topics, localTasks, remoteTasks: remoteKeys.size, runningCount };
}

function DeleteDomoDialog({ id, host, name, open, onOpenChange }: {
  id: string;
  host: HostState;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const avatar = useSessionAvatar(id);
  const [extraSessions, setExtraSessions] = useState<Session[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  // 打开确认弹窗时按需拉取含已归档会话的完整列表，避免漏算已归档话题或本机任务。
  useEffect(() => {
    if (!open || host.connection.status !== "open" || !host.features.sessionManagement) return;
    const controller = new AbortController();
    void loadHostSessionsWithArchived(host.id, controller.signal)
      .then((sessions) => { if (!controller.signal.aborted) setExtraSessions(sessions); })
      .catch(() => {});
    return () => controller.abort();
  }, [open, host.id, host.connection.status, host.features.sessionManagement]);

  const impact = useApp(useShallow((state) => domoDeleteImpact(state, id, extraSessions)));

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    if (!next) {
      setConfirmed(false);
      setExtraSessions([]);
    }
    onOpenChange(next);
  };

  const statsText = impact.topics > 0 && impact.localTasks > 0
    ? t("agent.deleteStatsBoth", { topics: impact.topics, tasks: impact.localTasks })
    : impact.topics > 0
      ? t("agent.deleteStatsTopics", { topics: impact.topics })
      : impact.localTasks > 0
        ? t("agent.deleteStatsTasks", { tasks: impact.localTasks })
        : t("agent.deleteStatsNone");

  const removeItemsText = impact.topics > 0 && impact.localTasks > 0
    ? t("agent.deleteRemoveBoth", { topics: impact.topics, tasks: impact.localTasks })
    : impact.topics > 0
      ? t("agent.deleteRemoveTopics", { topics: impact.topics })
      : impact.localTasks > 0
        ? t("agent.deleteRemoveTasks", { tasks: impact.localTasks })
        : undefined;

  const confirmDelete = async () => {
    if (!confirmed || busy) return;
    setBusy(true);
    try {
      await deleteSession(id);
      setConfirmed(false);
      onOpenChange(false);
    } catch (error) {
      toastError(t("agent.deleteFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup title={t("agent.deleteTitle")} description={t("agent.deleteConfirmSubtitle")} className="w-[min(500px,calc(100vw-48px))]">
        <div className="space-y-3">
          {/* Domo 身份条 */}
          <div className="flex items-center gap-3 rounded-lg bg-sunken px-3 py-2.5">
            <DomoAvatar {...avatar} id={id} mood="idle" size="36px" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-ui font-medium text-fg">{name}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-fg-muted">
                <span className="inline-flex min-w-0 items-center gap-1">
                  <HostIcon hostId={host.id} className="size-3.5 shrink-0" />
                  <span className="truncate">{host.name}</span>
                  <LocalMark hostId={host.id} />
                </span>
                <span aria-hidden>·</span>
                <span>{statsText}</span>
              </div>
            </div>
          </div>

          {/* 进行中提示条 */}
          {impact.runningCount > 0 && (
            <div role="status" className="flex items-start gap-2 rounded-lg bg-status-waiting-surface px-3 py-2.5 text-meta text-status-waiting">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              <span>{t("agent.deleteRunningNotice", { count: impact.runningCount })}</span>
            </div>
          )}

          {/* 红 / 灰两块对照 */}
          <div className="space-y-2">
            <div className="rounded-lg bg-status-error-surface px-3 py-2.5 text-meta">
              <div className="font-medium text-status-error">{t("agent.deleteWillRemove")}</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-fg">
                <li>{t("agent.deleteRemoveCore")}</li>
                {removeItemsText && <li>{removeItemsText}</li>}
              </ul>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2.5 text-meta">
              <div className="font-medium text-fg-muted">{t("agent.deleteWillKeep")}</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-fg-muted">
                <li>{t("agent.deleteKeepNative")}</li>
                <li>
                  {impact.remoteTasks > 0
                    ? t("agent.deleteKeepCodeAndRemote", { count: impact.remoteTasks })
                    : t("agent.deleteKeepCode")}
                </li>
              </ul>
            </div>
          </div>

          {/* 必选复选框 */}
          <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-ui text-fg select-none">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-link"
            />
            <span className="min-w-0 leading-snug">{t("agent.deleteAck", { name })}</span>
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <DialogClose render={<Button variant="ghost" disabled={busy} />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={!confirmed || busy} onClick={() => void confirmDelete()}>
            {busy ? t("agent.deleting") : t("agent.deleteAction")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** Domo 设置页底部的红色危险操作区。 */
export function DeleteDomoSection({ id, host, online }: { id: string; host: HostState; online: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const name = useSlice(id, (slice) => titleOf(slice.session)) || t("common.unnamedSession");
  const supported = host.features.sessionDeletion;
  const disabled = !online || !supported;
  const disabledReason = !online ? t("agent.deleteOffline") : !supported ? t("agent.deleteOutdated") : undefined;

  return (
    <section aria-label={t("agent.deleteTitle")} className="mt-8">
      <h3 className="mb-2 px-1 text-meta font-medium text-status-error">{t("agent.deleteTitle")}</h3>
      <div className="rounded-lg border border-status-error/30 bg-raised px-4 py-3.5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-meta text-fg-muted">{t("agent.deleteDesc")}</p>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => setOpen(true)}
            className="border border-status-error/45 text-status-error enabled:hover:bg-status-error-surface enabled:hover:text-status-error"
          >
            {t("agent.deleteButton", { name })}
          </Button>
        </div>
        {disabledReason && <p role="note" className="mt-2 text-meta text-fg-subtle">{disabledReason}</p>}
      </div>
      <DeleteDomoDialog id={id} host={host} name={name} open={open} onOpenChange={setOpen} />
    </section>
  );
}
