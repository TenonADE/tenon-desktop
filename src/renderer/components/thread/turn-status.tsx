import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { useApp } from "@/state/store";

/** 从挂载起计时；换一轮时用 key 重新挂载。协议事件不带时间戳，只能按本端看到的时间算。 */
function Elapsed() {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.floor((now - since) / 1000))}s</span>;
}

const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** 输入框上方的一行：当前这一轮的状态。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const slice = useApp((state) => state.sessions[sessionId]);
  if (!slice) return null;
  const activeTurnId = slice.activeTurnId;

  let content;
  if (slice.pendingApprovals.length > 0 || slice.pendingQuestions.length > 0) {
    content = (
      <>
        <StatusDot tone="waiting" />
        <span className="text-status-waiting">等待你处理</span>
      </>
    );
  } else if (!slice.runStarted || slice.sending) {
    content = (
      <>
        <Spinner className="text-status-starting" />
        启动中…
      </>
    );
  } else if (activeTurnId) {
    content = (
      <>
        <Spinner className="text-status-running" />
        运行中 · <Elapsed key={activeTurnId} />
      </>
    );
  } else if (slice.lastTurn?.status === "failed") {
    content = (
      <>
        <StatusDot tone="error" />
        <span className="truncate text-status-error">这一轮失败了{slice.lastTurn.reason ? `：${slice.lastTurn.reason}` : ""}</span>
      </>
    );
  } else if (slice.lastTurn?.status === "cancelled") {
    content = (
      <>
        <StatusDot tone="interrupted" />
        已中断
      </>
    );
  } else if (slice.usage) {
    content = (
      <span>
        输入 {formatTokens(slice.usage.inputTokens)} · 输出 {formatTokens(slice.usage.outputTokens)} tokens
      </span>
    );
  } else {
    return <div className="h-7" />;
  }

  return (
    <div className="mx-auto flex h-7 w-full max-w-3xl items-center gap-2 px-7 text-xs text-fg-muted">{content}</div>
  );
}
