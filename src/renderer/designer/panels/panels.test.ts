import type { JsonValue, PluginContext } from "@tenonade/protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Method, Requests, Snapshot, ToPage as GitToPage } from "../../../../../plugins/git/src/messages";
import type { ToPage as FilesToPage } from "../../../../../plugins/files/src/messages";
import type { ToPage as RequestsToPage } from "../../../../../plugins/requests/src/messages";
import type { ToPage as TerminalToPage } from "../../../../../plugins/terminal/src/messages";
import { useDemo } from "../demo";
import { designHosts } from "../hosts";
import { openFiles } from "./files";
import { absolute, HOME, type Folder } from "./folder";
import { openGit } from "./git";
import { folderOf, type OpenProcess } from "./host";
import { buildFolder } from "./projects";
import { openRequests } from "./requests";
import { openTerminal } from "./terminal";

const tenon = `${HOME}/Developer/tenon`;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  useDemo.setState(useDemo.getInitialState(), true);
});

/** 打开一个面板，记下发给网页的消息。 */
function open<T>(process: OpenProcess, folder: Folder, context: Partial<PluginContext> = {}, daemon = designHosts()[0]!.daemon) {
  const sent: T[] = [];
  const panel = process({ daemon, folder, context: context as PluginContext }, async (message) => { sent.push(message as T); });
  return { sent, send: (message: object) => panel.receive(message as JsonValue), close: panel.close };
}

function git(folder: Folder) {
  const { sent, send } = open<{ data: string; last: boolean }>(openGit, folder);
  let id = 0;
  const messages = () => sent.map(({ data }) => data).join("\n").split("\n").flatMap((text) => { try { return [JSON.parse(text) as GitToPage]; } catch { return []; } });
  const call = <M extends Method>(method: M, params: Requests[M][0]) => {
    send({ id: ++id, method, params });
    return messages().find((message) => message.type === "reply" && message.id === id) as { result?: Requests[M][1]; error?: { code: string } };
  };
  const state = () => messages().findLast((message) => message.type === "snapshot")!.snapshot as Snapshot;
  call("start", {});
  return { call, state };
}
const paths = (snapshot: Snapshot, group: keyof Snapshot["groups"]) => snapshot.groups[group].files.map(({ path }) => path);

it("Git：暂存、提交后改动进入历史，推送默认分支要先确认", async () => {
  const { call, state } = git(buildFolder(tenon));
  expect(paths(state(), "unstaged")).toContain("src/auth/session.ts");
  expect(state().groups.staged.files.find(({ status }) => status === "renamed")).toMatchObject({ from: "docs/quick-start.md", path: "docs/getting-started.md" });
  expect(state().groups.unstaged.files.find(({ path }) => path === "src/auth/session.ts")).toMatchObject({ additions: 1, deletions: 2 });

  call("stage", { repo: ".", paths: ["src/auth/session.ts", "src/auth/code-login.ts"] });
  expect(paths(state(), "staged")).toEqual(expect.arrayContaining(["src/auth/session.ts", "src/auth/code-login.ts"]));
  expect(state().groups.staged.files.find(({ path }) => path === "src/auth/code-login.ts")).toMatchObject({ status: "added", additions: 71 });
  call("unstage", { repo: ".", paths: ["src/auth/session.ts"] });

  const { ahead } = state();
  call("commit", { repo: ".", message: "登录改成验证码", version: state().version });
  expect(state().op).toMatchObject({ kind: "commit", state: "running" });
  await vi.advanceTimersByTimeAsync(1500);
  expect(state()).toMatchObject({ ahead: ahead + 1, groups: { staged: { total: 0 } } });
  expect(paths(state(), "unstaged")).toContain("src/auth/session.ts");
  expect(call("log", { repo: ".", skip: 0 }).result!.commits[0]!.subject).toBe("登录改成验证码");

  expect(call("push", { repo: ".", plan: state().push!, confirmed: false }).error!.code).toBe("confirm");
  call("push", { repo: ".", plan: state().push!, confirmed: true });
  await vi.advanceTimersByTimeAsync(3500);
  expect(state()).toMatchObject({ ahead: 0, op: { state: "done" } });
});

