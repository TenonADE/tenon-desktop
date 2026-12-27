// 各演示项目的文件和仓库。对话里提到的文件和改动在这里都找得到。
import type { PullRequest } from "../../../../../plugins/git/src/messages";
import photo from "../../lib/mock/domo-photo.jpg?inline";
import { Folder, HOME, parseFiles, type Content, type Tree } from "./folder";
import { hashOf, Repo, type FakeCommit } from "./repo";
import blogText from "./samples/blog.txt?raw";
import genericText from "./samples/generic.txt?raw";
import handbookText from "./samples/handbook.txt?raw";
import landingText from "./samples/landing.txt?raw";
import mobileText from "./samples/mobile.txt?raw";
import tenonWorkText from "./samples/tenon-work.txt?raw";
import tenonText from "./samples/tenon.txt?raw";
import websiteText from "./samples/website.txt?raw";

/** undefined 表示没有这个文件。 */
type Files = Record<string, Content | undefined>;
/** before 是这次提交之前的内容。 */
interface Step { subject: string; body?: string; author?: string; hours: number; tag?: string; merge?: boolean; before?: Files }

const HOUR = 3_600_000;
const AUTHORS = ["Demo", "Mika", "Robin"];
const jpeg = photo.slice(photo.indexOf(",") + 1);
const image = (size = 3188): Content => ({ kind: "image", size, data: jpeg });

const range = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));

function patched(tree: Tree, files: Files): Map<string, Content> {
  const next = new Map(tree);
  for (const [path, content] of Object.entries(files)) {
    if (content === undefined) next.delete(path);
    else next.set(path, content);
  }
  return next;
}

/** 早些时候的提交，每次给一个文件加一行。 */
function fillers(tree: Tree, count: number): Step[] {
  const files = [...tree].flatMap(([path, content]) => {
    const lines = typeof content === "string" && content.length < 20_000 ? content.split("\n") : [];
    const long = lines.flatMap((line, at) => line.trim().length > 12 ? [at] : []);
    return long.length > 3 ? [{ path, lines, long }] : [];
  });
  return range(count, (i) => {
    const { path, lines, long } = files[(i * 5) % files.length]!;
    const name = path.slice(path.lastIndexOf("/") + 1);
    const subject = path.endsWith(".md") ? [`docs: 补充 ${name}`, `docs: 更正 ${name} 里的错字`][i % 2]!
      : [`fix: 修复 ${name} 的边界情况`, `refactor: 简化 ${name}`, `feat: ${name} 增加说明`][i % 3]!;
    return { subject, author: AUTHORS[(i * 2) % 3], hours: 120 + i * 9, before: { [path]: lines.toSpliced(long[i % long.length]!, 1).join("\n") } };
  });
}

/** 从现在的内容往回推每次提交。 */
function historyOf(head: Tree, steps: Step[]): FakeCommit[] {
  let tree = head;
  return steps.map(({ subject, body = "", author = "Demo", hours, tag, merge, before = {} }, i) => {
    const parent = i === steps.length - 1 ? new Map<string, Content>() : patched(tree, before);
    const commit = { hash: hashOf(`${subject}${i}${head.size}`), author, at: Date.now() - hours * HOUR, subject, body, tag, merge, tree, parent };
    tree = parent;
    return commit;
  });
}

/** 在已有提交上再加一个。 */
function added(commits: FakeCommit[], subject: string, hours: number, files: Files, body = ""): FakeCommit[] {
  const parent = commits[0]!.tree;
  return [{ hash: hashOf(subject + hours), author: "Mika", at: Date.now() - hours * HOUR, subject, body, tree: patched(parent, files), parent }, ...commits];
}

interface Start { id?: string; kind?: Repo["kind"]; branch?: string; steps?: Step[]; fill?: number }

/** 放好文件，建一个已经和远端同步的仓库。 */
function start(folder: Folder, files: Files, { id, kind, branch = "main", steps = [], fill = 6 }: Start = {}): Repo {
  const repo = new Repo(folder, id, kind);
  folder.repos.push(repo);
  const tree = patched(new Map(), files);
  const commits = historyOf(tree, [...steps, ...fillers(tree, fill), { subject: "初始提交", hours: 130 + fill * 9 }]);
  repo.branch = branch;
  repo.branches.set(branch, { commits, upstream: `origin/${branch}` });
  repo.remotes.set(`origin/${branch}`, commits);
  repo.index = new Map(tree);
  put(folder, files, repo.prefix);
  return repo;
}

