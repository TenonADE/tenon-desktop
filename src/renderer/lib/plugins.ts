// 插件相关的纯函数：清单贡献的展示、列表更新、会话绑定和动作表单的初值。界面和测试共用。
import type {
  ManagedRemoteProject, PluginActionField, PluginInfo, PluginList, PluginManifest, PluginUpdated, SessionPlugin,
} from "@tenonade/protocol";
import type { MessageKey } from "../../shared/i18n";
import { joinList, localized, t } from "../i18n";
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
  if (c.coordinator) rows.push({ label: t("contribution.coordinator"), detail: t("contribution.coordinatorDetail") });
  if (c.sessionMessages) rows.push({ label: t("contribution.sessionMessages"), detail: t("contribution.sessionMessagesDetail") });
  if (c.usageHistory) rows.push({ label: t("contribution.usageHistory"), detail: t("contribution.usageHistoryDetail") });
  if (c.contextRefresh) rows.push({ label: t("contribution.contextRefresh"), detail: t("contribution.contextRefreshDetail") });
  if (c.session?.instructions) rows.push({ label: t("contribution.instructions"), detail: c.session.instructions });
  for (const tool of c.session?.tools ?? []) rows.push({ label: t("contribution.tool", { name: tool.name }), detail: tool.description });
  for (const { name, description } of c.commands ?? []) {
    rows.push({ label: t("contribution.command", { name: `${manifest.id}:${name}` }), detail: description });
  }
  for (const panel of c.panels ?? []) rows.push({ label: t("contribution.panel", { title: localized(panel.title) }) });
  for (const page of c.pages ?? []) rows.push({ label: t("contribution.page", { title: localized(page.title) }) });
  for (const card of c.cards ?? []) rows.push({ label: t("contribution.card", { title: localized(card.title) }) });
  for (const { accepts, panel } of c.openers ?? []) {
    rows.push({ label: t("contribution.opener", {
      title: localized(c.panels!.find((item) => item.id === panel)!.title), kinds: joinList(accepts.map((kind) => t(`contribution.${kind}`))),
    }) });
  }
  for (const action of c.actions ?? []) {
    rows.push({
      label: t("contribution.action", { title: localized(action.title) }),
      detail: action.fields.length ? t("contribution.fields", { fields: joinList(action.fields.map((field) => localized(field.title))) }) : undefined,
    });
  }
  return rows;
}

export function restartText(manifest: PluginManifest): string {
  if (manifest.activation) return t("contribution.onDemand");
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

/** 可以给单个任务打开的插件。对所有任务生效的不用再打开；平时不启动的没有可提供给任务的内容；声明了 workspaceProvider 的只经 Session.remote 作用于镜像会话，daemon 拒绝显式绑定。 */
export const isBindable = (plugin: PluginInfo) => !plugin.autoBind && !plugin.manifest.activation && !plugin.manifest.contributes.workspaceProvider;

/** 会话设置里列出的插件 ID。已绑定但本机没有的也列出，方便解绑。 */
export function bindableIds(plugins: PluginInfo[], bound: SessionPlugin[]): string[] {
  const local = plugins.filter(isBindable).map((plugin) => plugin.manifest.id);
  const missing = bound.map((item) => item.pluginId).filter((id) => !plugins.some((plugin) => plugin.manifest.id === id));
  return [...local, ...missing];
}

/** 绑定或解绑一个插件。 */
export function toggleBinding(plugins: SessionPlugin[], pluginId: string, bound: boolean): SessionPlugin[] {
  const others = plugins.filter((plugin) => plugin.pluginId !== pluginId);
  return bound ? [...others, { pluginId }] : others;
}

/** 主项目始终是工作目录，也属于负责的项目。其他电脑上的项目不传就保持不变。 */
export function manageProjects(
  bindings: SessionPlugin[], pluginId: string, primary: string, ids: string[], remote?: ManagedRemoteProject[],
): SessionPlugin[] {
  return bindings.map((binding) => {
    if (binding.pluginId !== pluginId) return binding;
    const [first, ...rest] = remote ?? binding.remoteProjects ?? [];
    return { pluginId, projectIds: [primary, ...ids.filter((id) => id !== primary)], ...(first && { remoteProjects: [first, ...rest] }) };
  });
}

export const isCoordinator = (plugin: PluginInfo) => plugin.manifest.contributes.coordinator === true;

/** 总管用的协调插件：多个时取第一个已启用的，都没启用取第一个。 */
export function coordinatorPlugin(plugins: PluginInfo[]): PluginInfo | undefined {
  const list = plugins.filter(isCoordinator);
  return list.find((plugin) => plugin.enabled) ?? list[0];
}

/** 绑定了协调插件的任务就是总管任务。列表里查不到绑定的插件时不算总管，也不报错。 */
export function superAgent(bindings: SessionPlugin[] | undefined, plugins: PluginInfo[]): SessionPlugin | undefined {
  return bindings?.find((binding) => plugins.some((plugin) => plugin.manifest.id === binding.pluginId && isCoordinator(plugin)));
}

/** 让其他电脑上的助手经镜像处理本机项目的内置插件。 */
export const mirrorPlugin = (plugins: PluginInfo[]) =>
  plugins.find((plugin) => plugin.builtin && plugin.manifest.contributes.workspaceProvider);

/** 新建总管时 daemon 会自动为它打开的记忆。记忆已对所有任务生效时返回 undefined。 */
export const superAgentMemory = (plugins: PluginInfo[]) =>
  plugins.find((plugin) => plugin.builtin && plugin.manifest.id === "memory" && plugin.autoBind === false);

const PURPOSES: Record<string, MessageKey> = {
  "super-agent": "pluginPurpose.superAgent",
  memory: "pluginPurpose.memory",
  "remote-hand": "pluginPurpose.remoteHand",
};

/** 一句用途，清单没写时用内置插件的说明。都没有时返回 undefined，不编造。 */
export function pluginPurpose({ id, description }: PluginManifest): string | undefined {
  const key = PURPOSES[id];
  return description ? localized(description) : key && t(key);
}

/** 动作表单的初值：文本为空，布尔为否，枚举取第一项，选择器等用户选。 */
export function fieldDefault(field: PluginActionField): string | boolean {
  if (field.type === "boolean") return false;
  if (field.type === "enum") return field.options?.[0] ?? "";
  return "";
}
