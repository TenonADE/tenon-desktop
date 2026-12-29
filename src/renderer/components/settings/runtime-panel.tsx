// 设置里的 Agent 列表与二级详情页：探测状态与刷新、3 档额度展示、CLI 检查更新和更新、可用模型列表。
import type { QuotaWindow, Runtime, RuntimeUpdateInfo } from "@tenonade/protocol";
import { ArrowsClockwiseIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Bar, percent } from "@/components/composer/usage";
import { HarnessMark } from "@/components/harness-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/field";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import {
  discoveryHint, discoveryLabel, discoveryOf, formatTime, isUsable, quotaLabel, quotaText, quotaTone, urgentWindow, type DiscoveryStatus,
} from "@/lib/runtime-status";
import { listedModels } from "@/lib/session-config";
import {
  checkRuntimeUpdate, errorText, handUpdateFailureToAgent, refreshQuota, refreshRuntime, setFavoriteModels, updateRuntime,
} from "@/state/actions";
import { capitalize, useApp, type HostState } from "@/state/store";
import { SettingsDetailHeader, SettingsGroup, SettingsNavRow } from "./group";

const STATUS_ORDER: Record<DiscoveryStatus, number> = {
  ready: 0,
  discovering: 1,
  "not-logged-in": 2,
  failed: 3,
  "not-installed": 4,
};

const PILL_TONE: Record<DiscoveryStatus, string> = {
  discovering: "",
  ready: "text-status-success",
  "not-installed": "text-fg-subtle",
  "not-logged-in": "text-status-waiting",
  failed: "text-status-error",
};

/** 按状态排序：可用 → 探测中/未登录/失败 → 未安装。 */
export function sortRuntimes(runtimes: readonly Runtime[]): Runtime[] {
  return runtimes.toSorted((a, b) => STATUS_ORDER[discoveryOf(a)] - STATUS_ORDER[discoveryOf(b)]);
}

/** 列表与详情里展示的 Agent 名称：同一 harness 多账号或非 default 时拼出 accountId。 */
export function runtimeDisplayName(runtime: Runtime, runtimes: readonly Runtime[]): string {
  const count = runtimes.filter((item) => item.harness === runtime.harness).length;
  const base = capitalize(runtime.harness);
  return count > 1 || runtime.accountId !== "default" ? `${base} · ${runtime.accountId}` : base;
}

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

function ListRight({ runtime }: { runtime: Runtime }) {
  const t = useT();
  const status = discoveryOf(runtime);
  if (status === "discovering") {
    return (
      <span className="flex items-center gap-2 text-meta text-fg-muted">
        <Spinner />{t("discovery.discovering")}
      </span>
    );
  }
  if (status === "not-logged-in") {
    return (
      <span className="flex items-center gap-2 text-meta text-status-waiting">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-waiting-dot" />
        {t("discovery.not-logged-in")}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="flex items-center gap-2 text-meta text-status-error">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-error" />
        {t("runtime.probeFailed")}
      </span>
    );
  }
  if (status === "not-installed") {
    return <span className="text-meta text-fg-subtle">{t("discovery.not-installed")}</span>;
  }
  const urgent = urgentWindow(runtime.quota?.windows);
  if (urgent) {
    if (urgent.usedRatio !== undefined) {
      return (
        <span className="flex items-center gap-2 text-meta tabular-nums">
          <span className="text-fg-muted">{quotaLabel(urgent.label)}</span>
          <Bar ratio={urgent.usedRatio} className="w-14" />
          <span className={cn("font-medium", quotaTone(urgent.usedRatio))}>
            {percent(urgent.usedRatio)}
          </span>
        </span>
      );
    }
    if (urgent.remaining !== undefined) {
      return (
        <span className="text-meta text-fg-muted tabular-nums">
          {t("quota.remaining", { amount: `${urgent.remaining} ${urgent.unit ?? ""}`.trim() })}
        </span>
      );
    }
  }
  const { quotaReport, refreshQuota: canRefresh } = runtime.capabilities;
  if (quotaReport || canRefresh) {
    return <span className="text-meta text-fg-subtle">{t("runtime.noData")}</span>;
  }
  return null;
}