it("Git：丢弃会还原文件，切换分支会盖掉改动时停下", async () => {
  const folder = buildFolder(tenon);
  const { call, state } = git(folder);
  call("switch", { repo: ".", branch: "release/0.9" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(state()).toMatchObject({ branch: "main", op: { state: "failed", code: "overwrite" } });
  const { stamp } = state().groups.unstaged.files.find(({ path }) => path === "docs/old-login.md")!;
  call("discard", { repo: ".", group: "unstaged", path: "docs/old-login.md", stamp });
  expect(folder.work.has("docs/old-login.md")).toBe(true);
  useDemo.setState({ failing: true });
  expect(call("stage", { repo: ".", paths: ["src/auth/session.ts"] }).error!.code).toBe("locked");
});

it("Git：标记解决冲突后可以完成合并", async () => {
  const { call, state } = git(buildFolder(`${HOME}/Developer/website`));
  const all = paths(state(), "conflicts");
  expect(all).toHaveLength(2);
  expect(call("stage", { repo: ".", paths: all }).error!.code).toBe("markers");
  await vi.advanceTimersByTimeAsync(6000);
  call("stage", { repo: ".", paths: all });
  expect(state().groups.conflicts.total).toBe(0);
  call("commit", { repo: ".", message: "合并", version: state().version });
  await vi.advanceTimersByTimeAsync(1500);
  expect(state().operation).toBeNull();
});

it("终端：退格、历史、运行中按 Ctrl-C、退出后重启", async () => {
  const { sent, send } = open<TerminalToPage>(openTerminal, buildFolder(tenon));
  const output = () => sent.flatMap((message) => message.type === "data" ? [message.data] : []).join("");
  const state = () => sent.findLast((message) => message.type === "state")!;
  const type = (data: string) => {
    sent.splice(0, sent.length, state());
    send({ type: "input", data });
  };
  send({ type: "start", cols: 80, rows: 24 });
  type("pwdd\x7f\r");
  expect(output()).toContain(tenon);
  type("\x1b[A\r");
  expect(output()).toContain(tenon);
  type("cd src/auth\r");
  type("cat code-login.ts\r");
  expect(output()).toContain("export async function request");
  type("vim\r");
  expect(output()).toContain("command not found: vim");
  type("git status\r");
  expect(output()).toContain("Your branch is ahead of 'origin/main' by 2 commits.");
  type("pnpm test\r");
  expect(state().busy).toBe(true);
  await vi.advanceTimersByTimeAsync(9000);
  expect(state().busy).toBe(false);
  expect(output()).toMatch(/32 passed[\s\S]*214 passed/);
  type("pnpm dev\r");
  await vi.advanceTimersByTimeAsync(9000);
  expect(state().busy).toBe(true);
  type("\x03");
  expect(state().busy).toBe(false);
  type("exit 3\r");
  expect(state().exit).toEqual({ code: 3 });
  send({ type: "restart", cols: 80, rows: 24 });
  expect(state().exit).toBeUndefined();
});

it("文件：大文件分段发送，读不了的说明原因", () => {
  const folder = buildFolder(tenon);
  const { sent, send } = open<FilesToPage>(openFiles, folder);
  send({ type: "open", id: 1, path: "fixtures/events.ndjson" });
  const chunks = sent.flatMap((message) => message.type === "chunk" ? [message] : []);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.map(({ last }) => last)).toEqual([...chunks.slice(1).map(() => false), true]);
  expect(chunks.map(({ data }) => atob(data)).join("")).toBe(folder.work.get("fixtures/events.ndjson"));
  for (const [path, reason] of [["/etc/hosts", "outside"], [".env.local", "denied"], ["src", "directory"], ["nope", "missing"]]) {
    send({ type: "open", id: 2, path });
    expect(sent.at(-1)).toMatchObject({ type: "fileFailed", reason });
  }
});

it("每个演示项目的仓库都读得出来，每个对话都列得出请求", async () => {
  useDemo.setState({ mode: "many" });
  for (const { daemon } of designHosts()) {
    for (const { path } of daemon.projects) {
      const folder = folderOf(daemon, path);
      expect(folder.path).toBe(absolute(path));
      if (folder.repos.length) git(folder);
    }
    for (const [sessionId, { session }] of daemon.sessions) {
      if (session.remote) continue;
      const { sent, close } = open<RequestsToPage>(openRequests, buildFolder(tenon), { sessionId }, daemon);
      await vi.advanceTimersByTimeAsync(500);
      close!("closed");
      expect(sent.at(-1)!.type).toBe("list");
    }
  }
});
