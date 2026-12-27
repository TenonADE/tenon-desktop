// 任务配置的纯函数：放行方式、模型和模型选项。界面和发送动作共用。
import type { DelegationPermissionMode, ModelOptionDescriptor, PermissionMode, Runtime, RuntimeModel, SessionConfig } from "@tenonade/protocol";
import { hasMessage, t } from "../i18n";

/** 放行方式：协议的四档权限，加上计划模式。 */
export type Mode = PermissionMode | "plan";

export const modesOf = ({ capabilities }: Runtime): Mode[] =>
  [...capabilities.permissionModes, ...(capabilities.planMode ? ["plan" as const] : [])];

/** 当前生效的方式。没选过且 Agent 没报默认值时为 undefined。 */
export const modeOf = (config: SessionConfig, runtime: Runtime): Mode | undefined =>
  config.planMode ? "plan" : config.permissionMode ?? runtime.capabilities.defaultPermissionMode;

/** 进计划模式时保留原来的权限档，方案通过后 daemon 会恢复它。 */
export const withMode = (mode: Mode | undefined): SessionConfig =>
  mode === "plan" ? { planMode: true } : { planMode: undefined, permissionMode: mode };

/** ⇧Tab 的下一档。完全放手只能点选。 */
export function nextMode(modes: Mode[], current: Mode | undefined): Mode | undefined {
  const safe = modes.filter((mode) => mode !== "full-access");
  return safe[(safe.findIndex((mode) => mode === current) + 1) % safe.length];
}

export const modeLabel = (mode: Mode | DelegationPermissionMode | undefined) =>
  t(mode && mode !== "runtime-default" ? `mode.${mode}` : "mode.native");

/** 合并改动。值为 undefined 的项表示清除。 */
export const mergeConfig = (config: SessionConfig, change: SessionConfig): SessionConfig =>
  Object.fromEntries(Object.entries({ ...config, ...change }).filter(([, value]) => value !== undefined));

const fingerprint = ({ modelId, permissionMode, planMode, options }: SessionConfig) =>
  JSON.stringify([modelId, permissionMode, !!planMode, Object.entries(options ?? {}).toSorted(([a], [b]) => a.localeCompare(b))]);

export const sameConfig = (a: SessionConfig, b: SessionConfig) => fingerprint(a) === fingerprint(b);

export const findModel = (runtime: Runtime | undefined, config: SessionConfig): RuntimeModel | undefined =>
  runtime?.models.find((model) => model.id === config.modelId);

/** 实际会用的模型：选了的，或 Agent 说明的默认模型。 */
export const activeModel = (runtime: Runtime | undefined, config: SessionConfig): RuntimeModel | undefined =>
  findModel(runtime, { modelId: config.modelId ?? runtime?.defaultModelId });

/**
 * 可以固定选用的模型。Claude 的清单里另有一条叫 default 的别名，指向的模型本来就在清单里；
 * 知道默认是哪个模型时，“跟随默认”已经写明，不再列它。已经选了它的任务仍列出。
 */
export const fixedModels = ({ models, defaultModelId }: Runtime, { modelId }: SessionConfig): RuntimeModel[] =>
  models.filter(({ id }) => id !== "default" || !defaultModelId || modelId === id);

/** 不选模型时的名称。Agent 说明了实际会用哪个模型时一并写出。 */
export function defaultModelName(runtime: Runtime | undefined): string {
  const model = activeModel(runtime, {})?.label;
  return model ? t("assistant.defaultModelNamed", { model }) : t("assistant.defaultModel");
}

/** 换模型。新模型也有的选项和取值保留，其余丢掉。 */
export function withModel(runtime: Runtime, config: SessionConfig, modelId: string | undefined): SessionConfig {
  const descriptors = findModel(runtime, { modelId })?.optionDescriptors ?? [];
  const kept = Object.entries(config.options ?? {}).filter(([id, value]) => descriptors.some((option) => option.id === id &&
    (option.type === "boolean" ? typeof value === "boolean" : option.options.some((choice) => choice.id === value))));
  return { modelId, options: kept.length ? Object.fromEntries(kept) : undefined };
}

/** 改一个模型选项，value 省略时恢复默认。 */
export function withOption(config: SessionConfig, id: string, value: string | boolean | undefined): SessionConfig {
  const { [id]: _, ...rest } = config.options ?? {};
  const options = value === undefined ? rest : { ...rest, [id]: value };
  return { options: Object.keys(options).length ? options : undefined };
}

export const optionValue = (config: SessionConfig, option: ModelOptionDescriptor) => config.options?.[option.id] ?? option.defaultValue;

// 各 Agent 给深度起的编号不同，取值是同一套英文词，不翻译，和 Agent 自己的叫法一致。
const EFFORT = ["effort", "thinking", "reasoning_effort"];

export function optionLabel(option: ModelOptionDescriptor): string {
  const key = EFFORT.includes(option.id) ? "option.effort" : `option.${option.id}`;
  return hasMessage(key) ? t(key) : option.label;
}

/** 模型的思考深度选项。没有可选的深度时为 undefined。 */
export const effortOf = (model: RuntimeModel | undefined) =>
  model?.optionDescriptors.find((option) => option.type === "select" && EFFORT.includes(option.id));

export function choiceLabel(option: ModelOptionDescriptor, choice: { id: string; label: string }): string {
  return EFFORT.includes(option.id) ? choice.label.charAt(0).toUpperCase() + choice.label.slice(1) : choice.label;
}
