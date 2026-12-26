// 输入建议要对方支持才能改，自动命名不受影响。一级摘要显示当前模式，二级页展示完整选项。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { AssistDetail, NamingSetting } from "./naming-setting";

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

function seedHost(inputSuggestions: boolean): HostState {
  const { local } = initial.hosts;
  const host: HostState = {
    ...local, connection: { status: "open" }, features: { ...local.features, assistSettings: true, inputSuggestions },
    assistSettings: { type: "AssistSettings", title: { mode: "auto" } },
  };
  useApp.getInitialState().hosts = { local: host };
  return host;
}

const radios = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"`, "g"))?.length ?? 0;

describe("输入建议与自动命名设置", () => {
  it("一级页把两项压成摘要行，旧版电脑标明不支持", () => {
    const supported = renderToStaticMarkup(<NamingSetting host={seedHost(true)} onOpen={() => {}} />);
    expect(supported).toContain("自动辅助");
    expect(supported).toContain("自动命名");
    expect(supported).toContain("输入建议");
    expect(supported).toContain("自动");
    expect(supported).not.toContain("请先更新");

    const outdated = renderToStaticMarkup(<NamingSetting host={seedHost(false)} onOpen={() => {}} />);
    expect(outdated).toContain("不支持");
    expect(outdated).toContain("请先更新那台电脑上的 Tenon");
  });

  it("电脑支持时二级详情两项都能改", () => {
    const host = seedHost(true);
    const naming = renderToStaticMarkup(<AssistDetail host={host} kind="naming" onBack={() => {}} />);
    const suggestion = renderToStaticMarkup(<AssistDetail host={host} kind="suggestion" onBack={() => {}} />);
    expect(radios(naming, "naming")).toBe(3);
    expect(radios(suggestion, "suggestion")).toBe(3);
    expect(suggestion).not.toContain("请先更新");
  });

  it("电脑版本较旧时输入建议只说明要更新，自动命名仍能改", () => {
    const host = seedHost(false);
    const naming = renderToStaticMarkup(<AssistDetail host={host} kind="naming" onBack={() => {}} />);
    const suggestion = renderToStaticMarkup(<AssistDetail host={host} kind="suggestion" onBack={() => {}} />);
    expect(radios(naming, "naming")).toBe(3);
    expect(naming).not.toContain("<fieldset disabled");
    expect(radios(suggestion, "suggestion")).toBe(0);
    expect(suggestion).toContain("请先更新那台电脑上的 Tenon");
  });
});
