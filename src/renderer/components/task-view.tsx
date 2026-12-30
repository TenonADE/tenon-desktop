import { ArrowLeftIcon } from "@/components/ui/icons.gen";
import { useRef } from "react";
import { useT } from "@/i18n";
import { returnToParent } from "@/state/navigation";
import { Button } from "./ui/button";
import { HarnessMark } from "./harness-mark";
import { Composer } from "./composer";
import { ConnectionBanner } from "./connection-banner";
import { WithOverview } from "./overview/overview-card";
import { DispatchedDock, LedgerLine } from "./thread/dispatched-dock";
import { RequestDock } from "./thread/request-dock";
import { Thread } from "./thread/thread";
import { isSuperAgent, sessionRuntimeLabel, sessionTitle, useApp, useSlice } from "@/state/store";

/** 原生子 Agent 的消息流只读，审批和提问仍在上方处理。 */
function SubagentBar({ id, parent }: { id: string; parent: string }) {
  const t = useT();
  const agent = useApp(state => sessionRuntimeLabel(state, id));
  const name = useApp(state => sessionTitle(state, parent));
  const hostId = useSlice(id, slice => slice.hostId);
  const label = t("subagent.detail", { agent, name });
  return (
    <div className="tn-col shrink-0">
      <div className="tn-lane pt-1 pb-4">
        <div className="flex items-center gap-2 rounded-lg bg-card px-3 py-2 text-ui text-fg-muted shadow-card">
          <HarnessMark name={agent} className="size-icon shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
          <Button variant="secondary" size="sm" aria-label={t("subagent.return")} onClick={() => returnToParent(parent, hostId)}>
            <ArrowLeftIcon />{t("subagent.back")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 打开的任务：消息流、等你确认的卡片和输入框。Domo 派出的任务要处理时也有一张卡片，右侧是任务概览。 */
export function TaskView({ sessionId }: { sessionId: string }) {
  const composer = useRef<HTMLDivElement>(null);
  const parent = useSlice(sessionId, slice => slice.session?.parentSessionId);
  const agent = useApp((state) => isSuperAgent(state, sessionId));
  return (
    <WithOverview sessionId={sessionId}>
      <ConnectionBanner />
      <Thread key={`thread:${sessionId}`} sessionId={sessionId} />
      {agent && <DispatchedDock key={`dispatched:${sessionId}`} agentId={sessionId} />}
      {agent && <LedgerLine agentId={sessionId} />}
      <RequestDock key={`dock:${sessionId}`} sessionId={sessionId} composer={composer} />
      <div ref={composer} className="contents">
        {parent ? <SubagentBar id={sessionId} parent={parent} /> : <Composer />}
      </div>
    </WithOverview>
  );
}
