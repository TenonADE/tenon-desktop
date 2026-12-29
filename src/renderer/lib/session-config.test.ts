import type { PermissionMode, Runtime, SessionConfig } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import {
  choiceLabel, completeConfig, listedModels, mergeConfig, modeOf, modesOf, nextMode, optionLabel, sameConfig, startConfig, withMode, withModel, withOption,
} from "./session-config";

const effort = (...ids: string[]) => ({ type: "select" as const, id: "effort", label: "Reasoning effort", options: ids.map((id) => ({ id, label: id })) as [{ id: string; label: string }] });
const runtime = {
  capabilities: { permissionModes: ["approval-required", "auto-accept-edits", "auto", "full-access"], planMode: true, defaultPermissionMode: "full-access" },
  models: [
    { id: "big", label: "Big", optionDescriptors: [effort("low", "high", "max"), { type: "boolean", id: "fast", label: "Fast mode" }] },
    { id: "small", label: "Small", optionDescriptors: [effort("low", "high")] },
  ],
} as unknown as Runtime;

describe("权限", () => {
  it("⇧Tab 依次切换，任何时候都不会切到完全访问", () => {
    const modes = modesOf(runtime);
    const seen = [modeOf({}, runtime)];
    for (let i = 0; i < 6; i++) seen.push(nextMode(modes, seen.at(-1)));
    expect(seen).toEqual(["auto", "plan", "approval-required", "auto-accept-edits", "auto", "plan", "approval-required"]);
    expect(nextMode(modes, "full-access")).toBe("approval-required");
    expect(nextMode(["full-access"], undefined)).toBeUndefined();
  });

  it("没选过时显示具体一档：优先自动，其次编辑前询问，只有一档的用那一档，没有档位的不显示", () => {
    const mode = (...permissionModes: PermissionMode[]) => modeOf({}, { ...runtime, capabilities: { ...runtime.capabilities, permissionModes } });
    expect([mode("approval-required", "auto", "full-access"), mode("approval-required", "full-access"), mode("full-access"), mode()])
      .toEqual(["auto", "approval-required", "full-access", undefined]);
  });

  it("进计划模式保留原来的权限档，离开时换成新选的", () => {
    const planning = mergeConfig({ permissionMode: "auto" }, withMode("plan"));
    expect(planning).toEqual({ permissionMode: "auto", planMode: true });
    expect(mergeConfig(planning, withMode("approval-required"))).toEqual({ permissionMode: "approval-required" });
    expect(mergeConfig(planning, withMode(undefined))).toEqual({});
  });
});

describe("模型和选项", () => {
  const config: SessionConfig = { modelId: "big", options: { effort: "high", fast: true } };

  it("换模型时保留新模型也有的选项和取值，深度不支持就换成默认的一档", () => {
    expect(withModel(runtime, config, "small")).toEqual({ modelId: "small", options: { effort: "high" } });
    expect(withModel(runtime, { modelId: "big", options: { effort: "max" } }, "small")).toEqual({ modelId: "small", options: { effort: "low" } });
    const known = { ...runtime, defaultModelId: "big", models: [{ ...runtime.models[0]!, optionDescriptors: [{ ...effort("low", "high"), defaultValue: "high" }] }, runtime.models[1]!] };
    expect(withModel(known, {}, "small")).toEqual({ modelId: "small", options: { effort: "high" } });
  });

  it("新对话沿用上次的整套；模型下架、权限不支持时用默认的", () => {
    const saved: SessionConfig = { ...config, permissionMode: "full-access", planMode: true };
    expect(startConfig(runtime, saved)).toEqual(saved);
    expect(startConfig(runtime, { ...saved, modelId: "gone" })).toEqual(saved);
    expect(startConfig({ ...runtime, defaultModelId: "small" }, { modelId: "gone" })).toEqual({ modelId: "small", options: { effort: "low" }, permissionMode: "auto" });
    const limited = { ...runtime, capabilities: { ...runtime.capabilities, permissionModes: ["auto" as const], planMode: false } };
    expect(startConfig(limited, saved)).toEqual({ ...config, permissionMode: "auto" });
  });

  it("已有对话补全实际会用的模型和深度，不知道默认模型时不猜", () => {
    expect(completeConfig(runtime, { permissionMode: "auto" })).toEqual({ permissionMode: "auto" });
    expect(completeConfig({ ...runtime, defaultModelId: "small" }, { permissionMode: "auto" })).toEqual({ permissionMode: "auto", modelId: "small", options: { effort: "low" } });
    expect(completeConfig(runtime, { modelId: "gone" })).toEqual({ modelId: "gone" });
  });

  it("改一个选项时连同模型一起写明", () => {
    expect(withOption(config, "fast", false)).toEqual({ modelId: "big", options: { effort: "high", fast: false } });
  });

  it("比较配置时不看键的顺序，planMode 为 false 等于没设", () => {
    expect(sameConfig(config, { options: { fast: true, effort: "high" }, modelId: "big" })).toBe(true);
    expect(sameConfig({}, { planMode: false })).toBe(true);
    expect(sameConfig(config, { modelId: "big" })).toBe(false);
  });

  it("深度的取值用英文，不翻译", () => {
    expect(optionLabel(effort("low"))).toBe("思考深度");
    expect(choiceLabel(effort("low"), { id: "low", label: "low" })).toBe("Low");
    expect(choiceLabel(effort("low"), { id: "turbo", label: "Turbo" })).toBe("Turbo");
    expect(optionLabel({ type: "boolean", id: "beta", label: "Beta" })).toBe("Beta");
  });
});

it("知道默认模型时不列出 default 别名，已经选了它的除外", () => {
  const models = ["default", "opus", "sonnet"].map((id) => ({ id, label: id, optionDescriptors: [] }));
  const ids = (defaultModelId?: string, modelId?: string) => listedModels({ models, defaultModelId } as unknown as Runtime, { modelId }).map(({ id }) => id);
  expect(ids("opus")).toEqual(["opus", "sonnet"]);
  expect(ids("opus", "default")).toEqual(["default", "opus", "sonnet"]);
  expect(ids()).toEqual(["default", "opus", "sonnet"]);
});
