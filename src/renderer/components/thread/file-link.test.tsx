// 什么时候把文件名显示成链接。服务端渲染读取 store 的初始状态，测完还原。
import type { PluginInfo, Session, ToolItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { ChangesCard } from "./changes-card";
import { Markdown } from "./markdown";
import { ThreadContext } from "./scope";

// 主题模块加载时就要 document，这里的测试没有页面。
vi.mock("@/theme", () => ({}));

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const plugin: PluginInfo = {
  type: "PluginInfo", enabled: true, peer: false, status: "idle",
  manifest: {
    id: "files", name: "Files", version: "0.1.0", api: 1, entry: "main.mjs", activation: "onDemand",
    contributes: {
      panels: [{ id: "files", title: "Files", icon: "folder", kind: "web", entry: "ui/index.html", requires: "project" }],
      openers: [{ accepts: ["file", "diff"], panel: "files" }],
    },
  },
};
const edit: ToolItem = {
  type: "tool", id: "e", turnId: "t", status: "completed", kind: "edit", title: "Edit", rawInput: null, locations: [],
  content: ["/repo/src/a.ts", "/etc/hosts"].map((path) => ({ type: "diff", path, hunks: [], additions: 1, deletions: 0, truncated: false })),
};

function links(plugins: PluginInfo[], remote?: Session["remote"]) {
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...(remote && { remote }) };
  const state = useApp.getInitialState();
  state.hosts = { local: { ...state.hosts.local!, plugins, projects: [{ type: "Project", id: "p", deviceId: "d", name: "repo", path: "/repo" }] } };
  state.sessions = { s: { ...emptySlice("s"), hostId: "local", session, items: [edit] } };
  state.selectedId = "s";
  const html = renderToStaticMarkup(
    <ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}>
      <Markdown id="m" text={"[文档](docs/a.md) [`src/a.ts`](src/a.ts) `a.ts:3` `pnpm test` [网址](https://example.com)"} />
      <ChangesCard id="c" edits={[edit]} />
    </ThreadContext>,
  );
  return [...html.matchAll(/<a [^>]*?(?:title|href)="([^"#]+)"/g)].map(([, target]) => target);
}

it("能打开时，项目内的文件是链接，网址照旧，项目外的文件不是", () => {
  expect(links([plugin])).toEqual(["docs/a.md", "src/a.ts", "src/a.ts:3", "https://example.com", "/repo/src/a.ts"]);
});

it("没有能打开的面板，或任务在镜像运行时，只有网址是链接；远程执行照常", () => {
  expect(links([])).toEqual(["https://example.com"]);
  expect(links([{ ...plugin, enabled: false }])).toEqual(["https://example.com"]);
  expect(links([plugin], { peerId: "peer", workspaceProvider: "remote-hand" } as Session["remote"])).toEqual(["https://example.com"]);
  expect(links([plugin], { peerId: "peer" })).toEqual(links([plugin]));
});
