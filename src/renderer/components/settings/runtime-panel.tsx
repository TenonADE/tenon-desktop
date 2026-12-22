// 设置里的 Runtime 列表：探测状态与刷新、额度、CLI 检查更新和更新。所有操作都由用户点击触发。
import type { Runtime, RuntimeUpdateInfo } from "@tenonade/protocol";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import {
  discoveryHint, discoveryLabel, discoveryOf, formatTime, isUsable, quotaText, type DiscoveryStatus,
} from "@/lib/runtime-status";
import {
  checkRuntimeUpdate, errorText, handUpdateFailureToAgent, refreshQuota, refreshRuntime, updateRuntime,
} from "@/state/actions";
import { composerHost, useApp } from "@/state/store";
import { useT } from "@/i18n";

const TONE: Record<DiscoveryStatus, string> = {
  discovering: "text-status-running",
  ready: "text-status-success",
  "not-installed": "text-fg-subtle",
  "not-logged-in": "text-status-waiting",
  failed: "text-status-error",
};

/** 按钮执行期间显示转圈，失败时交给 onError，默认弹出提示。 */
function useBusy() {
  const t = useT();
  const [busy, setBusy] = useState<string>();
  const run = async <T,>(key: string, task: () => Promise<T>, onError = (error: unknown) => toastError(t("runtime.opFailed"), errorText(error))) => {
    setBusy(key);
    try {
      return await task();
    } catch (error) {
      onError(error);
      return undefined;
    } finally {
      setBusy(undefined);
    }
  };
  return [busy, run] as const;
}

