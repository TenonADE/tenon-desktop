// Git 面板的插件进程那一侧。消息和分段方式同 plugins/git/src。
import type { Failure, Group, Located, Method, Requests, ToPage, ToPlugin } from "../../../../../plugins/git/src/messages";
import { relativeTo } from "./folder";
import type { OpenProcess } from "./host";
import { GitFailure, type Repo } from "./repo";

const PART = 128 * 1024;
const GROUPS: Group[] = ["conflicts", "unstaged", "untracked", "staged"];

type Handlers = { [M in Method]: (params: Requests[M][0]) => Requests[M][1] | void };

export const openGit: OpenProcess = ({ folder }, push) => {
  const { repos } = folder!;
  let current: Repo | undefined;
  /** 上次发出的内容，没有变化就不重发。 */
  const sent = new Map<string, string>();

  const post = (message: ToPage) => {
    const text = JSON.stringify(message);
    for (let at = 0; at < text.length; at += PART) push({ data: text.slice(at, at + PART), last: at + PART >= text.length });
  };
  const postChanged = (message: ToPage) => {
    const text = JSON.stringify(message);
    if (sent.get(message.type) === text) return;
    sent.set(message.type, text);
    post(message);
  };
  const failureOf = (error: unknown): Failure => error instanceof GitFailure ? error.failure : { code: "failed", detail: String(error) };

  const scan = () => {
    const infos = repos.map(({ info }) => info).toSorted((a, b) => Number(b.changes > 0) - Number(a.changes > 0));
    current ??= repos.find(({ id }) => id === infos[0]?.id);
    // 真实上限是 50 个，这里小一些，演示列不全的提示。
    postChanged({ type: "repos", repos: infos, limited: repos.length > 12 });
  };
  const refresh = () => {
    if (!current) return;
    const { id, branch, pulls } = current;
    try {
      postChanged({ type: "snapshot", snapshot: current.snapshot() });
    } catch (error) {
      return postChanged({ type: "broken", repo: id, error: failureOf(error) });
    }
    postChanged({ type: "pullRequest", repo: id, branch, pullRequest: pulls.get(branch ?? "") ?? null });
  };
  const repo = (id: string): Repo => {
    const found = repos.find((item) => item.id === id);
    if (!found) throw new GitFailure({ code: "gone", detail: id });
    return found;
  };
  const select = (id: string) => {
    current = repo(id);
    sent.delete("snapshot");
    sent.delete("broken");
    refresh();
  };

  const locate = (path: string): Located => {
    const inside = relativeTo(folder!.path, path);
    if (inside === undefined) throw new GitFailure({ code: "outside", detail: path });
    const owner = repos.filter(({ prefix }) => inside.startsWith(prefix)).toSorted((a, b) => b.prefix.length - a.prefix.length)[0];
    if (!owner) throw new GitFailure({ code: "gone", detail: path });
    const file = inside.slice(owner.prefix.length);
    const groups = owner.groups();
    const group = GROUPS.find((name) => groups[name].some((entry) => entry.path === file));
    return { repo: owner.id, path: file, ...(group ? { group } : { commit: owner.lastCommit(file) }) };
  };

  const handlers: Handlers = {
    start({ repo: id }) {
      current = repos.find((item) => item.id === id);
      scan();
      if (current) select(current.id);
    },
    select: ({ repo: id }) => select(id),
    refresh() { scan(); refresh(); },
    scan,
    visible() {},
    diff: (params) => "commit" in params ? repo(params.repo).commitDiff(params.commit, params.path, params.from) : repo(params.repo).diff(params.group, params.path),
    stage: ({ repo: id, paths }) => repo(id).stage(paths),
    unstage: ({ repo: id, paths }) => repo(id).unstage(paths),
    discard: ({ repo: id, group, path, stamp }) => repo(id).discard(group, path, stamp),
    commit: ({ repo: id, message, version }) => repo(id).commit(message, version),
    push: ({ repo: id, plan, confirmed }) => repo(id).push(plan, confirmed),
    pull: ({ repo: id, branch }) => repo(id).pull(branch),
    fetch: ({ repo: id }) => repo(id).fetch(),
    switch: ({ repo: id, branch, remote }) => repo(id).switch(branch, remote),
    create: ({ repo: id, branch }) => repo(id).create(branch),
    cancel: ({ repo: id, op }) => repo(id).cancel(op),
    dismiss: ({ repo: id, op }) => repo(id).dismiss(op),
    log: ({ repo: id, skip }) => repo(id).log(skip),
    commitDetail: ({ repo: id, hash }) => repo(id).commitDetail(hash),
    branches: ({ repo: id }) => repo(id).branchList(),
    locate: ({ path }) => locate(path),
  };

  const unwatch = folder!.watch(refresh);
  return {
    receive(message) {
      const { id, method, params } = message as unknown as ToPlugin;
      try {
        // 操作改完就通知，最新状态先于回复到达网页。
        const result = (handlers[method] as (params: unknown) => unknown)(params) ?? null;
        post({ type: "reply", id, result });
      } catch (error) {
        post({ type: "reply", id, error: failureOf(error) });
      }
    },
    close: unwatch,
  };
};