function put(folder: Folder, files: Files, prefix = ""): void {
  for (const [path, content] of Object.entries(files)) {
    if (content === undefined) folder.work.delete(prefix + path);
    else folder.work.set(prefix + path, content);
  }
}

/** 没有暂存的改动。 */
const edit = (repo: Repo, files: Files) => put(repo.folder, files, repo.prefix);
/** 已经暂存的改动。 */
function stage(repo: Repo, files: Files): void {
  repo.index = patched(repo.index, files);
  edit(repo, files);
}

/** 让暂存区和文件回到最新提交。 */
function reset(repo: Repo): void {
  repo.index = new Map(repo.head);
  edit(repo, Object.fromEntries(repo.head));
}

/** 最近 count 个提交还没有推送。 */
function ahead(repo: Repo, count: number): void {
  repo.remotes.set(`origin/${repo.branch}`, repo.commits.slice(count));
}

type Check = PullRequest["checks"][number]["state"];
const pull = (project: string, number: number, title: string, checks: Record<string, Check>, more: Partial<PullRequest> = {}): PullRequest => {
  const url = `https://git.example.com/demo/${project}/pull/${number}`;
  return { number, title, url, state: "open", review: null, conflicting: false, checks: Object.entries(checks).map(([name, state]) => ({ name, state, url: `${url}/checks` })), ...more };
};

const swap = (files: Files, path: string, from: string, to: string) => ({ [path]: (files[path] as string).replace(from, () => to) });

const modules = (count: number): Files => Object.fromEntries(["react", "react-dom", "zustand", "vite", "vitest", "typescript", "oxlint", "scheduler", "csstype", "nanoid", "postcss", "picocolors"]
  .slice(0, count).flatMap((name) => [
    [`node_modules/${name}/package.json`, `{ "name": "${name}", "main": "index.js" }\n`],
    [`node_modules/${name}/index.js`, `module.exports = require("./dist/${name}.js");\n`],
  ]));

// —— tenon ——

const LIB: Record<string, string> = {
  attachments: "附件", branches: "分支", clipboard: "剪贴板", colors: "颜色", credits: "额度", dates: "日期", diff: "改动", drafts: "草稿", editors: "编辑器", emoji: "表情",
  events: "事件", filters: "筛选", groups: "分组", history: "历史", icons: "图标", keys: "快捷键", language: "语言", links: "链接", markdown: "Markdown", messages: "消息",
  notices: "通知", paths: "路径", permissions: "权限", projects: "项目", protocol: "协议", quota: "用量", scroll: "滚动", search: "搜索", storage: "本地存储", threads: "对话",
};

function libFiles(): Files {
  return Object.fromEntries(Object.entries(LIB).flatMap(([name, label]) => [
    [`src/lib/${name}.ts`, `// ${label}的读取、保存和删除。
const items = new Map<string, unknown>();

export function read<T>(key: string): T | undefined {
  return items.get(key) as T | undefined;
}

export function write(key: string, value: unknown) {
  items.set(key, value);
}

export function remove(key: string) {
  items.delete(key);
}
`],
    [`src/lib/${name}.test.ts`, `import { expect, it } from "vitest";
import { read, remove, write } from "./${name}";

it("保存以后可以读到${label}", () => {
  write("a", 1);
  expect(read("a")).toBe(1);
});

it("删除以后读不到${label}", () => {
  remove("a");
  expect(read("a")).toBeUndefined();
});
`],
  ]));
}

/** 依赖锁文件。版本全变，改动很大。 */
const lockFile = (minor: number) => `lockfileVersion: "9.0"\n\npackages:\n\n${range(1500, (i) => {
  const name = `${["core", "utils", "parser", "runtime", "types", "loader"][i % 6]}-${String(i).padStart(3, "0")}`;
  return `  '@demo/${name}@${1 + i % 9}.${minor}.${i % 7}':\n    resolution: {integrity: sha512-${hashOf(name + minor)}}\n    engines: {node: '>=${minor > 3 ? 24 : 22}'}\n`;
}).join("\n")}`;

