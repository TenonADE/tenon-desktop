import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { useApp } from "@/state/store";

/** daemon 断开、重连或被拒绝时显示在主区顶部。首次连接很快时不闪现。 */
export function ConnectionBanner() {
  const { status, detail } = useApp((state) => state.connection);
  const name = useApp((state) => state.host?.name ?? "本机");
  // 启动后的首次连接给 600ms，连得上就不显示。
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), 600);
    return () => clearTimeout(timer);
  }, []);
  if (status === "open" || (status === "connecting" && patient)) return null;

  const failed = status === "rejected" || status === "closed";
  const text = {
    connecting: `正在连接 ${name}…`,
    reconnecting: `与 ${name} 的连接已断开，正在重连…`,
    rejected: `${name} 拒绝了连接`,
    closed: `已断开与 ${name} 的连接`,
  }[status];

  return (
    <div
      role="status"
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 border-b px-4 text-xs",
        failed ? "border-status-error/30 bg-status-error-surface text-status-error" : "border-line-subtle bg-sunken text-fg-muted",
      )}
    >
      {!failed && <Spinner />}
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {detail && (
        <Dialog>
          <DialogTrigger render={<Button variant="ghost" size="sm" />}>详情</DialogTrigger>
          <DialogPopup title="连接详情" description={text}>
            <pre className="selectable max-h-72 overflow-auto rounded-md bg-code p-3 font-mono text-xs whitespace-pre-wrap">
              {detail}
            </pre>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
}