function Quota({ runtime }: { runtime: Runtime }) {
  const hostId = useApp((state) => composerHost(state).id);
  const t = useT();
  const [busy, run] = useBusy();
  const { quotaReport, refreshQuota: canRefresh } = runtime.capabilities;
  if (!quotaReport && !canRefresh) return <Line label={t("runtime.quota")}>{t("runtime.unsupported")}</Line>;
  const windows = runtime.quota?.windows;
  return (
    <Line label={t("runtime.quota")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {!windows ? <span>{t("runtime.noData")}</span> : windows.length === 0 ? <span>{t("runtime.noWindows")}</span> : windows.map((window) => (
          <span key={window.id} title={t(window.source === "query" ? "quota.queriedAt" : "quota.reportedAt", { time: formatTime(window.updatedAt) })}>
            <span className="text-fg">{window.label}</span> · {quotaText(window)}
          </span>
        ))}
      </div>
      {canRefresh ? (
        <Button size="sm" disabled={!!busy} onClick={() => void run("quota", () => refreshQuota(hostId, runtime.id),
          (error) => toastError(t("runtime.refreshQuotaFailed"), errorText(error)))}>
          {busy ? <Spinner /> : <RefreshCw />}{t("runtime.refreshQuota")}
        </Button>
      ) : (
        <span className="shrink-0 text-fg-subtle">{t("runtime.refreshQuotaUnsupported")}</span>
      )}
    </Line>
  );
}

/** 交给 agent：选一个同设备的可用 Runtime，新建无项目会话并发出处理目标。 */
function HandToAgent({ runtime, message, onDone }: { runtime: Runtime; message: string; onDone(): void }) {
  const hostId = useApp((state) => composerHost(state).id);
  const t = useT();
  const candidates = useApp(useShallow((state) =>
    composerHost(state).runtimes.filter((item) => item.deviceId === runtime.deviceId && isUsable(item))));
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string>();
  const [busy, setBusy] = useState(false);
  const chosen = target ?? candidates[0]?.id;
  const submit = async () => {
    if (!chosen) return;
    setBusy(true);
    const ok = await handUpdateFailureToAgent(hostId, runtime, chosen, message);
    setBusy(false);
    if (!ok) return;
    setOpen(false);
    onDone();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <Button size="sm" onClick={() => setOpen(true)}>{t("runtime.handToAgent")}</Button>
      <DialogPopup
        title={t("runtime.handToAgent")}
        description={t("runtime.handToAgentDesc")}
      >
        {candidates.length === 0 ? (
          <p className="text-fg-muted">{t("runtime.noRuntime")}</p>
        ) : (
          <div role="radiogroup" aria-label={t("runtime.handRuntime")} className="flex flex-col gap-1">
            {candidates.map((item) => (
              <label key={item.id} className="flex h-7 items-center gap-2 rounded-md px-2 hover:bg-hover">
                <input type="radio" name="agent-runtime" checked={chosen === item.id} onChange={() => setTarget(item.id)} />
                {item.harness}/{item.accountId}
                {item.cliVersion && <span className="text-xs text-fg-muted">v{item.cliVersion}</span>}
              </label>
            ))}
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button variant="primary" disabled={!chosen || busy} onClick={() => void submit()}>
            {busy && <Spinner />}{t("runtime.handSubmit")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function CliUpdate({ runtime }: { runtime: Runtime }) {
  const hostId = useApp((state) => composerHost(state).id);
  const t = useT();
  const [busy, run] = useBusy();
  const [info, setInfo] = useState<RuntimeUpdateInfo>();
  const [failure, setFailure] = useState<string>();
  const [updated, setUpdated] = useState<string>();
  const [showRaw, setShowRaw] = useState(true);
  const { checkCliUpdate, updateCli } = runtime.capabilities;
  if (!checkCliUpdate) return <Line label={t("runtime.cliUpdate")}>{t("runtime.checkUnsupported")}</Line>;

  const check = () => run("check", async () => {
    setFailure(undefined);
    setUpdated(undefined);
    setInfo(await checkRuntimeUpdate(hostId, runtime.id));
  }, (error) => toastError(t("runtime.checkFailed"), errorText(error)));
  const update = () => run("update", async () => {
    setFailure(undefined);
    const next = await updateRuntime(hostId, runtime.id);
    setInfo(undefined);
    setUpdated(next.cliVersion ? t("runtime.updatedTo", { version: next.cliVersion }) : t("runtime.updated"));
  }, (error) => setFailure(errorText(error)));

  let result: ReactNode = updated;
  if (info) {
    const newer = info.currentVersion !== info.latestVersion;
    result = (
      <span>
        {newer ? t("runtime.newer", { latest: info.latestVersion, current: info.currentVersion }) : t("runtime.upToDate", { current: info.currentVersion })}
        {info.instructions && info.method === "manual" && <span className="block text-fg-subtle">{info.instructions}</span>}
      </span>
    );
  }
  return (
    <>
      <Line label={t("runtime.cliUpdate")}>
        <div className="min-w-0 flex-1">{result}</div>
        <Button size="sm" disabled={!!busy} onClick={() => void check()}>
          {busy === "check" && <Spinner />}{t("runtime.check")}
        </Button>
        {info?.canUpdate && info.method === "native" && updateCli && (
          <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void update()} title={info.instructions}>
            {busy === "update" && <Spinner />}{t("runtime.update")}
          </Button>
        )}
      </Line>
      {failure !== undefined && (
        <div className="mt-1 rounded-md border border-status-error/40 bg-status-error-surface p-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button" aria-expanded={showRaw} onClick={() => setShowRaw(!showRaw)}
              className="flex min-w-0 flex-1 items-center gap-1 text-left text-status-error"
            >
              <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", showRaw && "rotate-90")} />
              {t("runtime.updateFailed")}
            </button>
            <HandToAgent runtime={runtime} message={failure} onDone={() => setFailure(undefined)} />
          </div>
          {showRaw && (
            <pre className="selectable mt-1.5 max-h-48 overflow-auto rounded bg-code p-2 font-mono whitespace-pre-wrap">
              {failure}
            </pre>
          )}
        </div>
      )}
    </>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-2 text-xs text-fg-muted">
      <span className="w-16 shrink-0 text-fg-subtle">{label}</span>
      {children}
    </div>
  );
}

export function RuntimeRow({ runtime }: { runtime: Runtime }) {
  const hostId = useApp((state) => composerHost(state).id);
  const t = useT();
  const [busy, run] = useBusy();
  const status = discoveryOf(runtime);
  const hint = discoveryHint(runtime);
  return (
    <section aria-label={`${runtime.harness}/${runtime.accountId}`} className="rounded-lg border border-line p-3">
      <div className="flex items-center gap-2">
        <span className="font-medium">{runtime.harness}/{runtime.accountId}</span>
        <Pill className={TONE[status]}>
          {status === "discovering" && <Spinner className="size-2.5" />}
          {discoveryLabel(status)}
        </Pill>
        {runtime.cliVersion && <span className="text-xs text-fg-muted">v{runtime.cliVersion}</span>}
        <Button
          size="sm" variant="ghost" className="ml-auto" disabled={!!busy} aria-label={`${t("common.refresh")} ${runtime.harness}/${runtime.accountId}`}
          onClick={() => void run("refresh", () => refreshRuntime(hostId, runtime.id), (error) => toastError(t("common.refreshFailed"), errorText(error)))}
        >
          {busy ? <Spinner /> : <RefreshCw />}{t("common.refresh")}
        </Button>
      </div>
      {hint && <p className={cn("mt-1 text-xs", status === "failed" ? "text-status-error" : "text-fg-muted")}>{hint}</p>}
      {status !== "not-installed" && status !== "discovering" && (
        <div className="mt-2 flex flex-col gap-1">
          {status === "ready" && <Quota runtime={runtime} />}
          <CliUpdate runtime={runtime} />
        </div>
      )}
    </section>
  );
}

export function RuntimePanel() {
  const runtimes = useApp((state) => composerHost(state).runtimes);
  return (
    <div className="flex flex-col gap-2">
      {runtimes.map((runtime) => <RuntimeRow key={runtime.id} runtime={runtime} />)}
    </div>
  );
}
