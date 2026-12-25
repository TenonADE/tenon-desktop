// 基础说明的开关显示那台电脑自己的取值。
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { useApp } from "@/state/store";
import { InstructionSetting } from "./instruction-setting";

function render(base?: boolean, questionCards = false) {
  const { local } = useApp.getInitialState().hosts;
  const features = { ...local.features, instructionSettings: true, questionBatches: true, questionCards };
  return renderToStaticMarkup(<InstructionSetting host={{ ...local, features, connection: { status: "open" },
    instructionSettings: base === undefined ? undefined : { type: "InstructionSettings", base, questionCards } }} />);
}

it("只在协商提问卡开关后显示，和基础说明独立", () => {
  expect(render(true)).not.toContain("使用统一提问卡");
  const html = render(false, true);
  expect(html).toContain("260 tokens");
  expect(html).toMatch(/aria-label="使用统一提问卡"[^>]*checked=""/);
});

it("读到取值后可以开关，读到之前不能点", () => {
  expect(render(true)).toMatch(/<input[^>]*checked=""/);
  expect(render(false)).not.toContain('checked=""');
  expect(render(false)).not.toContain('disabled=""');
  expect(render()).toContain('disabled=""');
});
