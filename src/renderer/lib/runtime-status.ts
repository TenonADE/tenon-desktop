// Runtime 探测状态、额度窗口和轮次失败分类的展示文案。纯函数，界面和测试共用。
import type { QuotaWindow, Runtime, TurnError } from "@tenonade/protocol";

export type DiscoveryStatus = NonNullable<Runtime["discoveryStatus"]>;

/** 省略状态按就绪读取。 */
export const discoveryOf = (runtime: Runtime): DiscoveryStatus => runtime.discoveryStatus ?? "ready";

export const DISCOVERY_LABEL: Record<DiscoveryStatus, string> = {
  discovering: "探测中",
  ready: "可用",
  "not-installed": "未安装",
  "not-logged-in": "未登录",
  failed: "失败",
};

/** 未安装、未登录只给一句提示，不替用户安装或登录。 */
export function discoveryHint(runtime: Runtime): string | undefined {
  switch (discoveryOf(runtime)) {
    case "not-installed":
      return `本机没有找到 ${runtime.harness} CLI，请自行安装后点“刷新”。`;
    case "not-logged-in":
      return `${runtime.harness} 尚未登录或登录已失效，请在终端完成登录后点“刷新”。`;
    case "failed":
      return runtime.discoveryError;
    default:
      return undefined;
  }
}

/** 选择器里的一行说明：状态、版本，失败时带原因。 */
export function runtimeDetail(runtime: Runtime): string {
  const status = discoveryOf(runtime);
  return [
    status === "failed" && runtime.discoveryError ? `失败：${runtime.discoveryError}` : DISCOVERY_LABEL[status],
    runtime.cliVersion && `v${runtime.cliVersion}`,
  ].filter(Boolean).join(" · ");
}

export const isUsable = (runtime: Runtime) => discoveryOf(runtime) === "ready";

const pad = (n: number) => String(n).padStart(2, "0");

/** 恢复时间：当天只显示时刻，否则带日期。 */
export function formatTime(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return new Date(now).toDateString() === date.toDateString() ? time : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

export function quotaText(window: QuotaWindow, now = Date.now()): string {
  const parts: string[] = [];
  if (window.usedRatio !== undefined) parts.push(`已用 ${Math.round(window.usedRatio * 100)}%`);
  if (window.remaining !== undefined) parts.push(`剩余 ${window.remaining} ${window.unit ?? ""}`.trim());
  if (window.resetsAt !== undefined) parts.push(`${formatTime(window.resetsAt, now)} 恢复`);
  return parts.join(" · ");
}

const ERROR_TEXT: Record<TurnError["kind"], string> = {
  quota_exhausted: "额度已用完",
  rate_limited: "请求太频繁，已被限流",
  authentication_failed: "登录已失效，请在终端重新登录",
  model_not_found: "模型不存在，请换一个模型",
  overloaded: "服务繁忙",
  transport: "连接中断",
  plugin: "插件出错",
  other: "这一轮失败了",
};

/** 失败轮次的中文提示。已知下次可用时间时带上。 */
export function turnErrorText(error: TurnError, now = Date.now()): string {
  const text = ERROR_TEXT[error.kind] ?? ERROR_TEXT.other;
  return error.retryAt !== undefined ? `${text}，预计 ${formatTime(error.retryAt, now)} 恢复` : text;
}

export const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
