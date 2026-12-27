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
  type: "PluginInfo", enabled: true, status: "idle",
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

function links(plugins: PluginInfo[], remote?: Session["remote"], git = false) {
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...(remote && { remote }) };
  const state = useApp.getInitialState();
  state.hosts = { local: { ...state.hosts.local!, plugins, projects: [{ type: "Project", id: "p", deviceId: "d", name: "repo", path: "/repo",
    ...(git ? { repository: { id: "r", root: "/repo", worktree: false } } : { kind: "scratch" as const }) }] } };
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

it("Domo 目录的改动卡不跳 Git，已确认仓库的文件另有 Git 入口，项目外的文件不链接", () => {
  const docs = ["docs/a.md", "src/a.ts", "src/a.ts:3", "https://example.com"];
  expect(links([plugin])).toEqual(docs);
  expect(links([plugin], undefined, true)).toEqual([...docs, "在 Git 中查看 src/a.ts"]);
});

it("没有能打开的面板时只有网址是链接；Agent 在其他电脑上运行时照常", () => {
  expect(links([])).toEqual(["https://example.com"]);
  expect(links([{ ...plugin, enabled: false }])).toEqual(["https://example.com"]);
  expect(links([plugin], { peerId: "peer" })).toEqual(links([plugin]));
});
