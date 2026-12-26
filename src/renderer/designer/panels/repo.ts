// 假的 Git 仓库：提交、暂存区和工作区各是一份文件表，状态和 diff 都现算，操作真的会改它们。
import type {
  Branches, Commit, CommitDetail, Diff, ErrorCode, Failure, FailureCode, FileEntry, FileList, Group, Op, OpKind, Operation, PullRequest, PushPlan, RepoInfo, Snapshot,
} from "../../../../../plugins/git/src/messages";
import { useDemo } from "../demo";
import { countLines, patchOf, similarity } from "./diff";
import type { Content, Folder, Tree } from "./folder";

export interface FakeCommit {
  hash: string;
  author: string;
  at: number;
  subject: string;
  body: string;
  tag?: string;
  merge?: boolean;
  tree: Tree;
  parent: Tree;
}

/** 从新到旧。upstream 是远端分支名，例如 origin/main。 */
export interface Branch { commits: FakeCommit[]; upstream?: string; elsewhere?: boolean }

export class GitFailure extends Error {
  constructor(readonly failure: Failure) { super(failure.detail); }
}
const fail = (code: ErrorCode, detail = ""): never => { throw new GitFailure({ code, detail }); };

const MAX_FILES = 1000;
/** 真实上限是 2 MB，这里小一些，演示“文件太大”。 */
const MAX_DIFF = 100_000;
const PAGE = 50;
const EMPTY: Tree = new Map();

const cap = (files: FileEntry[]): FileList => ({ files: files.slice(0, MAX_FILES), total: files.length });

export function hashOf(text: string): string {
  let hash = "";
  for (let seed = 0; hash.length < 40; seed++) {
    let value = 2166136261 ^ seed;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    hash += (value >>> 0).toString(16).padStart(8, "0");
  }
  return hash;
}
const stampOf = (content: Content | undefined) => content === undefined ? "gone" : typeof content === "string" ? hashOf(content).slice(0, 16) : `${content.kind}-${content.size}`;

function changesOf(before: Tree, after: Tree): FileEntry[] {
  const files: FileEntry[] = [];
  for (const [path, content] of after) {
    const old = before.get(path);
    if (old !== content) files.push({ path, status: old === undefined ? "added" : "modified", stamp: `${stampOf(old)}:${stampOf(content)}`, canDiscard: false, ...countLines(old, content) });
  }
  for (const [path, content] of before) {
    if (!after.has(path)) files.push({ path, status: "deleted", stamp: `${stampOf(content)}:gone`, canDiscard: false, ...countLines(content, undefined) });
  }
  // 新增和删除的内容差不多时算改名。
  for (const file of files.filter(({ status }) => status === "added")) {
    const from = files.find(({ path, status }) => status === "deleted" && similarity(before.get(path)!, after.get(file.path)!) > 0.5);
    if (!from) continue;
    files.splice(files.indexOf(from), 1);
    Object.assign(file, { status: "renamed", from: from.path, ...countLines(before.get(from.path), after.get(file.path)) });
  }
  return files.toSorted((a, b) => a.path < b.path ? -1 : 1);
}

const publicCommit = ({ hash, author, at, subject }: FakeCommit, refs: string[] = []): Commit =>
  ({ hash, short: hash.slice(0, 7), author, date: new Date(at).toISOString(), refs, subject });

export class Repo {
  branches = new Map<string, Branch>();
  remotes = new Map<string, FakeCommit[]>();
  /** null 表示停在一个提交上。 */
  branch: string | null = "main";
  detached: FakeCommit[] = [];
  index: Map<string, Content> = new Map();
  conflicts = new Set<string>();
  /** 冲突文件解决后的内容。 */
  resolved: Record<string, string> = {};
  operation: Operation | null = null;
  pulls = new Map<string, PullRequest>();
  /** 读不出来的仓库，git 的原话。 */
  error?: string;
  op: Op | null = null;
  /** 第一次推送失败，再试就好。 */
  failNextPush = false;
  private nextOp = 0;
  private version = 0;
  private stop?: () => void;

  /** id 是相对项目文件夹的位置，项目自己是“.”。 */
  constructor(readonly folder: Folder, readonly id = ".", readonly kind: RepoInfo["kind"] = "root") {}

  get prefix() { return this.id === "." ? "" : this.id + "/"; }
  get commits() { return this.branch === null ? this.detached : this.branches.get(this.branch)?.commits ?? []; }
  get head(): Tree { return this.commits[0]?.tree ?? EMPTY; }

  get work(): Tree {
    const { folder, prefix } = this;
    const nested = folder.repos.filter((repo) => repo !== this && repo.prefix.startsWith(prefix)).map((repo) => repo.prefix);
    return new Map([...folder.work].filter(([path]) => path.startsWith(prefix) && !folder.isIgnored(path) && !nested.some((other) => path.startsWith(other)))
      .map(([path, content]) => [path.slice(prefix.length), content]));
  }

