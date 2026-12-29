// 设置里的两个协作开关：审批一项跟着协作置灰，旧版 Tenon 没有时不显示。
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { DelegationSettings } from "./delegation-settings";

function render(patch: Partial<HostState>) {
  const { local } = useApp.getInitialState().hosts;
  const html = renderToStaticMarkup(<DelegationSettings host={{ ...local, connection: { ...local.connection, status: "open" }, ...patch }} />);
  return (label: string) => html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0];
}

it("协作开着时两项都能改，按当前值勾选", () => {
  const toggle = render({ globalDelegationTools: true, requireApproval: false });
  expect(toggle("与其他 Agent 协作")).toContain("checked");
  expect(toggle("协作需要审批")).not.toMatch(/checked|disabled/);
});

it("协作关闭后审批一项置灰", () => {
  const toggle = render({ globalDelegationTools: false, requireApproval: true });
  expect(toggle("与其他 Agent 协作")).not.toContain("disabled");
  expect(toggle("协作需要审批")).toContain("disabled");
});

it("旧版 Tenon 不返回审批一项时不显示", () => {
  expect(render({ globalDelegationTools: true })("协作需要审批")).toBeUndefined();
});
