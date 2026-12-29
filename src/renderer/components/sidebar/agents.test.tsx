import type { Session } from "@tenonade/protocol";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp, type HostState } from "@/state/store";
import { newTopic, openSuperAgentSettings, selectSession } from "@/state/actions";
import { Agents } from "./agents";

vi.mock("@/theme", () => ({}));
vi.mock("@/state/actions", async load => ({
  ...await load<typeof import("@/state/actions")>(),
  newTopic: vi.fn<typeof newTopic>(),
  openSuperAgentSettings: vi.fn<typeof openSuperAgentSettings>(),
  selectSession: vi.fn<typeof selectSession>(),
}));

const tooltips: { content: ReactNode; onClick?: () => void }[] = [];
const menuItems: { label: string; onClick?: () => void }[] = [];
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip({ content, children }: { content: ReactNode; children: ReactElement<{ onClick?: () => void }> }) {
    tooltips.push({ content, onClick: children.props.onClick });
    return children;
  },
}));
vi.mock("@/components/ui/menu", async load => {
  const actual = await load<typeof import("@/components/ui/menu")>();
  return {
    ...actual,
    Menu: ({ children }: { children: ReactNode }) => children,
    MenuPopup: ({ children }: { children: ReactNode }) => <div data-context-menu>{children}</div>,
    MenuItem: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => {
      const text = Array.isArray(children) ? children.filter((item): item is string => typeof item === "string").join("") : typeof children === "string" ? children : "";
      menuItems.push({ label: text, onClick });
      return <div role="menuitem">{children}</div>;
    },
  };
});

const initialSessions = useApp.getInitialState().sessions;
const initialHosts = useApp.getInitialState().hosts;
afterEach(() => {
  useApp.getInitialState().sessions = initialSessions;
  useApp.getInitialState().hosts = initialHosts;
  tooltips.length = 0;
  menuItems.length = 0;
  vi.clearAllMocks();
});

const baseSession: Session = { type: "Session", id: "d", title: "发布", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} };

function setup(options: { online?: boolean; topics?: boolean; readOnly?: boolean } = {}) {
  const { online = true, topics = true, readOnly = false } = options;
  const host: HostState = {
    ...initialHosts.local,
    connection: { status: online ? "open" : "reconnecting" },
    features: { ...initialHosts.local.features, topics },
  };
  useApp.getInitialState().hosts = { ...initialHosts, local: host };
  const session: Session = { ...baseSession, readOnly };
  useApp.getInitialState().sessions = {
    d: { ...emptySlice("d"), session },
    t: { ...emptySlice("t"), session: { ...baseSession, id: "t", title: "官网", topicOf: "d" } },
  };
}

function renderAgents(ids: string[] = [], note?: string) {
  tooltips.length = 0;
  menuItems.length = 0;
  return renderToStaticMarkup(
    <Agents
      agents={[{ id: "d", children: [] }]}
      topics={{ d: ids.map(id => ({ id, children: [] })) }}
      notes={new Map(note === undefined ? [] : [["d", note]])}
    />,
  );
}

it("话题数和小箭头是独立按钮，没有话题时不显示", () => {
  setup();
  expect(renderAgents([])).not.toContain("的话题");
  const html = renderAgents(["t"]);
  // 话题展开按钮紧跟在整行对话按钮关闭标签之后，证明不是嵌套按钮。
  expect(html).toMatch(/<\/button><button[^>]*aria-label="“发布”的话题" aria-expanded="false"[^>]*><span>1 个话题<\/span><svg[^>]*size-2.5/);
  expect(selectSession).not.toHaveBeenCalled();
});

it("在线且支持 topics 时，Domo 行尾和右键菜单只有开话题和 Domo 设置，不暴露归档和改名", () => {
  setup({ online: true, topics: true });
  const html = renderAgents(["t"]);
  expect(html).toContain('aria-label="开话题"');
  expect(html).toContain('aria-label="Domo 设置"');
  // 新图标 ChatPlus 的加号路径。
  expect(html).toContain("M12 9.2v5.6M9.2 12h5.6");
  // 两行时行尾按钮上移到第一行中线，不挡住第二行话题数；标题行预留两个按钮宽度。
  expect(html).toContain("top:30%");
  expect(html).toContain("group-hover/row:pr-12");
  expect(html).not.toContain("归档");
  expect(html).not.toContain("改名");
  expect(html).not.toContain("更多操作");

  expect(tooltips.map(item => item.content)).toEqual(["开话题", "Domo 设置"]);
  expect(menuItems.map(item => item.label)).toEqual(["开话题", "Domo 设置"]);

  tooltips[0]!.onClick!();
  tooltips[1]!.onClick!();
  menuItems[0]!.onClick!();
  menuItems[1]!.onClick!();
  expect(newTopic).toHaveBeenCalledTimes(2);
  expect(newTopic).toHaveBeenCalledWith("d");
  expect(openSuperAgentSettings).toHaveBeenCalledTimes(2);
  expect(openSuperAgentSettings).toHaveBeenCalledWith("d");
});

it("离线或不支持 topics 时隐藏开话题，仅保留 Domo 设置，并缩小右侧让位", () => {
  setup({ online: false, topics: true });
  const offlineHtml = renderAgents();
  expect(offlineHtml).toContain("opacity-50");
  expect(offlineHtml).not.toContain('aria-label="开话题"');
  expect(offlineHtml).toContain('aria-label="Domo 设置"');
  expect(offlineHtml).toContain("group-hover/row:pr-6");
  expect(offlineHtml).not.toContain("group-hover/row:pr-12");
  expect(offlineHtml).not.toContain("top:30%");
  expect(menuItems.map(item => item.label)).toEqual(["Domo 设置"]);

  setup({ online: true, topics: false });
  const noTopicsHtml = renderAgents(["t"]);
  expect(noTopicsHtml).not.toContain("opacity-50");
  expect(noTopicsHtml).not.toContain('aria-label="开话题"');
  expect(noTopicsHtml).toContain('aria-label="Domo 设置"');
  expect(noTopicsHtml).toContain("group-hover/row:pr-6");
  expect(menuItems.map(item => item.label)).toEqual(["Domo 设置"]);
});