  private write(path: string, content: Content | undefined): void {
    if (content === undefined) this.folder.work.delete(this.prefix + path);
    else this.folder.work.set(this.prefix + path, content);
  }

  // —— 状态 ——

  groups(): Record<Group, FileEntry[]> {
    const { conflicts, index, work, head } = this;
    const staged = changesOf(head, index).filter(({ path }) => !conflicts.has(path));
    const tracked = new Map([...work].filter(([path]) => index.has(path)));
    const unstaged = changesOf(index, tracked).filter(({ path }) => !conflicts.has(path)).map((file) => ({ ...file, canDiscard: true }));
    const untracked = [...work].filter(([path]) => !index.has(path))
      .map(([path, content]): FileEntry => ({ path, status: "untracked", stamp: stampOf(content), canDiscard: true }));
    if (this.id === ".") {
      for (const repo of this.folder.repos) {
        if (repo.kind === "nested") untracked.push({ path: repo.prefix, status: "untracked", stamp: "", repository: true, canDiscard: false });
        else if (repo.kind === "submodule" && repo.count()) unstaged.push({ path: repo.id, status: "modified", stamp: "dirty", submodule: { commits: false, dirty: true }, canDiscard: false });
      }
    }
    return {
      conflicts: [...conflicts].map((path) => ({ path, status: "conflict", stamp: stampOf(work.get(path)), canDiscard: false })),
      staged, unstaged, untracked: untracked.toSorted((a, b) => a.path < b.path ? -1 : 1),
    };
  }

  count(): number {
    return this.error ? 0 : Object.values(this.groups()).reduce((sum, files) => sum + files.length, 0);
  }

  get info(): RepoInfo {
    return { id: this.id, name: this.id === "." ? this.folder.name : this.id, kind: this.kind, changes: this.count(), ...(this.error && { error: this.error }) };
  }

  /** 和远端相比多了、少了几个提交。 */
  get distance(): { ahead: number; behind: number } {
    const upstream = this.branch === null ? undefined : this.remotes.get(this.branches.get(this.branch)?.upstream ?? "");
    if (!upstream) return { ahead: 0, behind: 0 };
    return { ahead: this.commits.filter((commit) => !upstream.includes(commit)).length, behind: upstream.filter((commit) => !this.commits.includes(commit)).length };
  }

  private get pushPlan(): PushPlan | null {
    const { branch, commits: [head] } = this;
    if (!branch || !head || !this.remotes.size) return null;
    return { source: branch, head: head.hash, remote: "origin", branch, isDefault: branch === "main", setUpstream: this.upstream !== `origin/${branch}` };
  }

  get upstream(): string | null { return this.branch === null ? null : this.branches.get(this.branch)?.upstream ?? null; }

  snapshot(): Snapshot {
    if (this.error) return fail("failed", this.error);
    const groups = this.groups();
    return {
      repo: this.id, prefix: "", branch: this.branch, head: this.commits[0]?.hash ?? null, version: String(this.version),
      upstream: this.upstream, upstreamGone: !!this.upstream && !this.remotes.has(this.upstream), ...this.distance, operation: this.operation,
      groups: { conflicts: cap(groups.conflicts), staged: cap(groups.staged), unstaged: cap(groups.unstaged), untracked: cap(groups.untracked) },
      outsideStaged: 0, hasRemote: this.remotes.size > 0, push: this.pushPlan, op: this.op,
    };
  }

  // —— 读取 ——

  private entry(group: Group, path: string): FileEntry {
    return this.groups()[group].find((file) => file.path === path) ?? fail("gone", path);
  }

  private patch(path: string, before: Content | undefined, after: Content | undefined): Omit<Diff, "stamp"> {
    const patch = patchOf(path, before, after);
    return { patch: patch.slice(0, MAX_DIFF), truncated: patch.length > MAX_DIFF };
  }

  diff(group: Group, path: string): Diff {
    const { from = path, stamp } = this.entry(group, path);
    const [before, after] = group === "staged" ? [this.head, this.index] : [group === "conflicts" ? this.head : this.index, this.work];
    return { ...this.patch(path, before.get(from), after.get(path)), stamp };
  }

  private find(hash: string): FakeCommit {
    return [...this.branches.values()].flatMap(({ commits }) => commits).concat(this.detached).find((commit) => commit.hash === hash) ?? fail("gone");
  }

  private refsOf(commit: FakeCommit): string[] {
    return [
      ...[...this.branches].filter(([, { commits }]) => commits[0] === commit).map(([name]) => name === this.branch ? `HEAD -> ${name}` : name),
      ...[...this.remotes].filter(([, commits]) => commits[0] === commit).map(([name]) => name), ...(commit.tag ? [`tag: ${commit.tag}`] : []),
    ];
  }

