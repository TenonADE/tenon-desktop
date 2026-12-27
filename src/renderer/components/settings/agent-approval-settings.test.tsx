// 设置里的 agent 审批开关：协商后才显示，只读连接下不能改。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { AgentApprovalSettings } from "./agent-approval-settings";

const initial = { ...useApp.getInitialState() };
const seed = (patch: Partial<HostState>) => {
  const state = useApp.getInitialState();
  state.hosts = { local: { ...state.hosts.local, ...patch } };
};
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const open = { features: { ...initial.hosts.local.features, agentApproval: true } };
const toggle = (html: string, label: string) => html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0];

describe("agent 审批开关", () => {
  it("未协商 agentApproval 时不显示", () => {
    seed({ ...open, features: { ...open.features, agentApproval: false } });
    expect(renderToStaticMarkup(<AgentApprovalSettings host={useApp.getInitialState().hosts.local} />)).not.toContain("Domo 审批");
  });

  it("显示普通会话和 Domo 两项及说明，按当前值勾选", () => {
    seed({ ...open, agentApproval: { sessions: false, superAgent: true, readOnly: false } });
    const html = renderToStaticMarkup(<AgentApprovalSettings host={useApp.getInitialState().hosts.local} />);
    expect(html).toContain("提问、密码、表单和网址确认始终交给你");
    expect(toggle(html, "普通对话的 Agent 审批")).not.toContain("checked");
    expect(toggle(html, "Domo 审批")).toContain("checked");
    expect(toggle(html, "Domo 审批")).not.toContain("disabled");
  });

  it("读取前开关不可用，没有修改权限时只读并说明", () => {
    seed(open);
    expect(toggle(renderToStaticMarkup(<AgentApprovalSettings host={useApp.getInitialState().hosts.local} />), "Domo 审批")).toContain("disabled");
    seed({ agentApproval: { sessions: false, superAgent: true, readOnly: true } });
    const html = renderToStaticMarkup(<AgentApprovalSettings host={useApp.getInitialState().hosts.local} />);
    expect(toggle(html, "普通对话的 Agent 审批")).toContain("disabled");
    expect(html).toContain("只能查看");
  });
});