const eventLog = () => range(9000, (i) =>
  `${JSON.stringify({ seq: i + 1, type: ["MessageDelta", "ToolUpdated", "Credit", "TurnEnded"][i % 4], thread: `t-${i % 40}`, at: 1_798_000_000 + i * 3, size: (i * 37) % 4096 })}\n`).join("");

function tenonHead(): Files {
  const files: Files = { ...parseFiles(tenonText), ...libFiles() };
  for (const i of range(80, (at) => at + 1)) files[`packages/p${i}/package.json`] = `{\n  "name": "@tenon/p${i}",\n  "version": "0.9.2",\n  "devDependencies": {\n    "vite": "8.4.4"\n  }\n}\n`;
  const guide = files["docs/getting-started.md"] as string;
  delete files["docs/getting-started.md"];
  return {
    ...files, "docs/quick-start.md": guide.slice(0, guide.indexOf("## 常见问题")), "pnpm-lock.yaml": lockFile(3), "public/avatar.jpg": image(2904),
    "docs/images/broken.png": { kind: "image", size: 96, data: btoa("not an image ".repeat(400)) }, "fixtures/events.ndjson": eventLog(),
    "fixtures/voice.m4a": { kind: "binary", size: 184_320 }, "public/fonts/mono.woff2": { kind: "binary", size: 68_412 },
  };
}

