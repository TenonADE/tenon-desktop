// 任务配置的纯函数：权限、模型和模型选项。界面和发送动作共用。
import {
  defaultPermission, type DelegationPermissionMode, type ModelOptionDescriptor, type PermissionMode, type Runtime, type RuntimeModel, type SessionConfig,
} from "@tenonade/protocol";
import { hasMessage, t } from "../i18n";

type SelectOption = Extract<ModelOptionDescriptor, { type: "select" }>;

/** 权限：协议的四档权限，加上计划模式。 */
export type Mode = PermissionMode | "plan";

export const modesOf = ({ capabilities }: Runtime): Mode[] =>
  [...capabilities.permissionModes, ...(capabilities.planMode ? ["plan" as const] : [])];

/** 当前这一档。没选过时是 daemon 会补上的默认档，Agent 没有档位时为 undefined。 */
export const modeOf = (config: SessionConfig, runtime: Runtime): Mode | undefined =>
  config.planMode ? "plan" : config.permissionMode ?? defaultPermission(runtime.capabilities.permissionModes);

/** 进计划模式时保留原来的权限档，方案通过后 daemon 会恢复它。 */
export const withMode = (mode: Mode | undefined): SessionConfig =>
  mode === "plan" ? { planMode: true } : { planMode: undefined, permissionMode: mode };

/** ⇧Tab 的下一档。完全访问只能点选。 */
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

/** 可以选的模型。Claude 的清单里另有一条叫 default 的别名，知道默认是哪个模型时不列它，已经选了它的仍列出。 */
export const listedModels = ({ models, defaultModelId }: Runtime, { modelId }: SessionConfig = {}): RuntimeModel[] =>
  models.filter(({ id }) => id !== "default" || !defaultModelId || modelId === id);

/** 换模型。新模型也有的选项和取值保留，其余丢掉。思考深度始终写明是哪一档。 */
export function withModel(runtime: Runtime, config: SessionConfig, modelId: string): SessionConfig {
  const model = findModel(runtime, { modelId });
  const kept = Object.entries(config.options ?? {}).filter(([id, value]) => model?.optionDescriptors.some((option) => option.id === id &&
    (option.type === "boolean" ? typeof value === "boolean" : option.options.some((choice) => choice.id === value))));
  const effort = effortOf(model);
  if (effort && !kept.some(([id]) => id === effort.id)) kept.push([effort.id, startEffort(runtime, effort)]);
  return { modelId, options: kept.length ? Object.fromEntries(kept) : undefined };
}

/** 没选过深度时用哪一档。有的 Agent 只说明默认模型的，其他模型也支持就跟着用。 */
function startEffort(runtime: Runtime, { id, options, defaultValue }: SelectOption): string {
  const common = activeModel(runtime, {})?.optionDescriptors.find((option) => option.id === id)?.defaultValue;
  return [defaultValue, common, "medium"].find((value) => options.some((choice) => choice.id === value)) as string | undefined ?? options[0].id;
}

/** 补全实际会用的模型和深度。不知道会用哪个模型时不猜。 */
export function completeConfig(runtime: Runtime, config: SessionConfig): SessionConfig {
  const model = activeModel(runtime, config);
  return model ? mergeConfig(config, withModel(runtime, config, model.id)) : config;
}

/** 新对话开始时的配置：沿用 saved。模型已经没有时用 Agent 的默认模型，Agent 没说明就用第一个。权限没选过或不支持时用默认档。 */
export function startConfig(runtime: Runtime, saved: SessionConfig = {}): SessionConfig {
  const model = findModel(runtime, saved) ?? activeModel(runtime, {}) ?? listedModels(runtime)[0];
  const { permissionModes, planMode } = runtime.capabilities;
  return mergeConfig(saved, {
    ...(model && withModel(runtime, saved, model.id)),
    permissionMode: permissionModes.find((mode) => mode === saved.permissionMode) ?? defaultPermission(permissionModes), planMode: (planMode && saved.planMode) || undefined,
  });
}

/** 改一个模型选项，连同当前的模型一起写明。 */
export const withOption = ({ modelId, options }: SessionConfig, id: string, value: string | boolean): SessionConfig =>
  ({ modelId, options: { ...options, [id]: value } });

export const optionValue = (config: SessionConfig, option: ModelOptionDescriptor) => config.options?.[option.id] ?? option.defaultValue;

// 各 Agent 给深度起的编号不同，取值是同一套英文词，不翻译，和 Agent 自己的叫法一致。
const EFFORT = ["effort", "thinking", "reasoning_effort", "thought_level"];

export function optionLabel(option: ModelOptionDescriptor): string {
  const key = EFFORT.includes(option.id) ? "option.effort" : `option.${option.id}`;
  return hasMessage(key) ? t(key) : option.label;
}

/** 是不是思考深度。 */
export const isEffort = ({ id }: ModelOptionDescriptor) => EFFORT.includes(id);

/** 模型的思考深度选项。没有可选的深度时为 undefined。 */
export const effortOf = (model: RuntimeModel | undefined) =>
  model?.optionDescriptors.find((option): option is SelectOption => option.type === "select" && isEffort(option));

export function choiceLabel(option: ModelOptionDescriptor, choice: { id: string; label: string }): string {
  return EFFORT.includes(option.id) ? choice.label.charAt(0).toUpperCase() + choice.label.slice(1) : choice.label;
}
