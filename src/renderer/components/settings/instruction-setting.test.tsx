// 基础说明的开关只列出支持它的电脑，每台显示自己的取值。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import { useApp } from "@/state/store";
import { InstructionSetting } from "./instruction-setting";

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

function render(instructionSettings: boolean, baseInstructions?: boolean) {
  const { local } = initial.hosts;
  useApp.getInitialState().hosts = { local: {
    ...local, connection: { status: "open" }, features: { ...local.features, instructionSettings }, baseInstructions,
  } };
  return renderToStaticMarkup(<InstructionSetting />);
}

it("读到取值后可以开关，读到之前不能点", () => {
  expect(render(true, true)).toMatch(/<input[^>]*checked=""/);
  expect(render(true, false)).not.toContain('checked=""');
  expect(render(true, false)).not.toContain('disabled=""');
  expect(render(true)).toContain('disabled=""');
});

it("电脑版本较旧时不显示", () => {
  expect(render(false, true)).toBe("");
});
