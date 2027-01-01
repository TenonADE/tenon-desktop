// Runtime 探测状态、额度窗口和轮次失败分类的展示文案。纯函数，界面和测试共用。
import type { QuotaWindow, Runtime, TurnError } from "@tenonade/protocol";
import { hasMessage, intlLocale, t } from "../i18n";
import type { RemotePlace } from "./remote";

export type DiscoveryStatus = NonNullable<Runtime["discoveryStatus"]>;

export const cursorGuide = { install: "https://cursor.com/cli", login: "cursor-agent login" };

/** 省略状态按就绪读取。 */
export const discoveryOf = (runtime: Runtime): DiscoveryStatus => runtime.discoveryStatus ?? "ready";

export const discoveryLabel = (status: DiscoveryStatus) => t(`discovery.${status}`);

/** 未安装、未登录只给一句提示，不替用户安装或登录。Agent 在其他电脑上时传 place，写明去哪台处理。 */
export function discoveryHint(runtime: Runtime, place?: RemotePlace): string | undefined {
  const cursor = runtime.harness === "cursor";
  const harness = cursor ? "Cursor" : runtime.harness;
  switch (discoveryOf(runtime)) {
    case "not-installed":
      return (place ? t("remote.notInstalled", { ...place }) : t("discovery.hintNotInstalled", { harness }))
        + (cursor ? ` ${cursorGuide.install}` : "");
    case "not-logged-in":
      return (place ? t("remote.notLoggedIn", { ...place }) : t("discovery.hintNotLoggedIn", { harness }))
        + (cursor ? ` ${cursorGuide.login}` : "");
    case "failed":
      return runtime.discoveryError;
    default:
      return undefined;
  }
}

/** Agent 列表显示状态，探测失败时带原因。 */
export function runtimeStatusText(runtime: Runtime): string {
  const status = discoveryOf(runtime);
  return status === "failed" && runtime.discoveryError ? t("discovery.failedWith", { error: runtime.discoveryError }) : discoveryLabel(status);
}

/** 提示里可查看状态和版本。 */
export function runtimeDetail(runtime: Runtime): string {
  return [runtimeStatusText(runtime), runtime.cliVersion && `v${runtime.cliVersion}`].filter(Boolean).join(" · ");
}

export const isUsable = (runtime: Runtime) => discoveryOf(runtime) === "ready";

/** 恢复时间：当天只显示时刻，否则带日期。格式跟随界面语言。 */
export function formatTime(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = { hour: intlLocale() === "zh-CN" ? "2-digit" : "numeric", minute: "2-digit" } as const;
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(intlLocale(), sameDay ? time : { month: "short", day: "numeric", ...time }).format(date);
}

/** daemon 给的额度名称是英文，前面可能带额度池，例如 `codex · 5 hours`。逐段翻译，不认识的保留原文。 */
export function quotaLabel(label: string): string {
  return label.split(" · ").map((part) => {
    const minutes = /^(\d+) minutes$/.exec(part);
    if (minutes) return t("quota.minutes", { count: Number(minutes[1]) });
    const key = `quota.label.${part}`;
    return hasMessage(key) ? t(key) : part;
  }).join(" · ");
}

export function quotaText(window: QuotaWindow, now = Date.now()): string {
  const parts: string[] = [];
  if (window.usedRatio !== undefined) parts.push(t("quota.used", { percent: Math.round(window.usedRatio * 100) }));
  if (window.remaining !== undefined) parts.push(t("quota.remaining", { amount: `${window.remaining} ${window.unit ?? ""}`.trim() }));
  if (window.resetsAt !== undefined) parts.push(t("quota.resetsAt", { time: formatTime(window.resetsAt, now) }));
  return parts.join(" · ");
}

/** 额度与上下文 3 档颜色：≤70% 正常（跟随主题强调色），>70% 且 ≤95% 偏黄，>95% 红色。 */
export function quotaTone(ratio: number): "text-status-normal" | "text-status-caution" | "text-status-error" {
  if (ratio > 0.95) return "text-status-error";
  if (ratio > 0.7) return "text-status-caution";
  return "text-status-normal";
}

/** 从多个额度窗口里挑出最紧迫的一条：优先已用比例最高，没有比例时取第一条带剩余量的。 */
export function urgentWindow(windows: readonly QuotaWindow[] | undefined): QuotaWindow | undefined {
  if (!windows?.length) return undefined;
  const withRatio = windows.filter((window) => window.usedRatio !== undefined);
  if (withRatio.length) return withRatio.toSorted((a, b) => b.usedRatio! - a.usedRatio!)[0];
  return windows.find((window) => window.remaining !== undefined);
}

/** 失败轮次的提示。已知下次可用时间时带上。在其他电脑上运行的一轮传 place。 */
export function turnErrorText(error: TurnError, now = Date.now(), place?: RemotePlace): string {
  if (place && error.kind === "authentication_failed") return t("remote.signInAgain", { ...place });
  const key = `turnError.${error.kind}`;
  const text = t(hasMessage(key) ? key : "turnError.other");
  return error.retryAt !== undefined ? t("turnError.retryAt", { text, time: formatTime(error.retryAt, now) }) : text;
}

/** 失败的一轮为什么失败。有分类时写对应提示，原生原因放在后面供核对。 */
export const failureText = ({ error, reason }: { error?: TurnError; reason?: string }, place?: RemotePlace): string =>
  (error ? turnErrorText(error, undefined, place) : t("turnError.other")) + (reason ? `：${reason}` : "");

export const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
