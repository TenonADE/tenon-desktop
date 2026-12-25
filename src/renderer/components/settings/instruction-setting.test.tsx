// 基础说明的开关显示那台电脑自己的取值。
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { useApp } from "@/state/store";
import { InstructionSetting } from "./instruction-setting";

function render(baseInstructions?: boolean) {
  const { local } = useApp.getInitialState().hosts;
  return renderToStaticMarkup(<InstructionSetting host={{ ...local, connection: { status: "open" }, baseInstructions }} />);
}

it("读到取值后可以开关，读到之前不能点", () => {
  expect(render(true)).toMatch(/<input[^>]*checked=""/);
  expect(render(false)).not.toContain('checked=""');
  expect(render(false)).not.toContain('disabled=""');
  expect(render()).toContain('disabled=""');
});
