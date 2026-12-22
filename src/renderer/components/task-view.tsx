import { Composer } from "./composer";
import { DelegatedFrom, ForkedFrom } from "./thread/delegation-entries";
import { Thread } from "./thread/thread";
import { TurnStatus } from "./thread/turn-status";

/** 打开的任务：来源提示、消息流、当前状态和输入框。 */
export function TaskView({ sessionId }: { sessionId: string }) {
  return (
    <>
      <DelegatedFrom sessionId={sessionId} />
      <ForkedFrom sessionId={sessionId} />
      <Thread sessionId={sessionId} />
      <TurnStatus sessionId={sessionId} />
      <Composer />
    </>
  );
}
