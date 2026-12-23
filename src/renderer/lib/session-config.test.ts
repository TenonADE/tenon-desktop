import type { Runtime, SessionConfig } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import {
  choiceLabel, defaultModelName, mergeConfig, modeOf, modesOf, nextMode, optionLabel, sameConfig, withMode, withModel, withOption,
} from "./session-config";

const effort = (...ids: string[]) => ({ type: "select" as const, id: "effort", label: "Reasoning effort", options: ids.map((id) => ({ id, label: id })) as [{ id: string; label: string }] });
const runtime = {
  capabilities: { permissionModes: ["approval-required", "auto-accept-edits", "auto", "full-access"], planMode: true, defaultPermissionMode: "auto" },
  models: [
    { id: "big", label: "Big", optionDescriptors: [effort("low", "high", "max"), { type: "boolean", id: "fast", label: "Fast mode" }] },
    { id: "small", label: "Small", optionDescriptors: [effort("low", "high")] },
  ],
} as unknown as Runtime;

describe("放行方式", () => {
  it("⇧Tab 依次切换，任何时候都不会切到完全放手", () => {
    const modes = modesOf(runtime);
    const seen = [modeOf({}, runtime)];
    for (let i = 0; i < 6; i++) seen.push(nextMode(modes, seen.at(-1)));
    expect(seen).toEqual(["auto", "plan", "approval-required", "auto-accept-edits", "auto", "plan", "approval-required"]);
    expect(nextMode(modes, "full-access")).toBe("approval-required");
    expect(nextMode(["full-access"], undefined)).toBeUndefined();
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

  it("换模型时保留新模型也有的选项和取值", () => {
    expect(withModel(runtime, config, "small")).toEqual({ modelId: "small", options: { effort: "high" } });
    expect(withModel(runtime, { modelId: "big", options: { effort: "max" } }, "small")).toEqual({ modelId: "small", options: undefined });
    expect(mergeConfig(config, withModel(runtime, config, undefined))).toEqual({});
  });

  it("选项恢复默认后不再带空对象", () => {
    expect(withOption(config, "fast", undefined)).toEqual({ options: { effort: "high" } });
    expect(withOption({ modelId: "big", options: { fast: true } }, "fast", undefined)).toEqual({ options: undefined });
  });

  it("比较配置时不看键的顺序，planMode 为 false 等于没设", () => {
    expect(sameConfig(config, { options: { fast: true, effort: "high" }, modelId: "big" })).toBe(true);
    expect(sameConfig({}, { planMode: false })).toBe(true);
    expect(sameConfig(config, { modelId: "big" })).toBe(false);
  });

  it("认识的深度用界面语言，不认识的显示助手给的名字", () => {
    expect(optionLabel(effort("low"))).toBe("思考深度");
    expect(choiceLabel(effort("low"), { id: "low", label: "low" })).toBe("低");
    expect(choiceLabel(effort("low"), { id: "turbo", label: "Turbo" })).toBe("Turbo");
    expect(optionLabel({ type: "boolean", id: "beta", label: "Beta" })).toBe("Beta");
  });
});

it("默认项写出实际会用的模型，助手没说明或清单里没有时只写默认模型", () => {
  const models = [{ id: "opus", label: "Opus 5.6", optionDescriptors: [] }];
  const named = (defaultModelId?: string) => defaultModelName({ models, defaultModelId } as unknown as Runtime);
  expect(named("opus")).toBe("默认（Opus 5.6）");
  expect(named("gone")).toBe("默认模型");
  expect(named()).toBe("默认模型");
  expect(defaultModelName(undefined)).toBe("默认模型");
});
