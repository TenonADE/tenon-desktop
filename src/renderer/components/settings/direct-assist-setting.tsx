import type { DirectAssistStatus } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, getDirectAssist, setDirectAssist } from "@/state/actions";

const states = {
  waiting: "network.assistWait",
  online: "network.assistReady",
  connecting: "network.assistConnecting",
  unavailable: "network.assistUnavailable",
} as const;

export function DirectAssistSetting() {
  const t = useT();
  const [status, setStatus] = useState<DirectAssistStatus>();
  const [busy, setBusy] = useState(false);

  // 只查询本机服务。正在修改时丢弃旧查询，关闭设置页即停止。
  useEffect(() => {
    if (busy) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await getDirectAssist();
        if (closed) return;
        setStatus(next);
        if (next.enabled) timer = setTimeout(refresh, 3000);
      } catch (error) {
        if (!closed) toastError(t("common.refreshFailed"), errorText(error));
      }
    }
    void refresh();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [busy, t]);

  async function change(enabled: boolean) {
    setBusy(true);
    try {
      setStatus(await setDirectAssist(enabled));
    } catch (error) {
      toastError(t("network.assist"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-line-subtle">
      <Toggle label={t("network.assist")} description={t("network.assistNote")} checked={status?.enabled}
        disabled={busy} className="py-3" onChange={next => void change(next)} />
      {status?.enabled && status.state && (
        <div className="flex flex-col gap-1 pb-3 text-meta text-fg-muted">
          <p role="status">{t(states[status.state])}</p>
          {status.state !== "waiting" && <p>{t("network.assistSync")}</p>}
        </div>
      )}
    </div>
  );
}
