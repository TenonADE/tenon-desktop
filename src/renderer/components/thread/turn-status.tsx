import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { formatTokens, turnErrorText } from "@/lib/runtime-status";
import { useApp } from "@/state/store";
import { useT } from "@/i18n";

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

/** 输入框上方的一行：当前这一轮的状态。 */
export function TurnStatus({ sessionId }: { sessionId: string }) {
  const t = useT();
  const slice = useApp((state) => state.sessions[sessionId]);
  if (!slice) return null;
  const activeTurnId = slice.activeTurnId;

  let content;
  if (slice.pendingRequests.length > 0) {
    content = (
      <>
        <StatusDot tone="waiting" />
        <span className="text-status-waiting">{t("turn.waiting")}</span>
      </>
    );
  } else if (!slice.runStarted || slice.sending) {
    content = (
      <>
        <Spinner className="text-status-starting" />
        {t("turn.starting")}
      </>
    );
  } else if (activeTurnId) {
    content = (
      <>
        <Spinner className="text-status-running" />
        {t("turn.running")} · <Elapsed key={activeTurnId} />
      </>
    );
  } else if (slice.lastTurn?.status === "failed") {
    const { error, reason } = slice.lastTurn;
    // 有分类时显示对应提示，原生原因放在后面供核对。
    content = (
      <>
        <StatusDot tone="error" />
        <span role="alert" className="truncate text-status-error" title={reason}>
          {error ? turnErrorText(error) : t("turnError.other")}
          {reason ? `：${reason}` : ""}
        </span>
      </>
    );
  } else if (slice.lastTurn?.status === "cancelled") {
    content = (
      <>
        <StatusDot tone="interrupted" />
        {t("turn.interrupted")}
      </>
    );
  } else if (slice.usage) {
    content = (
      <span>
        {t("turn.usage", { input: formatTokens(slice.usage.inputTokens), output: formatTokens(slice.usage.outputTokens) })}
      </span>
    );
  } else {
    return <div className="h-7" />;
  }

  return (
    <div className="mx-auto flex h-7 w-full max-w-3xl items-center gap-2 px-7 text-xs text-fg-muted">{content}</div>
  );
}