  log(skip: number): { commits: Commit[]; more: boolean } {
    return { commits: this.commits.slice(skip, skip + PAGE).map((commit) => publicCommit(commit, this.refsOf(commit))), more: this.commits.length > skip + PAGE };
  }

  commitDetail(hash: string): CommitDetail {
    const commit = this.find(hash);
    return { ...publicCommit(commit, this.refsOf(commit)), body: commit.body, merge: !!commit.merge, files: cap(changesOf(commit.parent, commit.tree)) };
  }

  commitDiff(hash: string, path: string, from = path): Diff {
    const { parent, tree } = this.find(hash);
    return { ...this.patch(path, parent.get(from), tree.get(path)), stamp: "" };
  }

  lastCommit(path: string): Commit | undefined {
    const commit = this.commits.find(({ parent, tree }) => parent.get(path) !== tree.get(path));
    return commit && publicCommit(commit);
  }

  branchList(): Branches {
    return {
      local: [...this.branches].map(([name, { elsewhere = false }]) => ({ name, current: name === this.branch, elsewhere })),
      remote: [...this.remotes.keys()].map((name) => ({ name, remote: "origin", branch: name.slice("origin/".length) })).filter(({ branch }) => !this.branches.has(branch)),
    };
  }

  // —— 马上完成的操作 ——

  private ready(): void {
    if (this.op?.state === "running") fail("busy");
    if (useDemo.getState().failing) fail("locked", `fatal: Unable to create '${this.folder.path}/.git/index.lock': File exists.`);
  }

  private touched(): void {
    this.version++;
    this.folder.changed();
  }

  stage(paths: string[]): void {
    this.ready();
    const { work } = this;
    for (const path of paths.filter((item) => this.conflicts.has(item))) {
      if (!/^<{7} /m.test(String(work.get(path)))) continue;
      // 这里改不了文件，过几秒当作有人解决了冲突，再点一次就能标记。
      setTimeout(() => {
        this.write(path, this.resolved[path]);
        this.folder.changed();
      }, 5000);
      fail("markers", path);
    }
    for (const path of paths) {
      const content = work.get(path);
      if (content === undefined) this.index.delete(path);
      else this.index.set(path, content);
      this.conflicts.delete(path);
    }
    this.touched();
  }

  unstage(paths: string[]): void {
    this.ready();
    const { head } = this;
    const { staged } = this.groups();
    for (const path of paths.flatMap((item) => [item, staged.find((file) => file.path === item)?.from ?? item])) {
      const content = head.get(path);
      if (content === undefined) this.index.delete(path);
      else this.index.set(path, content);
    }
    this.touched();
  }

  discard(group: "unstaged" | "untracked", path: string, stamp: string): void {
    this.ready();
    if (this.entry(group, path).stamp !== stamp) fail("changed", path);
    this.write(path, group === "unstaged" ? this.index.get(path) : undefined);
    this.touched();
  }

  // —— 要等一会儿的操作 ——

  private start(kind: OpKind, ms: number, info: Pick<Op, "target" | "message">, broken: [output: string, code?: FailureCode] | undefined, work: () => void): void {
    if (this.op?.state === "running") fail("busy");
    const op: Op = this.op = { id: ++this.nextOp, kind, state: "running", output: "", ...info };
    const finish = (result: Partial<Op>) => {
      clearTimeout(timer);
      this.op = { ...op, ...result };
      this.touched();
    };
    const timer = setTimeout(() => {
      try {
        if (broken) fail(broken[1] ?? "failed", broken[0]);
        work();
        finish({ state: "done" });
      } catch (error) {
        const { code, detail } = (error as GitFailure).failure;
        finish({ state: "failed", output: detail, ...(code !== "failed" && { code: code as FailureCode }) });
      }
    }, ms);
    this.stop = () => finish({ state: "failed", code: "cancelled" });
    this.folder.changed();
  }

  cancel(id: number): void {
    if (this.op?.id === id && this.op.state === "running") this.stop?.();
  }

  dismiss(id: number): void {
    if (this.op?.id === id && this.op.state !== "running") this.op = null;
    this.folder.changed();
  }

  private offline(): [string, FailureCode] | undefined {
    if (useDemo.getState().failing) return ["ssh: connect to host git.example.com port 22: Operation timed out\nfatal: Could not read from remote repository.", "network"];
  }

