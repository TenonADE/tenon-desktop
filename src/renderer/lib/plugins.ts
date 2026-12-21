// 插件相关的纯函数：清单贡献的展示、列表更新、会话绑定和动作表单的初值。界面和测试共用。
import type {
  PluginActionField, PluginInfo, PluginList, PluginManifest, PluginUpdated, SessionPlugin,
} from "@tenonade/protocol";
import type { SessionSlice } from "../state/session-reducer";

export const PLUGIN_STATUS_LABEL: Record<PluginInfo["status"], string> = {
  disabled: "已停用",
  starting: "启动中",
  running: "运行中",
  failed: "失败",
};

export interface ContributionRow {
  label: string;
  detail?: string;
}

const HOOK_LABEL = { starting: "轮次开始前", ending: "轮次结束前" } as const;

/** 清单的贡献就是权限声明，逐项列出，一项不漏。 */
export function contributionRows(manifest: PluginManifest): ContributionRow[] {
  const c = manifest.contributes;
  const rows: ContributionRow[] = [];
  if (c.workspaceProvider) rows.push({ label: "工作区提供者", detail: "为会话准备和解析工作目录，可以在本机读写项目文件。" });
  if (c.turnHooks?.length) {
    rows.push({
      label: `轮次钩子：${c.turnHooks.map((hook) => HOOK_LABEL[hook]).join("、")}`,
      detail: "绑定的会话每轮都等插件完成，钩子失败会终止本轮。",
    });
  }
  if (c.peer) rows.push({ label: "跨机通道", detail: "与已配对机器上的同一插件收发请求。另需打开本插件的跨机开关。" });
  if (c.approvalReview) rows.push({ label: "审批判断", detail: "在打开代批的会话里判断子会话的审批，只能允许一次或交给你。" });
  if (c.sessionMessages) rows.push({ label: "向绑定会话发消息", detail: "可以唤醒绑定它的会话，开始新的一轮。" });
  if (c.session?.instructions) rows.push({ label: "会话说明", detail: c.session.instructions });
  for (const tool of c.session?.tools ?? []) rows.push({ label: `会话工具 ${tool.name}`, detail: tool.description });
  for (const action of c.actions ?? []) {
    rows.push({ label: `动作「${action.title}」`, detail: action.fields.length ? `字段：${action.fields.map((field) => field.title).join("、")}` : undefined });
  }
  if (c.view) rows.push({ label: `视图「${c.view.title}」` });
  return rows;
}

export function restartText(manifest: PluginManifest): string {
  const restart = manifest.restart;
  return restart ? `崩溃后 ${restart.windowSec} 秒内最多重启 ${restart.max} 次` : "崩溃后不自动重启";
}

/** 按收帧顺序合并插件列表：列表整体替换，单项按 ID 替换，省略 plugin 表示移除。 */
export function applyPlugins(plugins: PluginInfo[], update: PluginList | PluginUpdated): PluginInfo[] {
  if (update.type === "PluginList") return update.plugins;
  const others = plugins.filter((plugin) => plugin.manifest.id !== update.pluginId);
  if (!update.plugin) return others;
  const at = plugins.findIndex((plugin) => plugin.manifest.id === update.pluginId);
  if (at < 0) return [...others, update.plugin];
  return plugins.map((plugin, index) => (index === at ? update.plugin! : plugin));
}

/** 绑定只能在轮次之间修改。返回不能修改的原因，可以修改时返回 undefined。 */
export function bindingBlocked(slice: SessionSlice | undefined): string | undefined {
  if (!slice?.session) return "会话还没有加载";
  if (slice.session.readOnly) return "只读会话不能绑定插件";
  if (slice.activeTurnId || slice.sending) return "这一轮结束后才能修改";
  return undefined;
}

/** 绑定或解绑一个插件。新绑定的代批一律关闭。 */
export function toggleBinding(plugins: SessionPlugin[], pluginId: string, bound: boolean): SessionPlugin[] {
  const others = plugins.filter((plugin) => plugin.pluginId !== pluginId);
  return bound ? [...others, { pluginId, autoApprove: false }] : others;
}

export function setAutoApprove(plugins: SessionPlugin[], pluginId: string, autoApprove: boolean): SessionPlugin[] {
  return plugins.map((plugin) => (plugin.pluginId === pluginId ? { ...plugin, autoApprove } : plugin));
}

/** 动作表单的初值：文本为空，布尔为否，枚举取第一项，选择器等用户选。 */
export function fieldDefault(field: PluginActionField): string | boolean {
  if (field.type === "boolean") return false;
  if (field.type === "enum") return field.options?.[0] ?? "";
  return "";
}
