// 输入建议要对方支持才能改，自动命名不受影响。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { NamingSetting } from "./naming-setting";

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

function render(inputSuggestions: boolean) {
  const { local } = initial.hosts;
  const host: HostState = {
    ...local, connection: { status: "open" }, features: { ...local.features, assistSettings: true, inputSuggestions },
    assistSettings: { type: "AssistSettings", title: { mode: "auto" } },
  };
  useApp.getInitialState().hosts = { local: host };
  return renderToStaticMarkup(<NamingSetting host={host} />);
}
const radios = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"`, "g"))?.length ?? 0;

describe("输入建议设置", () => {
  it("电脑支持时两项都能改", () => {
    const html = render(true);
    expect(radios(html, "naming")).toBe(3);
    expect(radios(html, "suggestion")).toBe(3);
    expect(html).not.toContain("请先更新");
  });

  it("电脑版本较旧时只说明要更新，自动命名仍能改", () => {
    const html = render(false);
    expect(radios(html, "naming")).toBe(3);
    expect(html).not.toContain("<fieldset disabled");
    expect(radios(html, "suggestion")).toBe(0);
    expect(html).toContain("请先更新那台电脑上的 Tenon");
  });
});
