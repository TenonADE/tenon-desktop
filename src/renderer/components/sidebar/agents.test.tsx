import type { Session } from "@tenonade/protocol";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { selectSession } from "@/state/actions";
import { toggleExpanded } from "@/state/shell";
import { Agents } from "./agents";

vi.mock("@/theme", () => ({}));
vi.mock("@/state/actions", async load => ({ ...await load<typeof import("@/state/actions")>(), selectSession: vi.fn<typeof selectSession>() }));
vi.mock("@/state/shell", async load => ({ ...await load<typeof import("@/state/shell")>(), toggleExpanded: vi.fn<typeof toggleExpanded>() }));

// 展开按钮必须是整行对话按钮的同级元素。只取行的直接子项，嵌套时测试会失败。
let toggle: (() => void) | undefined;
vi.mock("./task-actions", () => ({
  TaskActions({ children, id }: { children: ReactNode; id: string }) {
    if (id === "d") Children.forEach(children, child => {
      if (isValidElement<{ onClick(): void }>(child) && child.type === "button") toggle = child.props.onClick;
    });
    return children;
  },
}));

const initial = useApp.getInitialState().sessions;
afterEach(() => {
  useApp.getInitialState().sessions = initial;
  toggle = undefined;
  vi.clearAllMocks();
});

it("话题数和小箭头是独立按钮，只展开话题，不打开 Domo；没有话题时不显示", () => {
  const session: Session = { type: "Session", id: "d", title: "发布", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} };
  useApp.getInitialState().sessions = { d: { ...emptySlice("d"), session }, t: { ...emptySlice("t"), session: { ...session, id: "t", title: "官网", topicOf: "d" } } };
  const render = (ids: string[]) => renderToStaticMarkup(
    <Agents agents={[{ id: "d", children: [] }]} topics={{ d: ids.map(id => ({ id, children: [] })) }} notes={new Map()} />,
  );
  expect(render([])).not.toContain("的话题");
  expect(toggle).toBeUndefined();
  const html = render(["t"]);
  expect(html).toMatch(/<\/button><button[^>]*aria-label="“发布”的话题" aria-expanded="false"[^>]*><span>1 个话题<\/span><svg[^>]*size-2.5/);
  toggle!();
  expect(toggleExpanded).toHaveBeenCalledExactlyOnceWith("topics:d");
  expect(selectSession).not.toHaveBeenCalled();
});