  /** 换成另一份文件表。会盖掉没提交的改动时停下，其余改动带过去。 */
  private checkout(next: Tree): void {
    const { head, index, work } = this;
    const dirty = [...new Set([...head.keys(), ...index.keys(), ...work.keys()])].filter((path) => index.get(path) !== head.get(path) || work.get(path) !== index.get(path));
    const lost = dirty.filter((path) => next.get(path) !== head.get(path));
    if (lost.length) {
      fail("overwrite", `error: Your local changes to the following files would be overwritten by checkout:\n${lost.map((path) => `\t${path}\n`).join("")}Please commit your changes or stash them before you switch branches.\nAborting`);
    }
    for (const path of new Set([...head.keys(), ...next.keys()])) {
      const content = next.get(path);
      if (dirty.includes(path) || content === head.get(path)) continue;
      if (content === undefined) this.index.delete(path);
      else this.index.set(path, content);
      this.write(path, content);
    }
  }

  commit(message: string, version: string): void {
    if (version !== String(this.version)) fail("changed");
    const hook = useDemo.getState().failing ? ["> pnpm lint\n\nsrc/pages/Login.tsx:14:9 error  'timer' is assigned but never used\n\n1 problem\nhusky - pre-commit script failed (code 1)"] as [string] : undefined;
    this.start("commit", 1200, { message }, hook, () => {
      const [subject = "", ...body] = message.trim().split("\n");
      const at = Date.now();
      const commit: FakeCommit = {
        hash: hashOf(message + at), author: "Demo", at, subject, body: body.join("\n").trim(), tree: new Map(this.index), parent: this.head,
        merge: this.operation?.kind === "merge",
      };
      if (this.branch === null) this.detached = [commit, ...this.detached];
      else this.branches.set(this.branch, { ...this.branches.get(this.branch), commits: [commit, ...this.commits] });
      this.operation = null;
    });
  }

  push(plan: PushPlan, confirmed: boolean): void {
    if (JSON.stringify(plan) !== JSON.stringify(this.pushPlan)) fail("changed");
    if (plan.isDefault && !confirmed) fail("confirm");
    const { commits } = this;
    const once: [string, FailureCode] | undefined = this.failNextPush ? ["fatal: unable to access 'https://git.example.com/demo/tenon.git/': Could not resolve host: git.example.com", "network"] : undefined;
    this.failNextPush = false;
    this.start("push", 3000, { target: `origin/${plan.branch}` }, this.offline() ?? once, () => {
      if (this.distance.behind) fail("rejected", ` ! [rejected]        ${plan.branch} -> ${plan.branch} (fetch first)`);
      this.remotes.set(`origin/${plan.branch}`, commits);
      this.branches.set(plan.source, { ...this.branches.get(plan.source)!, upstream: `origin/${plan.branch}` });
      const pull = this.pulls.get(plan.source);
      if (pull) this.recheck(plan.source, pull);
    });
  }

  /** 检查从头跑一遍，过一会儿通过。 */
  recheck(branch: string, pull: PullRequest): void {
    this.pulls.set(branch, { ...pull, checks: pull.checks.map((check) => check.state === "skipped" ? check : { ...check, state: "pending" }) });
    setTimeout(() => {
      this.pulls.set(branch, { ...pull, checks: pull.checks.map((check) => check.state === "skipped" ? check : { ...check, state: "passed" }) });
      this.folder.changed();
    }, 12_000);
  }

  pull(branch: string): void {
    const { upstream } = this;
    if (branch !== this.branch) fail("changed");
    if (!upstream) return fail("gone");
    this.start("pull", 2500, { target: upstream }, this.offline(), () => {
      if (this.distance.ahead && this.distance.behind) fail("diverged", "fatal: Not possible to fast-forward, aborting.");
      const commits = this.remotes.get(upstream)!;
      if (!this.distance.behind) return;
      this.checkout(commits[0]!.tree);
      this.branches.set(branch, { ...this.branches.get(branch), commits });
    });
  }

  fetch(): void {
    this.start("fetch", 1500, {}, this.offline(), () => {});
  }

  switch(branch: string, remote?: string): void {
    const tracked = remote && `${remote}/${branch}`;
    const target = tracked ? { commits: this.remotes.get(tracked) ?? fail("gone", branch), upstream: tracked } : this.branches.get(branch) ?? fail("gone", branch);
    this.start("switch", 700, { target: branch }, undefined, () => {
      this.checkout(target.commits[0]!.tree);
      this.branches.set(branch, target);
      this.branch = branch;
    });
  }

  create(branch: string): void {
    if (/[\s~^:?*[\\]|^-|\.\.|\/$|^\//.test(branch)) fail("badBranch", `fatal: '${branch}' is not a valid branch name`);
    this.start("create", 500, { target: branch }, this.branches.has(branch) ? [`fatal: a branch named '${branch}' already exists`] : undefined, () => {
      this.branches.set(branch, { commits: this.commits });
      this.branch = branch;
    });
  }
}
