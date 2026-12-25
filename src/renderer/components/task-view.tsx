import { useRef } from "react";
import { Composer } from "./composer";
import { ConnectionBanner } from "./connection-banner";
import { WithOverview } from "./overview/overview-card";
import { DelegatedFrom, ForkedFrom } from "./thread/delegation-entries";
import { DispatchedDock } from "./thread/dispatched-dock";
import { RequestDock } from "./thread/request-dock";
import { Thread } from "./thread/thread";
import { isSuperAgent, useApp } from "@/state/store";

/** 打开的任务：来源提示、消息流、等你确认的卡片和输入框。Domo 派出的任务要处理时也有一张卡片，右侧是任务概览。 */
export function TaskView({ sessionId }: { sessionId: string }) {
  const composer = useRef<HTMLDivElement>(null);
  const agent = useApp((state) => isSuperAgent(state, sessionId));
  return (
    <>
      <DelegatedFrom sessionId={sessionId} />
      <ForkedFrom sessionId={sessionId} />
      <WithOverview sessionId={sessionId}>
        <ConnectionBanner />
        <Thread key={`thread:${sessionId}`} sessionId={sessionId} />
        {agent && <DispatchedDock key={`dispatched:${sessionId}`} agentId={sessionId} />}
        <RequestDock key={`dock:${sessionId}`} sessionId={sessionId} composer={composer} />
        <div ref={composer} className="contents">
          <Composer />
        </div>
      </WithOverview>
    </>
  );
}
