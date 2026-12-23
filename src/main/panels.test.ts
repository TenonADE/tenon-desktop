// 面板网页的请求交给渲染进程，窗口刷新、崩溃或关闭后不能一直等下去。
import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { expect, it, vi } from "vitest";
import { servePanels } from "./panels";

const electron = vi.hoisted(() => ({ handle: undefined as unknown as (request: { url: string; method: string }) => Promise<Response>, created: [] as ((event: unknown, contents: unknown) => void)[] }));
vi.mock("electron", () => ({
  app: { on: (_name: string, listener: (event: unknown, contents: unknown) => void) => electron.created.push(listener) },
  ipcMain: { on() {} },
  protocol: { handle: (_scheme: string, handle: typeof electron.handle) => { electron.handle = handle; } },
  session: {},
}));

it.each(["did-navigate", "render-process-gone", "destroyed"])("%s 后结束等待中的请求，不影响其他窗口", async (event) => {
  const contents = Object.assign(new EventEmitter(), { send: vi.fn<WebContents["send"]>() });
  const other = new EventEmitter();
  electron.created.length = 0;
  servePanels(() => contents as unknown as WebContents);
  for (const each of [contents, other]) electron.created[0]!({}, each);
  const settled = vi.fn<() => void>();
  const response = electron.handle({ url: "tenon-panel://id/ui/index.html", method: "GET" });
  void response.then(settled);
  other.emit(event);
  await new Promise(setImmediate);
  expect(contents.send).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
  contents.emit(event);
  expect((await response).status).toBe(404);
});
