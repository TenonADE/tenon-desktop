// Domo 派出的任务需要用户处理时，在它的主对话里显示的卡片。跟随实时状态，不写进对话历史；在别处处理后一起消失。
import type { PluginViewItem, SessionItem } from "@tenonade/protocol";
import { ArrowUpRightIcon, CaretLeftIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { TaskAvatar } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { openSession } from "@/state/actions";
import { boardOf, listContent, openPanel, openTarget } from "@/state/panels";
import { agentBehind, needText, pendingItem, selectNeed, sessionLive, sessionTitle, useApp, type AppState } from "@/state/store";
import { ApprovalRequest, DelegationRequest, Where } from "./request-dock";
import { WaitDot } from "./row";

/** Domo 的任务面板当前的内容。 */
function boardContent(state: AppState, agentId: string) {
  const hostId = state.sessions[agentId]?.hostId;
  const board = boardOf(state, agentId);
  return hostId && board && listContent(state, hostId, { pluginId: board.plugin.manifest.id, viewId: board.panel.id, sessionId: agentId }) || undefined;
}

/** 输入框上方的一行：记下但没开始的有几件，等用户决定的有几件。点开任务面板。 */
export function LedgerLine({ agentId }: { agentId: string }) {
  const t = useT();
  const board = useApp(useShallow((state) => boardOf(state, agentId)));
  const count = (group: string) => (state: AppState) => boardContent(state, agentId)?.items.filter((item) => item.group === group).length ?? 0;
  const todo = useApp(count("todo")), needs = useApp(count("needs"));
  if (!board || !todo) return null;
  const text = [t("domo.unstarted", { count: todo }), needs && t("domo.waiting", { count: needs })].filter(Boolean).join(t("domo.sep"));
  return (
    <div className="tn-col shrink-0">
      <div className="tn-lane pb-1">
        <Button size="sm" variant="ghost" className="text-meta text-fg-muted" onClick={() => openPanel(board.plugin.manifest.id, board.panel.id)}>{text}<CaretRightIcon /></Button>
      </div>
    </div>
  );
}

/** 任务面板上等用户的事里，所在的电脑还没连上、本机读不到那个任务的。 */
function farItems(state: AppState, agentId: string): PluginViewItem[] {
  return boardContent(state, agentId)?.items.filter(({ group, link }) => group === "needs" && link?.type === "session" && !state.sessions[link.sessionId]) ?? [];
}

/** 批准和授权直接处理，提问、表单和出错去那个任务里处理。 */
function TaskNeed({ id, item }: { id: string; item: SessionItem | undefined }) {
  const t = useT();
  const online = useApp((state) => sessionLive(state, id));
  const text = useApp((state) => needText(state, id));
  const request = { sessionId: id, active: false, disabled: !online };
  if (item?.type === "approval") return <ApprovalRequest key={item.id} item={item} {...request} />;
  if (item?.type === "delegation") return <DelegationRequest key={item.id} item={item} {...request} />;
  return (
    <>
      <p className={cn("selectable mt-2 mb-2 min-h-0 overflow-y-auto wrap-break-word", item ? "text-fg" : "text-status-error")}>{text}</p>
      <div className="mb-3 shrink-0"><Where sessionId={id} /></div>
      <Button variant="primary" className="self-start" onClick={() => openSession(id, undefined, item?.id)}>{t("domo.handle")}</Button>
    </>
  );
}

function FarNeed({ item, hostId }: { item: PluginViewItem; hostId: string }) {
  const t = useT();
  return (
    <>
      <p className="selectable mt-2 mb-3 min-h-0 overflow-y-auto wrap-break-word text-fg">{localized(item.title)}</p>
      <Button variant="primary" className="self-start" onClick={() => openTarget(item.link!, hostId)}>{t("domo.handle")}</Button>
    </>
  );
}

export function DispatchedDock({ agentId }: { agentId: string }) {
  const t = useT();
  const hostId = useApp((state) => state.sessions[agentId]!.hostId);
  const ids = useApp(useShallow((state) => state.sessionOrder.filter((id) => selectNeed(state, id) && agentBehind(state, id) === agentId)));
  const far = useApp(useShallow((state) => farItems(state, agentId)));
  const all = [...ids, ...far];
  // 处理完一件后停在原来的位置，也就是下一件。
  const [position, setPosition] = useState(0);
  const at = Math.min(position, all.length - 1);
  const current = all[at];
  const id = typeof current === "string" ? current : undefined;
  const name = useApp((state) => id && sessionTitle(state, id));
  const item = useApp((state) => id ? pendingItem(state.sessions[id]!) : undefined);
  if (!current) return null;
  const title = name ?? (typeof current === "string" || current.detail === undefined ? "" : localized(current.detail));
  const kind = typeof current !== "string" ? "domo.asks" : !item ? "domo.askError" : item.type === "question" || item.type === "questionBatch" ? "domo.askAnswer" : "domo.askApproval";
  const step = (by: number) => setPosition((at + by + all.length) % all.length);
  return (
    <div className="tn-col shrink-0">
      <div className="tn-lane pt-1 pb-2">
        <div role="group" aria-label={t("domo.asks")} className="flex max-h-[44vh] flex-col overflow-hidden rounded-lg bg-card p-4 pt-3 text-ui text-fg-body shadow-card">
          <div className="flex shrink-0 items-center gap-2">
            {id ? <TaskAvatar id={id} size="var(--tn-size-avatar-medium)" /> : <WaitDot className="mx-1" />}
            <div className="flex min-w-0 flex-1 flex-col">
              <span title={title} className="truncate font-semibold text-fg">{title}</span>
              <span className={cn("text-meta", kind === "domo.askError" ? "text-status-error" : "text-status-waiting")}>{t(kind)}</span>
            </div>
            {all.length > 1 && (
              <div className="flex shrink-0 items-center gap-0.5 text-meta text-fg-muted">
                <span className="mr-1 tabular-nums">{t("steps.requestPosition", { index: at + 1, count: all.length })}</span>
                <Button size="icon-sm" variant="ghost" aria-label={t("steps.previousRequest")} onClick={() => step(-1)}><CaretLeftIcon /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={t("steps.nextRequest")} onClick={() => step(1)}><CaretRightIcon /></Button>
              </div>
            )}
            {id && (
              <Button size="icon-sm" variant="ghost" aria-label={t("domo.openChat", { name: title })} title={t("domo.openChat", { name: title })} onClick={() => openSession(id, undefined, item?.id)}>
                <ArrowUpRightIcon />
              </Button>
            )}
          </div>
          {typeof current === "string" ? <TaskNeed key={current} id={current} item={item} /> : <FarNeed item={current} hostId={hostId} />}
        </div>
      </div>
    </div>
  );
}
