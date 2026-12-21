// 插件相关的纯函数：清单贡献的展示、列表更新、会话绑定和动作表单的初值。界面和测试共用。
import type {
  PluginActionField, PluginInfo, PluginList, PluginManifest, PluginUpdated, SessionPlugin,
} from "@tenonade/protocol";
import { joinList, t } from "../i18n";
import type { SessionSlice } from "../state/session-reducer";

export const pluginStatusLabel = (status: PluginInfo["status"]) => t(`pluginStatus.${status}`);

export interface ContributionRow {
  label: string;
  detail?: string;
}

/** 清单的贡献就是权限声明，逐项列出，一项不漏。 */
export function contributionRows(manifest: PluginManifest): ContributionRow[] {
  const c = manifest.contributes;
  const rows: ContributionRow[] = [];
  if (c.workspaceProvider) rows.push({ label: t("contribution.workspaceProvider"), detail: t("contribution.workspaceProviderDetail") });
  if (c.turnHooks?.length) {
    rows.push({
      label: t("contribution.turnHooks", { hooks: joinList(c.turnHooks.map((hook) => t(`pluginHook.${hook}`))) }),
      detail: t("contribution.turnHooksDetail"),
    });
  }
  if (c.peer) rows.push({ label: t("contribution.peer"), detail: t("contribution.peerDetail") });
  if (c.approvalReview) rows.push({ label: t("contribution.approvalReview"), detail: t("contribution.approvalReviewDetail") });
  if (c.sessionMessages) rows.push({ label: t("contribution.sessionMessages"), detail: t("contribution.sessionMessagesDetail") });
  if (c.session?.instructions) rows.push({ label: t("contribution.instructions"), detail: c.session.instructions });
  for (const tool of c.session?.tools ?? []) rows.push({ label: t("contribution.tool", { name: tool.name }), detail: tool.description });
  for (const action of c.actions ?? []) {
    rows.push({
      label: t("contribution.action", { title: action.title }),
      detail: action.fields.length ? t("contribution.fields", { fields: joinList(action.fields.map((field) => field.title)) }) : undefined,
    });
  }
  if (c.view) rows.push({ label: t("contribution.view", { title: c.view.title }) });
  return rows;
}

export function restartText(manifest: PluginManifest): string {
  const restart = manifest.restart;
  return restart ? t("plugin.restart", { windowSec: restart.windowSec, max: restart.max }) : t("plugin.noRestart");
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
  if (!slice?.session) return t("binding.notLoaded");
  if (slice.session.readOnly) return t("binding.readOnly");
  if (slice.activeTurnId || slice.sending) return t("binding.busy");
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