function tenonSteps(files: Files): Step[] {
  const older = Object.fromEntries(range(80, (i) => `packages/p${i + 1}/package.json`).concat("package.json")
    .map((path) => [path, (files[path] as string).replace(`"vite": "8.4.4"`, `"vite": "7.0.0"`)]));
  const connection = files["docs/connection.md"] as string;
  return [
    { subject: "fix: 断线重连后不再重复显示最后一条消息", hours: 3, body: "重连时服务端会从上次的位置重新补发，已经处理过的序号直接跳过。\n\n补了一条测试，模拟断开后收到重复事件。",
      before: swap(files, "src/renderer/lib/client.ts", " || event.seq <= sub.cursor", "") },
    { subject: "feat: 慢连接下按额度发送事件", author: "Mika", hours: 7, before: { "docs/connection.md": connection.replace(/## 额度[\s\S]*(?=## 断线重连)/, ""), "src/lib/credits.ts": undefined, "src/lib/credits.test.ts": undefined } },
    { subject: "Merge branch 'feat/sidebar'", hours: 26, merge: true, before: swap(files, "src/components/Sidebar.tsx", `          {unread && <span aria-label="未读" className="dot" />}\n`, "") },
    { subject: "chore: 全部包升级到 vite 8.4", author: "Robin", hours: 31, before: older },
    { subject: "release: 0.9.2", hours: 52, tag: "v0.9.2", before: swap(files, "CHANGELOG.md", "## 0.9.2\n\n- 断线重连后不再重复显示最后一条消息。\n- 右侧面板记住每个对话打开的标签。\n\n", "") },
    { subject: "docs: 说明怎么在另一台电脑上运行 Agent，并补上连接、权限和常见失败的处理办法", author: "Mika", hours: 75, before: { "docs/architecture.md": undefined } },
  ];
}

function tenon(folder: Folder): void {
  const files = tenonHead();
  const repo = start(folder, files, { steps: tenonSteps(files), fill: 70 });
  const base = repo.commits;
  ahead(repo, 2);
  const phone = added(added(base.slice(1), "feat: 手机号输入框自动分段", 20, {
    "src/components/PhoneInput.tsx": `/** 按 3-4-4 分段显示手机号。 */\nexport function PhoneInput({ value }: { value: string }) {\n  return <input inputMode="tel" value={value.replace(/(\\d{3})(\\d{4})(\\d+)/, "$1 $2 $3")} readOnly />;\n}\n`,
  }), "test: 补充手机号分段的用例", 18, { "src/components/PhoneInput.test.tsx": `import { it } from "vitest";\n\nit.todo("粘贴带空格的手机号");\n` });
  repo.branches.set("feat/phone-input", { commits: phone, upstream: "origin/feat/phone-input" });
  repo.remotes.set("origin/feat/phone-input", phone);
  repo.pulls.set("feat/phone-input", pull("tenon", 128, "手机号输入框自动分段", { lint: "passed", test: "passed", "build / macos": "passed", "build / windows": "skipped" }, { review: "approved" }));
  // 同一个文件两边都改过，直接切换会失败。
  const release = added(base.slice(4), "fix: 登录页按钮在小窗口里被遮住", 40, swap(files, "src/pages/Login.tsx", "<form action={submit}>", `<form action={submit} className="overflow-y-auto">`));
  repo.branches.set("release/0.9", { commits: release, upstream: "origin/release/0.9" });
  repo.remotes.set("origin/release/0.9", release);
  repo.branches.set("feat/ui", { commits: base.slice(1), upstream: "origin/feat/ui", elsewhere: true });
  repo.remotes.set("origin/feat/dark-theme", added(base.slice(3), "feat: 深色主题对比度达标", 60, { "src/styles/dark.css": `:root[data-theme="dark"] {\n  --accent: #d98461;\n}\n` }));

  const guide = parseFiles(tenonText)["docs/getting-started.md"]!;
  stage(repo, {
    "src/api/sms.ts": "export const send = (phone: string) => post(\"/sms/send\", { phone });\nexport const verify = (phone: string, code: string) => post(\"/sms/verify\", { phone, code });\n",
    ...swap(files, "src/pages/Login.tsx", "      <Password />\n      <Remember />\n", "      <Phone />\n      <Code />\n      <Resend after={60} />\n"),
    "docs/quick-start.md": undefined, "docs/getting-started.md": guide,
  });
  edit(repo, {
    ...swap(files, "src/auth/session.ts", "const TTL = 7;\nwrite(\"remember_plain\", \"1\");\n", "const TTL = 30;\n"),
    ...swap(files, "src/i18n/login.ts", "failed: \"登录失败\"", "failed: \"验证码不对，请重新输入\""),
    "public/avatar.jpg": image(), "pnpm-lock.yaml": lockFile(4), "docs/old-login.md": undefined, ...parseFiles(tenonWorkText),
  });

  const icons = start(folder, { "README.md": "# icons\n\n各端共用的图标。\n", "arrow.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" fill="none" stroke="#57534a" stroke-width="2"/></svg>\n` }, { id: "vendor/icons", kind: "submodule", fill: 0 });
  edit(icons, { "README.md": "# icons\n\n各端共用的图标，统一画在 24×24 的画布上。\n" });
  const playground = start(folder, { "README.md": "# playground\n\n试验用的小例子，不随主仓库提交。\n", "index.html": "<!doctype html>\n<title>试验</title>\n<p>这里可以随便改。</p>\n" }, { id: "examples/playground", kind: "nested", fill: 0 });
  edit(playground, { "index.html": "<!doctype html>\n<title>试验</title>\n<p>验证码倒计时：60</p>\n" });

  put(folder, {
    ...modules(12), "dist/app/index.html": "<!doctype html>\n<title>Tenon</title>\n", "dist/app/main.js": { kind: "binary", size: 1_204_224 },
    "logs/dev.log": { kind: "large", size: 48_300_032 }, ".env.local": { kind: "denied", size: 212 },
  });
  folder.ignored.push("node_modules", "dist", "logs", ".env.local");
  folder.denied = ["certs"];
  folder.extra = { "": [{ name: "shared", kind: "outside", link: true }], docs: [{ name: "drafts", kind: "dir" }] };
}

function tenonUi(folder: Folder): void {
  const files = tenonHead();
  const repo = start(folder, files, { steps: tenonSteps(files), fill: 40, branch: "feat/ui" });
  repo.branches.set("main", { commits: repo.commits, upstream: "origin/main", elsewhere: true });
  repo.remotes.set("origin/main", repo.commits);
  const sidebar = files["src/components/Sidebar.tsx"] as string;
  let commits = added(repo.commits, "style: 统一侧栏间距", 9, { "src/components/Sidebar.tsx": sidebar.replace("w-60", "w-64") });
  commits = added(commits, "feat: 侧栏显示未读圆点", 6, { "src/styles/app.css": (files["src/styles/app.css"] as string).replace("width: 6px;\n  height: 6px;", "width: 8px;\n  height: 8px;") });
  commits = added(commits, "fix: 深色主题下圆点看不清", 2, { "src/styles/dark.css": `:root[data-theme="dark"] .dot {\n  background: #d98461;\n}\n` });
  repo.branches.set("feat/ui", { commits, upstream: "origin/feat/ui" });
  reset(repo);
  ahead(repo, 3);
  const css = commits[0]!.tree.get("src/styles/app.css") as string;
  edit(repo, { "src/styles/app.css": css.replace("--space: 8px;", "--space: 12px;") });
  repo.pulls.set("feat/ui", pull("tenon", 131, "侧栏重新排版", { lint: "passed", test: "pending", "build / macos": "pending" }, { review: "required" }));
  repo.failNextPush = true;
  put(folder, modules(6));
  folder.ignored.push("node_modules");
}

// —— 其他项目 ——

const RESOLVED_PRICING = "  <h1>简单透明的价格</h1>\n  <p>按月付费，随时可以取消；按年付费省两个月。</p>\n";

function website(folder: Folder): void {
  const files: Files = { ...parseFiles(websiteText), "public/og.png": { kind: "binary", size: 48_102 } };
  const work = { "src/pages/pricing.astro": files["src/pages/pricing.astro"], "src/data/plans.json": files["src/data/plans.json"] };
  const ours = (work["src/pages/pricing.astro"] as string).replace(/<{7} HEAD\n([\s\S]*?)={7}\n[\s\S]*?>{7}.*\n/, "$1");
  const repo = start(folder, { ...files, "src/pages/pricing.astro": ours, ...swap(files, "src/data/plans.json", "\"price\": 68", "\"price\": 58") }, {
    fill: 14, steps: [{ subject: "feat: 首屏改成一句话介绍", hours: 5, before: swap(files, "src/pages/index.astro", "在一个窗口里用好多个编程 Agent</h1>", "你的编程 Agent 工作台</h1>") }],
  });
  const theirs = added(repo.commits.slice(1), "feat: 价格页改版，增加团队版试用", 30, swap(files, "src/data/plans.json", "一台电脑，不限对话", "一台电脑"));
  repo.branches.set("feat/pricing", { commits: theirs, upstream: "origin/feat/pricing" });
  repo.remotes.set("origin/feat/pricing", theirs);
  stage(repo, { "src/content/changelog/2026-12.md": `${files["src/content/changelog/2026-12.md"] as string}- 团队版可以试用 14 天。\n` });
  edit(repo, work);
  repo.conflicts = new Set(Object.keys(work));
  repo.resolved = { "src/pages/pricing.astro": (work["src/pages/pricing.astro"] as string).replace(/<{7} HEAD[\s\S]*>{7}.*\n/, RESOLVED_PRICING) };
  repo.operation = { kind: "merge", branch: "feat/pricing", message: "Merge branch 'feat/pricing'\n" };
  put(folder, modules(4));
  folder.ignored.push("node_modules", "dist");
}

function handbook(folder: Folder): void {
  put(folder, {
    ...parseFiles(handbookText), "图片/团队.jpg": image(), "附件/合同模板.docx": { kind: "binary", size: 38_912 }, "附件/培训录像.mp4": { kind: "large", size: 612_368_384 },
    "附件/二零二六年第四季度用户访谈记录与问题汇总（含后续跟进安排和负责人）.md": "# 用户访谈记录\n\n共访谈 12 人，问题集中在登录和远程连接。\n",
  });
  folder.extra = { "": [{ name: "待整理", kind: "dir" }] };
}

function mobile(folder: Folder): void {
  const files = parseFiles(mobileText);
  const repo = start(folder, files, { branch: "develop", fill: 58 });
  let remote = added(repo.commits, "fix: 重连等待时间最长 30 秒", 5, { "src/lib/offline.ts": "export const offline = () => !navigator.onLine;\n" });
  remote = added(remote, "feat: 列表下拉刷新", 4, swap(files, "src/theme.ts", "radius: 10", "radius: 12"));
  repo.remotes.set("origin/develop", added(remote, "docs: 说明怎么在真机上运行", 1, swap(files, "README.md", "- `pnpm test`：跑测试", "- `pnpm ios --device`：在真机上运行\n- `pnpm test`：跑测试")));
  edit(repo, { ...swap(files, "src/components/ThreadRow.tsx", "<Text>{thread.updatedAt}</Text>", "<Text style={{ color: theme.accent }}>{thread.updatedAt}</Text>"), "src/components/Badge.tsx": "export const Badge = () => null;\n" });
}

function mobileCi(folder: Folder): void {
  const files = parseFiles(mobileText);
  const repo = start(folder, files, { branch: "ci/mobile" });
  repo.remotes.set("origin/develop", repo.commits);
  const workflow = "name: mobile\non: [push]\njobs:\n  test:\n    runs-on: macos-15\n    timeout-minutes: 30\n    steps:\n      - run: pnpm install\n      - run: pnpm test\n";
  const commits = added(repo.commits, "ci: 每次推送都跑手机端测试", 2, { "ci/mobile.yml": workflow });
  repo.branches.set("ci/mobile", { commits, upstream: "origin/ci/mobile" });
  repo.remotes.set("origin/ci/mobile", commits);
  reset(repo);
  edit(repo, { "ci/mobile.yml": workflow.replace("minutes: 30", "minutes: 45") });
  repo.pulls.set("ci/mobile", pull("mobile", 42, "每次推送都跑手机端测试", { lint: "passed", "test / ios": "failed", "test / android": "passed" }, { review: "changes" }));
}

function landingPage(folder: Folder): void {
  const repo = start(folder, parseFiles(landingText), { branch: "feat/hero", fill: 3 });
  repo.branches.set("main", { commits: repo.commits.slice(1), upstream: "origin/main" });
  repo.remotes.set("origin/main", repo.commits.slice(1));
  repo.pulls.set("feat/hero", pull("landing", 7, "发布页首屏文案", { build: "passed" }, { review: "approved" }));
}

function blog(folder: Folder): void {
  const repo = start(folder, parseFiles(blogText), { fill: 2 });
  repo.branches.set("feat/reading-time", { commits: repo.commits });
  repo.branch = "feat/reading-time";
  edit(repo, { "src/reading-time.ts": "export const readingTime = (text: string) => Math.max(1, Math.ceil(text.length / 400));\n" });
}

const LONG = "src/features/enterprise-customer-onboarding/account-provisioning/components";

/** 其余项目用同一份文件，仓库状态各不相同。 */
function generic(folder: Folder): void {
  const { name } = folder;
  const files: Files = Object.fromEntries(Object.entries(parseFiles(genericText)).map(([path, text]) => [path, text.replaceAll("{name}", name)]));
  const simple = () => start(folder, files);
  const format = swap(files, "src/format.ts", "toFixed(2)", "toLocaleString(\"zh-CN\", { minimumFractionDigits: 2 })");
  switch (name) {
    case "客服机器人": case "notes": return put(folder, { "README.md": files["README.md"], "docs/部署.md": files["docs/部署.md"] });
    case "new-app": return void folder.repos.push(new Repo(folder));
    case "playground": {
      folder.repos.push(new Repo(folder));
      return put(folder, files);
    }
    case "mobile-app": {
      const repo = simple();
      const { commits } = repo;
      repo.remotes.set("origin/main", added(added(commits, "fix: 图标在安卓上错位", 6, { "src/icon.ts": "export const icon = 24;\n" }), "chore: 更新依赖", 3, { "src/deps.ts": "export {};\n" }));
      repo.branches.set("main", { commits: added(commits, "feat: 首页显示最近对话", 2, { "src/recent.ts": "export const RECENT = 5;\n" }), upstream: "origin/main" });
      return reset(repo);
    }
    case "design-system": {
      const repo = simple();
      repo.detached = repo.commits.slice(2);
      repo.branch = null;
      return reset(repo);
    }
    case "payment-service": {
      const models = (rate: number) => Object.fromEntries(range(1240, (i) => [`src/generated/model-${String(i + 1).padStart(4, "0")}.ts`, `export interface Model${i + 1} {\n  id: string;\n  rate: ${rate};\n}\n`]));
      const repo = start(folder, { ...files, ...models(1) }, { fill: 60 });
      edit(repo, models(2));
      for (const service of ["ledger", "refund", "invoice", "notify", "risk", "report", "webhook", "wallet", "coupon", "tax", "export", "admin", "audit"]) {
        const child = start(folder, { "README.md": `# ${service}\n`, "src/index.ts": `export const name = "${service}";\n` }, { id: `services/${service}`, kind: "nested", fill: 0 });
        if (service.length > 5) edit(child, { "README.md": `# ${service}\n\n负责 ${service} 相关的接口。\n` });
      }
      return;
    }
    case "数据看板": {
      simple().error = "fatal: bad object HEAD";
      return;
    }
    case "docs-site": {
      const repo = simple();
      repo.branches.set("docs/search", { commits: repo.commits, upstream: "origin/docs/search" });
      repo.branch = "docs/search";
      return edit(repo, format);
    }
    case "cli-tools": {
      const repo = simple();
      const path = "src/format.ts";
      edit(repo, { [path]: (files[path] as string).replace(/export const money.*\n/, (line) => `<<<<<<< HEAD\n${line}=======\n${format[path]!.match(/export const money.*\n/)![0]}>>>>>>> 3f2a91c (金额加上千分位)\n`) });
      repo.conflicts = new Set([path]);
      repo.resolved = { [path]: format[path]! };
      repo.detached = repo.commits;
      repo.branch = null;
      repo.operation = { kind: "rebase", branch: "feat/thousands", step: 2, total: 5, message: "金额加上千分位\n" };
      return;
    }
    case "analytics": {
      const repo = start(folder, files, { branch: "feat/funnel" });
      repo.pulls.set("feat/funnel", pull(name, 318, "漏斗分析支持按渠道拆分", { lint: "failed", test: "pending" }, { state: "draft", conflicting: true }));
      return edit(repo, format);
    }
    case "enterprise-customer-onboarding-and-account-provisioning-service": {
      const repo = simple();
      stage(repo, { [`${LONG}/EnterpriseCustomerOnboardingAccountProvisioningConfirmationDialogWithRetry.tsx`]: "export const Dialog = () => null;\n" });
      return edit(repo, Object.fromEntries(range(60, (i) => [`${LONG}/provisioning-step-${i + 1}-verification-and-approval-workflow.test.tsx`, `import { it } from "vitest";\n\nit.todo("第 ${i + 1} 步");\n`])));
    }
    case "shop": case "image-pipeline": return void simple();
    default: {
      const repo = start(folder, files, { branch: "feat/二零二六年度大促活动页面与后台配置系统-灰度发布-第二阶段" });
      return edit(repo, format);
    }
  }
}

/** Domo 自己的目录：记事和话题笔记。 */
function agentHome(folder: Folder): void {
  put(folder, {
    "MEMORY.md": "# 记住的事\n\n- 界面文字用中文，标识符用英文。\n- 每周五下午整理一次待办。\n",
    "topics/官网改版.md": "# 官网改版\n\n- [x] 首屏文案\n- [ ] 价格页合并冲突\n- [ ] 更新记录补到 12 月\n",
    "topics/登录改造.md": "# 登录改造\n\n改成手机验证码，60 秒后可以重发。\n",
  });
}

const BUILDERS: Record<string, (folder: Folder) => void> = {
  [`${HOME}/Developer/tenon`]: tenon, [`${HOME}/Developer/tenon-ui`]: tenonUi, [`${HOME}/Developer/website`]: website, [`${HOME}/Developer/handbook`]: handbook,
  [`${HOME}/Developer/blog`]: blog, [`${HOME}/mobile`]: mobile, [`${HOME}/mobile-ci`]: mobileCi, [`${HOME}/landing`]: landingPage,
};

export function buildFolder(path: string): Folder {
  const folder = new Folder(path);
  if (path.startsWith(`${HOME}/.tenon/agents/`)) agentHome(folder);
  // 临时对话的目录是空的。
  else if (!path.startsWith(`${HOME}/.tenon/`)) (BUILDERS[path] ?? generic)(folder);
  return folder;
}
