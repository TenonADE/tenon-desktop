import { useRef } from "react";
import { Composer } from "./composer";
import { WithOverview } from "./overview/overview-card";
import { DelegatedFrom, ForkedFrom } from "./thread/delegation-entries";
import { RequestDock } from "./thread/request-dock";
import { Thread } from "./thread/thread";

/** 打开的任务：来源提示、消息流、等你确认的卡片和输入框，右侧是任务概览。 */
export function TaskView({ sessionId }: { sessionId: string }) {
  const composer = useRef<HTMLDivElement>(null);
  return (
    <>
      <DelegatedFrom sessionId={sessionId} />
      <ForkedFrom sessionId={sessionId} />
      <WithOverview sessionId={sessionId}>
        <Thread key={`thread:${sessionId}`} sessionId={sessionId} />
        <RequestDock key={`dock:${sessionId}`} sessionId={sessionId} composer={composer} />
        <div ref={composer} className="contents">
          <Composer />
        </div>
      </WithOverview>
    </>
  );
}
