import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { retryLocal } from "@/state/actions";
import { openFeedback } from "@/state/feedback";
import { composerHost, LOCAL_HOST, useApp } from "@/state/store";
import { useT } from "@/i18n";

/** hostId 省略时看当前任务或草稿的电脑，和正文栏对齐。daemon 断开、重连或被拒绝时显示在主区顶部。首次连接很快时不闪现。 */
export function ConnectionBanner({ hostId }: { hostId?: string }) {
  const t = useT();
  // 整页选的电脑可能刚被移除，由页面自己说明。
  const host = useApp((state) => hostId ? state.hosts[hostId] : composerHost(state));
  const home = useApp((state) => !state.selectedId);
  // 启动后的首次连接给 600ms，连得上就不显示。
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), 600);
    return () => clearTimeout(timer);
  }, []);
  if (!host) return null;
  const { status, detail } = host.connection;
  const { name } = host;
  if (status === "open" || (status === "connecting" && patient)) return null;

  // 本机只有后台服务没启动这一种拨不通。仍会自动重试，但不能一直写“正在连接”。
  const notStarted = host.id === LOCAL_HOST && !!host.connection.failed && (status === "connecting" || status === "reconnecting");
  const failed = notStarted || status === "rejected" || status === "closed";
  const title = notStarted ? t("connection.notStarted") : {
    connecting: t("connection.connecting", { name }),
    reconnecting: t("connection.reconnecting", { name }),
    rejected: t("connection.rejected", { name }),
    closed: t("connection.closed", { name }),
  }[status];
  // 其他电脑连不上的原因都写成了给用户看的说明，直接显示。本机被拒绝时要说明更新哪一边。
  const text = !detail ? title : status === "rejected" ? `${title} · ${detail}` : host.id !== LOCAL_HOST ? `${title} ${detail}` : title;

  const banner = (
    <div
      role="status"
      className={cn(
        "flex h-button shrink-0 items-center gap-2 rounded-full px-4 text-meta shadow-card",
        failed ? "bg-status-error-surface text-status-error" : "bg-raised text-fg-muted",
      )}
    >
      {!failed && <Spinner />}
      <span className="min-w-0 flex-1 truncate" title={text}>{text}</span>
      {notStarted && <Button variant="ghost" size="sm" onClick={retryLocal}>{t("connection.retry")}</Button>}
      {(failed || host.connection.failed) && (
        <Button variant="ghost" size="sm" onClick={() => openFeedback({ hostId: host.id, code: notStarted ? "notStarted" : host.connection.failure ?? status })}>
          {t("feedback.title")}
        </Button>
      )}
      {detail && (
        <Dialog>
          <DialogTrigger render={<Button variant="ghost" size="sm" />}>{t(notStarted ? "connection.why" : "connection.details")}</DialogTrigger>
          <DialogPopup title={t("connection.detailsTitle")} description={title}>
            <pre className="selectable max-h-72 overflow-auto rounded-md bg-code-surface p-3 font-mono text-code whitespace-pre-wrap">
              {detail}
            </pre>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
  if (hostId) return <div className="mx-3 mb-2">{banner}</div>;
  return <div className="tn-col shrink-0"><div className={cn("tn-lane pb-2", home && "max-w-179!")}>{banner}</div></div>;
}