/** Agent 一级列表：合入同一张卡片，点行进入二级详情。 */
export function RuntimePanel({ host, onOpen }: { host: HostState; onOpen(runtimeId: string): void }) {
  const t = useT();
  const [refreshingAll, setRefreshingAll] = useState(false);
  const online = host.connection.status === "open";
  const sorted = sortRuntimes(host.runtimes);

  async function reprobeAll() {
    setRefreshingAll(true);
    try {
      const results = await Promise.allSettled(host.runtimes.map((runtime) => refreshRuntime(host.id, runtime.id)));
      const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed) toastError(t("common.refreshFailed"), errorText(failed.reason));
    } finally {
      setRefreshingAll(false);
    }
  }

  const title = sorted.length > 0 ? `${t("runtime.discovered")} (${sorted.length})` : t("runtime.discovered");
  return (
    <SettingsGroup
      title={title}
      flush
      action={
        <Button size="sm" variant="ghost" disabled={!online || refreshingAll || sorted.length === 0} onClick={() => void reprobeAll()}>
          {refreshingAll ? <Spinner /> : <ArrowsClockwiseIcon />}{t("runtime.reprobe")}
        </Button>
      }
    >
      {sorted.length === 0 ? (
        <p className="px-4 py-3 text-meta text-fg-subtle">{t("runtime.none")}</p>
      ) : (
        <ul aria-label={t("runtime.discovered")}>
          {sorted.map((runtime) => {
            const status = discoveryOf(runtime);
            const name = runtimeDisplayName(runtime, host.runtimes);
            const subtitle = status === "ready"
              ? [runtime.cliVersion && `v${runtime.cliVersion}`, runtime.models.length > 0 && t("runtime.modelCount", { count: runtime.models.length })]
                .filter(Boolean).join(" · ")
              : discoveryHint(runtime);
            return (
              <li key={`${host.id}/${runtime.id}`} aria-label={`${runtime.harness}/${runtime.accountId}`} className="border-line-subtle not-first:border-t">
                <SettingsNavRow
                  icon={<HarnessMark name={runtime.harness} className="size-5 shrink-0" />}
                  title={name}
                  subtitle={subtitle}
                  value={<ListRight runtime={runtime} />}
                  muted={status === "not-installed"}
                  triggerKey={`runtime:${runtime.id}`}
                  onClick={() => onOpen(runtime.id)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </SettingsGroup>
  );
}

/** 交给 agent：选一个同设备的可用 Runtime，新建无项目会话并发出处理目标。 */
function HandToAgent({ hostId, runtime, message, onDone }: { hostId: string; runtime: Runtime; message: string; onDone(): void }) {
  const t = useT();
  const candidates = useApp(useShallow((state) =>
    state.hosts[hostId]?.runtimes.filter((item) => item.deviceId === runtime.deviceId && isUsable(item)) ?? []));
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
              <label key={item.id} className="flex h-row items-center gap-2 rounded-md px-2 hover:bg-hover">
                <input type="radio" name="agent-runtime" checked={chosen === item.id} onChange={() => setTarget(item.id)} />
                {item.harness}/{item.accountId}
                {item.cliVersion && <span className="text-meta text-fg-muted">v{item.cliVersion}</span>}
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

function QuotaWindowRow({ window }: { window: QuotaWindow }) {
  const t = useT();
  return (
    <div className="border-line-subtle py-3 not-first:border-t">
      <div className="flex items-baseline justify-between gap-3 text-ui tabular-nums">
        <span className="font-medium text-fg">{quotaLabel(window.label)}</span>
        <span className={cn("text-meta", window.usedRatio !== undefined ? cn("font-medium", quotaTone(window.usedRatio)) : "text-fg-muted")}>{quotaText(window)}</span>
      </div>
      {window.usedRatio !== undefined && <Bar ratio={window.usedRatio} className="mt-2" />}
      <div className="mt-1 text-meta text-fg-subtle">
        {t(window.source === "query" ? "quota.queriedAt" : "quota.reportedAt", { time: formatTime(window.updatedAt) })}
      </div>
    </div>
  );
}

function QuotaCard({ hostId, runtime, online }: { hostId: string; runtime: Runtime; online: boolean }) {
  const t = useT();
  const [busy, run] = useBusy();
  const { quotaReport, refreshQuota: canRefresh } = runtime.capabilities;
  const windows = runtime.quota?.windows;
  const supported = quotaReport || canRefresh;

  return (
    <SettingsGroup
      title={t("runtime.quota")}
      note={supported && !canRefresh ? t("runtime.quotaAutoOnly") : undefined}
      action={canRefresh ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={!online || !!busy}
          onClick={() => void run("quota", () => refreshQuota(hostId, runtime.id),
            (error) => toastError(t("runtime.refreshQuotaFailed"), errorText(error)))}
        >
          {busy ? <Spinner /> : <ArrowsClockwiseIcon />}{t("runtime.refreshQuota")}
        </Button>
      ) : undefined}
    >
      {!supported ? (
        <p className="py-3 text-meta text-fg-muted">{t("runtime.quotaUnsupportedNote")}</p>
      ) : !windows || windows.length === 0 ? (
        <p className="py-3 text-meta text-fg-muted">{t(!windows ? "runtime.noData" : "runtime.noWindows")}</p>
      ) : (
        windows.map((window) => <QuotaWindowRow key={window.id} window={window} />)
      )}
    </SettingsGroup>
  );
}

function CliUpdateCard({ hostId, runtime, online }: { hostId: string; runtime: Runtime; online: boolean }) {
  const t = useT();
  const [busy, run] = useBusy();
  const [info, setInfo] = useState<RuntimeUpdateInfo>();
  const [failure, setFailure] = useState<string>();
  const [updated, setUpdated] = useState<string>();
  const [showRaw, setShowRaw] = useState(true);
  const { checkCliUpdate, updateCli } = runtime.capabilities;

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
      <div>
        <span className="text-ui text-fg">
          {newer ? t("runtime.newer", { latest: info.latestVersion, current: info.currentVersion }) : t("runtime.upToDate", { current: info.currentVersion })}
        </span>
        {info.instructions && info.method === "manual" && <p className="mt-1 text-meta text-fg-muted">{info.instructions}</p>}
      </div>
    );
  }

  return (
    <SettingsGroup title={t("runtime.cliUpdate")}>
      {!checkCliUpdate ? (
        <p className="py-3 text-meta text-fg-muted">{t("runtime.checkUnsupportedNote")}</p>
      ) : (
        <div className="py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 text-meta text-fg-muted">
              {result ?? (runtime.cliVersion ? `v${runtime.cliVersion}` : t("runtime.check"))}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={!online || !!busy} onClick={() => void check()}>
                {busy === "check" && <Spinner />}{t("runtime.check")}
              </Button>
              {info?.canUpdate && info.method === "native" && updateCli && (
                <Button size="sm" variant="primary" disabled={!online || !!busy} onClick={() => void update()} title={info.instructions}>
                  {busy === "update" && <Spinner />}{t("runtime.update")}
                </Button>
              )}
            </div>
          </div>
          {failure !== undefined && (
            <div className="mt-3 rounded-md bg-status-error-surface p-3 text-meta">
              <div className="flex items-center gap-2">
                <button
                  type="button" aria-expanded={showRaw} onClick={() => setShowRaw(!showRaw)}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left text-status-error"
                >
                  <CaretRightIcon className={cn("size-icon shrink-0 transition-transform", showRaw && "rotate-90")} />
                  {t("runtime.updateFailed")}
                </button>
                <HandToAgent hostId={hostId} runtime={runtime} message={failure} onDone={() => setFailure(undefined)} />
              </div>
              {showRaw && (
                <pre className="selectable mt-2 max-h-48 overflow-auto rounded-sm bg-code-surface p-2 font-mono text-code whitespace-pre-wrap">
                  {failure}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </SettingsGroup>
  );
}

/** 模型多到要翻找时才给搜索框。 */
const SEARCH_FROM = 9;

/** 可用模型，勾选常用的。勾选存在这台电脑上，手机也用同一份。 */
function ModelList({ host, runtime, online }: { host: HostState; runtime: Runtime; online: boolean }) {
  const t = useT();
  const [busy, run] = useBusy();
  const [query, setQuery] = useState("");
  const models = listedModels(runtime);
  const favorites = runtime.favoriteModelIds ?? [];
  const needle = query.trim().toLowerCase();
  const editable = host.features.favoriteModels;
  const set = (id: string, on: boolean) => void run(id, () => setFavoriteModels(host.id, runtime.id,
    // 顺便去掉已经下架的。
    models.flatMap((model) => (model.id === id ? on : favorites.includes(model.id)) ? [model.id] : [])));
  return (
    <SettingsGroup title={`${t("runtime.models")} (${models.length})`} description={editable ? t("runtime.favoritesHint") : undefined}>
      {models.length >= SEARCH_FROM && (
        <input type="search" aria-label={t("assistant.searchModel")} placeholder={t("assistant.searchModel")} value={query} onChange={(event) => setQuery(event.target.value)} className={cn(inputClass, "my-2 w-full")} />
      )}
      <ul aria-label={t("runtime.models")}>
        {models.filter(({ id, label }) => `${label}\n${id}`.toLowerCase().includes(needle)).map(({ id, label }) => (
          <li key={id} className="border-line-subtle text-ui not-first:border-t">
            <label className="flex min-h-row items-center gap-3 py-2">
              <span className="min-w-0 flex-1 wrap-break-word">
                <span className="text-fg">{label}</span>
                {label !== id && <span className="ml-2 font-mono text-code text-fg-subtle">{id}</span>}
              </span>
              {id === runtime.defaultModelId && <Pill className="shrink-0">{t("runtime.defaultModel")}</Pill>}
              {editable && (
                <input
                  type="checkbox" aria-label={t("runtime.favorite", { model: label })} className="switch" checked={favorites.includes(id)}
                  disabled={!online || !!busy} onChange={(event) => set(id, event.target.checked)}
                />
              )}
            </label>
          </li>
        ))}
      </ul>
    </SettingsGroup>
  );
}

/** Agent 二级详情页：身份头、异常提示、额度、程序更新、可用模型。 */
export function RuntimeDetail({ host, runtime, onBack }: { host: HostState; runtime: Runtime; onBack(): void }) {
  const t = useT();
  const [busy, run] = useBusy();
  const online = host.connection.status === "open";
  const status = discoveryOf(runtime);
  const hint = discoveryHint(runtime);
  const name = runtimeDisplayName(runtime, host.runtimes);

  return (
    <div>
      <SettingsDetailHeader backLabel={t("settings.runtime")} onBack={onBack} />
      <SettingsGroup bodyClassName="p-4">
        <div className="flex items-center gap-3">
          <HarnessMark name={runtime.harness} className="size-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="truncate text-title font-semibold text-fg">{name}</h4>
              <Pill className={PILL_TONE[status]}>
                {status === "discovering" && <Spinner className="size-2.5" />}
                {status === "failed" ? t("runtime.probeFailed") : discoveryLabel(status)}
              </Pill>
            </div>
            <p className="mt-1 text-meta text-fg-muted">
              {runtime.harness}/{runtime.accountId}{runtime.cliVersion && ` · v${runtime.cliVersion}`}
            </p>
          </div>
          <Button
            size="sm"
            disabled={!online || !!busy}
            aria-label={`${t("runtime.reprobe")} ${runtime.harness}/${runtime.accountId}`}
            onClick={() => void run("refresh", () => refreshRuntime(host.id, runtime.id), (error) => toastError(t("common.refreshFailed"), errorText(error)))}
          >
            {busy === "refresh" ? <Spinner /> : <ArrowsClockwiseIcon />}{t("runtime.reprobe")}
          </Button>
        </div>
      </SettingsGroup>

      {hint && (
        <p
          role={status === "failed" ? "alert" : "status"}
          className={cn(
            "mb-6 rounded-lg px-4 py-3 text-meta",
            status === "failed" ? "bg-status-error-surface text-status-error"
              : status === "not-logged-in" ? "bg-status-waiting-surface text-status-waiting"
                : "bg-raised text-fg-muted",
          )}
        >
          {hint}
        </p>
      )}

      {status === "ready" && <QuotaCard hostId={host.id} runtime={runtime} online={online} />}
      {status !== "not-installed" && status !== "discovering" && <CliUpdateCard hostId={host.id} runtime={runtime} online={online} />}

      {runtime.models.length > 0 && <ModelList host={host} runtime={runtime} online={online} />}
    </div>
  );
}
