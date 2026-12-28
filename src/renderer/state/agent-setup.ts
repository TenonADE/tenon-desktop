// 本机 Agent 的安装和登录。安装状态放在页面外，离开引导或首页后继续装，回来仍能看到。
import type { Runtime } from "@tenonade/protocol";
import { create } from "zustand";
import type { InstallMethod } from "../../shared/bridge";
import { toastError } from "../components/ui/toast";
import { t } from "../i18n";
import { discoveryOf, isUsable, type DiscoveryStatus } from "../lib/runtime-status";
import { errorText, getProxySettings, refreshRuntime } from "./actions";
import { capitalize, LOCAL_HOST, useApp } from "./store";

/** alternatives 表示还有别的安装方式可以换。 */
export type Install = { method: InstallMethod; alternatives: boolean } & (
  /** checking 是装完了，正在重新检测。 */
  | { phase: "running" | "cancelling" | "checking" }
  /** missing 是装完后没有找到程序。 */
  | { phase: "failed"; reason: "network" | "failed" | "missing"; detail?: string | undefined }
);

/** 键是 harness。 */
export const useInstalls = create<Record<string, Install | undefined>>(() => ({}));

const setInstall = (harness: string, install?: Install) => useInstalls.setState({ [harness]: install });

const NAMES: Record<string, string> = { codex: "Codex", claude: "Claude Code", agy: "Antigravity", cursor: "Cursor", grok: "Grok", pi: "Pi" };
const ORDER = Object.keys(NAMES);
/** 没装也直接列出的。 */
const COMMON = ["codex", "claude"];

export const agentName = (harness: string) => NAMES[harness] ?? capitalize(harness);

export interface AgentRow {
  key: string;
  harness: string;
  name: string;
  status: DiscoveryStatus;
  /** 检测失败的原因。 */
  error?: string | undefined;
  install?: Install | undefined;
}

/** 这台电脑上的 Agent 按固定顺序排，没装的不常用的收进 more。loaded 表示已经读到 Agent 列表。 */
export function agentRows(runtimes: Runtime[], loaded: boolean, installs: Record<string, Install | undefined>): { main: AgentRow[]; more: AgentRow[] } {
  const rank = ({ harness }: AgentRow) => ORDER.includes(harness) ? ORDER.indexOf(harness) : ORDER.length;
  const absent = COMMON.filter((harness) => !runtimes.some((runtime) => runtime.harness === harness))
    .map((harness): AgentRow => ({ key: harness, harness, name: agentName(harness), status: loaded ? "not-installed" : "discovering" }));
  const rows = [...absent, ...runtimes.map((runtime): AgentRow => {
    const { id, harness, accountId } = runtime;
    // 同一个 Agent 有几个账号时写上账号，否则几行一模一样。
    const twins = runtimes.some((other) => other !== runtime && other.harness === harness);
    return { key: id, harness, name: agentName(harness) + (twins ? ` · ${accountId}` : ""), status: discoveryOf(runtime), error: runtime.discoveryError };
  })].map((row): AgentRow => {
    const install = installs[row.harness];
    // 失败后用户自己装好了，就不再提那次失败。
    return install?.phase === "failed" && row.status !== "not-installed" ? row : { ...row, install };
  }).toSorted((a, b) => rank(a) - rank(b));
  const hidden = (row: AgentRow) => row.status === "not-installed" && !row.install && !COMMON.includes(row.harness);
  return { main: rows.filter((row) => !hidden(row)), more: rows.filter(hidden) };
}

/** 现在该做什么：ready 有能用的，login 去登录，install 都没装。还在检测或只有检测失败的时是 undefined。 */
export function agentStage(rows: AgentRow[]): "ready" | "login" | "install" | undefined {
  const has = (status: DiscoveryStatus) => rows.some((row) => row.status === status);
  if (has("ready")) return "ready";
  if (has("discovering")) return;
  if (has("not-logged-in")) return "login";
  return has("failed") ? undefined : "install";
}

/** 从末尾输出里挑一行说明失败原因：第一行报错，没有就取最后一行。 */
export function failureReason(detail = ""): string | undefined {
  const lines = detail.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /error|fail|denied|not found/i.test(line)) ?? lines.at(-1);
}

/** 开关在其他设备上也能改，每次都取当前值。没读到时按打开处理。 */
async function systemProxy(): Promise<boolean> {
  await getProxySettings(LOCAL_HOST).catch(() => {});
  return useApp.getState().hosts.local.systemProxy ?? true;
}

export async function installAgent(harness: string, method: InstallMethod, alternatives: boolean): Promise<void> {
  const base = { method, alternatives };
  setInstall(harness, { ...base, phase: "running" });
  try {
    const result = await window.tenon!.installAgent(harness, method, await systemProxy());
    if (!result.ok) {
      const { reason, detail } = result;
      return setInstall(harness, reason === "cancelled" ? undefined : { ...base, phase: "failed", reason, detail });
    }
  } catch (error) {
    return setInstall(harness, { ...base, phase: "failed", reason: "failed", detail: errorText(error) });
  }
  setInstall(harness, { ...base, phase: "checking" });
  try {
    const runtimes = useApp.getState().hosts.local.runtimes.filter((runtime) => runtime.harness === harness);
    const found = await Promise.all(runtimes.map(({ id }) => refreshRuntime(LOCAL_HOST, id)));
    setInstall(harness, found.every((runtime) => discoveryOf(runtime) === "not-installed") ? { ...base, phase: "failed", reason: "missing" } : undefined);
  } catch (error) {
    setInstall(harness);
    toastError(t("common.refreshFailed"), errorText(error));
  }
}

export function cancelInstall(harness: string, install: Install): void {
  setInstall(harness, { method: install.method, alternatives: install.alternatives, phase: "cancelling" });
  void window.tenon!.cancelInstall(harness);
}

export async function loginAgent(harness: string): Promise<void> {
  try {
    await window.tenon!.loginAgent(harness, await systemProxy());
  } catch (error) {
    toastError(t("setup.signInFailed"), errorText(error));
  }
}

/** 重新检测一台电脑上的 Agent，正在安装的等装完再检测。pending 只检测还不能用的。 */
export async function recheckAgents(hostId: string, pending = false): Promise<void> {
  const host = useApp.getState().hosts[hostId]!;
  const installing = (harness: string) => hostId === LOCAL_HOST && ![undefined, "failed"].includes(useInstalls.getState()[harness]?.phase);
  const runtimes = host.runtimes.filter((runtime) => !installing(runtime.harness) && !(pending && isUsable(runtime)));
  try {
    await Promise.all(runtimes.map(({ id }) => refreshRuntime(hostId, id)));
  } catch (error) {
    toastError(t("common.refreshFailed"), errorText(error));
  }
}
