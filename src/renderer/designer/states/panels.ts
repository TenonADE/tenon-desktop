// 右侧边栏的文件、改动、终端、请求面板和用量页。假后端在 ../panels/，这里按需改它的数据。
import { useShell } from "../../state/shell";
import type { PullRequest, Snapshot } from "../../../../../plugins/git/src/messages";
import { newDraft } from "../../state/actions";
import { currentPlace, openTarget, updateTab, usePanels } from "../../state/panels";
import { useApp } from "../../state/store";
import { folderOf } from "../panels/host";
import { GitFailure, type Repo } from "../panels/repo";
import { usageDemo } from "../panels/usage";
import type { Stage } from "./kit/stage";
import type { DesignState, StateGroup } from "./kit/types";

/** 有改动、有分支的那个对话。 */
const CHAT = "登录改成验证码方式";
const TENON = "~/Developer/tenon";
const TENON_UI = "~/Developer/tenon-ui";

const folder = ({ local }: Stage, path = TENON) => folderOf(local, path);
const repoOf = (stage: Stage, path = TENON): Repo => folder(stage, path).repos[0]!;

type Message = { type?: string; method?: string };
/** 面板发出的某类消息一直没有回音。 */
const stall = ({ on }: Stage, match: (message: Message) => boolean) =>
  on("PluginPanelMessage", ({ payload }) => match(payload as Message) ? new Promise<never>(() => {}) : undefined);
/** 面板发出的某类消息发送失败。 */
const cut = ({ on }: Stage, match: (message: Message) => boolean, daemon?: Stage["local"]) =>
  on("PluginPanelMessage", ({ payload }) => {
    if (match(payload as Message)) throw new Error("连接已断开");
    return undefined;
  }, {}, daemon);

/** 打开面板。project 是项目 id 时在那个项目的新对话里打开。 */
async function open(stage: Stage, id: string, { chat = CHAT, project, wide }: { chat?: string; project?: string; wide?: boolean } = {}): Promise<void> {
  if (project) {
    await stage.until(() => useApp.getState().hosts.local!.projects.some((item) => item.id === project), "项目");
    newDraft({ hostId: "local", projectId: project });
  } else await stage.chat(chat);
  await stage.panel(id);
  if (wide) await stage.click("button", stage.t("panels.maximize"));
}

const q = JSON.stringify;
/** 点面板里的一个元素。 */
const tap = (stage: Stage, selector: string, nth = 0) =>
  stage.inPanel.run(`(() => { const node = [...document.querySelectorAll(${q(selector)})].at(${nth}); if (!node || node.disabled) return false; node.click(); return true; })()`);
/** 点文字里带这几个字的元素。 */
const tapText = (stage: Stage, selector: string, text: string) =>
  stage.inPanel.run(`(() => { const node = [...document.querySelectorAll(${q(selector)})].find((item) => item.textContent.includes(${q(text)})); if (!node || node.disabled) return false; node.click(); return true; })()`);
/** 滚到元素露出来。 */
const show = (stage: Stage, selector: string) =>
  stage.inPanel.run(`(() => { const node = [...document.querySelectorAll(${q(selector)})].at(-1); if (!node) return false; node.scrollIntoView({ block: "center" }); return true; })()`);
/** 面板里这么久以后消失的提示改成一直留着。 */
const keep = (stage: Stage, ms: number) =>
  stage.inPanel.run(`(() => { const later = window.setTimeout; window.setTimeout = (run, wait, ...rest) => wait === ${ms} ? 0 : later(run, wait, ...rest); return true; })()`);
/** 在面板里按键。 */
const key = (stage: Stage, target: string, init: KeyboardEventInit & { keyCode?: number }) =>
  stage.inPanel.run(`(() => { const node = ${target}; if (!node) return false; node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${q(init)} })); return true; })()`);

// —— 文件面板 ——

/** 打开文件面板并看某个文件。 */
async function file(stage: Stage, path: string, see: string): Promise<void> {
  await open(stage, "files", { wide: true });
  await stage.inPanel.see("README.md");
  openTarget({ type: "file", path });
  await stage.inPanel.see(see);
}
const viewing = (id: string, title: string, look: string, path: string, see: string, setup?: DesignState["setup"]): DesignState =>
  ({ id, title, look, setup, open: (stage) => file(stage, path, see) });
const put = (path: string, content: string): DesignState["setup"] => (stage) => void folder(stage).work.set(path, content);

async function find(stage: Stage, text: string): Promise<void> {
  await open(stage, "files");
  await stage.inPanel.see("README.md");
  await stage.inPanel.fill("按文件名查找", text);
}
/** 依次展开目录。 */
async function tree(stage: Stage, ...names: string[]): Promise<void> {
  await open(stage, "files");
  for (const name of names) await stage.inPanel.click("treeitem", name);
}

const DOC = `# 验证码登录

手机号加 6 位验证码，60 秒后可以重发。

![流程图](images/missing-flow.png)

## 步骤

1. 输入手机号，点“获取验证码”。
2. 输入收到的验证码。

| 情况 | 提示 |
| --- | --- |
| 验证码错误 | 验证码不对，请重新输入 |
| 验证码过期 | 请重新获取 |

\`\`\`ts
export const RESEND_AFTER = 60;
\`\`\`
`;

/** 演示截图：一块标题栏加几行内容。 */
const shot = (color: string, name: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="#f4f1ea"/><rect width="640" height="72" fill="${color}"/><text x="32" y="47" font-size="28" fill="#fff" font-family="sans-serif">${name}</text><g fill="#d9d3c7"><rect x="32" y="112" width="420" height="24" rx="8"/><rect x="32" y="156" width="560" height="24" rx="8"/><rect x="32" y="200" width="320" height="24" rx="8"/></g><rect x="32" y="300" width="180" height="56" rx="14" fill="${color}"/></svg>\n`;

/** 放一个带图集的网页和它引用的图片。 */
const page = (extra = ""): DesignState["setup"] => (stage) => {
  const { work } = folder(stage);
  const shots = [["home", "#5b7fd6", "首页"], ["login", "#c9704f", "登录页"], ["download", "#4f9a7c", "下载页"]] as const;
  for (const [slug, color, name] of shots) work.set(`docs/shots/${slug}.svg`, shot(color, name));
  work.set("docs/gallery.html", `<!doctype html>
<html lang="zh">
<head>
<style>
body { margin: 0; padding: 24px; font: 14px/1.6 system-ui; color: #2b2925; }
h1 { margin: 0 0 16px; font-size: 22px; }
main { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
button { padding: 0; border: 1px solid #ddd6c8; border-radius: 10px; overflow: hidden; background: none; cursor: zoom-in; }
main img { display: block; width: 100%; height: auto; }
</style>
</head>
<body>
<h1>发布截图</h1>
<main>
${shots.map(([slug, , name]) => `<button><img src="shots/${slug}.svg" alt="${name}"></button>`).join("\n")}
${extra}
</main>
</body>
</html>
`);
};
async function html(stage: Stage): Promise<void> {
  await file(stage, "docs/gallery.html", "gallery.html");
  await stage.inPanel.run(`!!document.querySelector(".html-preview, .body .note")`);
  await stage.sleep(500);
}

const files: DesignState[] = [
  {
    id: "panel-files-pick", title: "还没选文件", look: "左边是文件树，右边提示选一个文件",
    async open(stage) {
      await open(stage, "files", { wide: true });
      await stage.inPanel.see("选择一个文件查看内容");
    },
  },
  {
    id: "panel-files-loading", title: "文件树读取中", look: "文件树里写着“正在读取…”",
    setup: (stage) => stall(stage, ({ type }) => type === "list"),
    async open(stage) {
      await open(stage, "files", { wide: true });
      await stage.inPanel.see("正在读取");
    },
  },
  {
    id: "panel-files-loading-preview", title: "文件读取中", look: "右边预览区写着“正在读取…”",
    setup: (stage) => stall(stage, ({ type }) => type === "open"),
    open: (stage) => file(stage, "README.md", "正在读取"),
  },
  {
    id: "panel-files-loading-search", title: "正在查找文件", look: "搜索框下面写着“正在查找…”",
    setup: (stage) => stall(stage, ({ type }) => type === "find"),
    async open(stage) {
      await find(stage, "login");
      await stage.inPanel.see("正在查找");
    },
  },
  {
    id: "panel-files-search-result", title: "查找文件结果", look: "扁平的结果列表，匹配的字加粗",
    async open(stage) {
      await find(stage, "login");
      await stage.inPanel.see("Login.tsx");
    },
  },
  {
    id: "panel-files-search-result-none", title: "没找到文件", look: "搜索框下面写着“没有找到文件”",
    async open(stage) {
      await find(stage, "支付网关");
      await stage.inPanel.see("没有找到文件");
    },
  },
  {
    id: "panel-files-search-result-more", title: "查找结果太多", look: "结果列表下面提示只显示前 100 个",
    async open(stage) {
      await find(stage, "s");
      await stage.inPanel.see("只显示前 100 个");
    },
  },
  {
    id: "panel-files-disconnected", title: "查找时连接断开", look: "搜索状态行写着“连接已断开”",
    setup: (stage) => cut(stage, ({ type }) => type === "find"),
    async open(stage) {
      await find(stage, "login");
      await stage.inPanel.see("连接已断开");
    },
  },
  {
    id: "panel-files-empty-folder", title: "空文件夹", look: "展开的目录下写着“空文件夹”",
    async open(stage) {
      await tree(stage, "docs", "drafts");
      await stage.inPanel.see("空文件夹");
    },
  },
  {
    id: "panel-files-hidden", title: "目录内容全被忽略", look: "展开的目录下写着“内容已隐藏”，上方眼睛按钮可显示",
    setup(stage) {
      const project = folder(stage);
      project.work.set("coverage/report.log", "ok\n");
      project.ignored.push("coverage/report.log");
    },
    async open(stage) {
      await tree(stage, "coverage");
      await stage.inPanel.see("内容已隐藏");
    },
  },
  {
    id: "panel-files-unreadable", title: "目录读不出", look: "展开的目录下写着无法读取",
    async open(stage) {
      await tree(stage, "certs");
      await stage.inPanel.see("无法读取这个文件夹");
    },
  },
  viewing("panel-files-markdown", "Markdown 预览", "排版后的文档，读不到的图片显示占位", "docs/code-login.md", "验证码过期", put("docs/code-login.md", DOC)),
  {
    id: "panel-files-markdown-source", title: "Markdown 源码", look: "切换按钮停在“源码”",
    setup: put("docs/code-login.md", DOC),
    async open(stage) {
      await file(stage, "docs/code-login.md", "验证码过期");
      await stage.inPanel.click("button", "源码");
      await stage.inPanel.see("## 步骤");
    },
  },
  viewing("panel-files-markdown-large", "超大文档只有源码", "超过 512K 的 Markdown 没有预览切换，直接给源码", "docs/history.md", "# 更新记录",
    put("docs/history.md", "# 更新记录\n\n" + "- 修复断线后消息重复显示的问题，并补充对应的测试用例。\n".repeat(9000))),
  {
    id: "panel-files-truncated", title: "超长代码行截断", look: "压缩成一行的代码，超过一万字后用省略号结束",
    setup: put("public/vendor.min.js", "const t=[" + Array.from({ length: 3000 }, (_, i) => i).join(",") + "];"),
    async open(stage) {
      await file(stage, "public/vendor.min.js", "const t=[0,1");
      await stage.inPanel.run(`(() => { const pre = document.querySelector(".block pre"); for (let node = pre; node; node = node.parentElement) node.scrollLeft = 1e9; return pre.textContent.endsWith("…"); })()`);
    },
  },
  viewing("panel-files-empty-file", "空文件", "预览区写着“空文件”", "src/placeholder.ts", "空文件", put("src/placeholder.ts", "")),
  viewing("panel-files-binary", "二进制文件", "说明无法预览，写着大小", "fixtures/voice.m4a", "无法预览这种文件"),
  viewing("panel-files-large", "文件太大", "说明过大无法预览，写着大小", "logs/dev.log", "文件太大"),
  viewing("panel-files-denied", "没有权限读文件", "说明没有读取权限", ".env.local", "没有读取权限"),
  viewing("panel-files-bad-image", "图片损坏", "“图片无法显示”和大小", "docs/images/broken.png", "图片无法显示"),
  viewing("panel-files-gone-outside", "文件已不存在", "大字“找不到这个文件”加解释", "docs/removed-guide.md", "找不到这个文件"),
  viewing("panel-files-gone-outside-outside", "文件在目录之外", "说明只能看对话目录里的文件", "/Users/demo/Documents/notes.md", "不在当前对话的目录里"),
  viewing("panel-files-gone-outside-folder", "链接指向文件夹", "预览区写着“这是一个文件夹”", "src/auth", "这是一个文件夹"),
  viewing("panel-files-special-failed", "特殊文件", "说明无法预览这种文件", "run/agent.sock", "无法预览这种文件",
    (stage) => void folder(stage).work.set("run/agent.sock", { kind: "denied", size: 0, reason: "special" })),
  viewing("panel-files-special-failed-read", "文件读取失败", "预览区写着“读取失败”", "docs/notes.txt", "读取失败",
    (stage) => void folder(stage).work.set("docs/notes.txt", { kind: "denied", size: 0, reason: "failed" })),
  {
    id: "panel-files-html", title: "网页预览", look: "静态排版的网页，里面的图片排成图集", setup: page(),
    open: (stage) => html(stage),
  },
  {
    id: "panel-files-html-gallery", title: "图集放大看图", look: "点图集里的图片后弹出大图", setup: page(),
    async open(stage) {
      await html(stage);
      // 预览页隔离着，脚本点不进去，按坐标点第一张图。
      const inner = await stage.until(() => window.tenonDesign!.inPanel(`(() => { const box = document.querySelector(".html-preview")?.getBoundingClientRect(); return box && [box.x, box.y]; })()`), "预览位置") as [number, number];
      const outer = [...document.querySelectorAll("iframe")].find((node) => node.getBoundingClientRect().width > 0)!.getBoundingClientRect();
      await stage.sleep(400);
      await window.tenonDesign!.hover(outer.x + inner[0] + 120, outer.y + inner[1] + 160, true);
      await stage.sleep(300);
    },
  },
  {
    id: "panel-files-html-source", title: "网页源码", look: "网页切到“源码”", setup: page(),
    async open(stage) {
      await html(stage);
      await stage.inPanel.click("button", "源码");
      await stage.inPanel.see("<!doctype html>");
    },
  },
  {
    id: "panel-files-html-loading", title: "网页图片读取中", look: "图片读完之前预览区是空白的",
    setup(stage) {
      page()!(stage);
      stall(stage, ({ type }) => type === "image");
    },
    open: (stage) => html(stage),
  },
  {
    id: "panel-files-html-broken", title: "网页里图片读不到", look: "缺的图片位置显示替代文字",
    setup: page('<img src="shots/missing.png" alt="支付页（缺图）" width="320" height="200">'),
    open: (stage) => html(stage),
  },
  {
    id: "panel-files-html-update", title: "网页有更新可刷新", look: "预览上方出现“文件已更新，刷新预览”", setup: page(),
    async open(stage) {
      await html(stage);
      await stage.sleep(400);
      const project = folder(stage);
      project.work.set("docs/gallery.html", String(project.work.get("docs/gallery.html")).replace("发布截图", "发布截图（第二版）"));
      project.changed();
      await stage.inPanel.see("刷新预览");
    },
  },
  {
    id: "panel-files-copied", title: "复制成功", look: "复制按钮变成对勾",
    async open(stage) {
      await file(stage, "src/auth/session.ts", "session.ts");
      await keep(stage, 1200);
      await stage.inPanel.run(`(() => { navigator.clipboard.writeText = async () => {}; return true; })()`);
      await stage.inPanel.click("button", "复制路径");
      await stage.inPanel.run(`!!document.querySelector('[aria-label="已复制"]')`);
    },
  },
];

// —— 改动面板 ——

/** 打开改动面板，等列表读到 see。 */
async function git(stage: Stage, see = "未暂存", where: Parameters<typeof open>[2] = {}): Promise<void> {
  await open(stage, "git", where);
  await stage.inPanel.see(see);
}
const gitAt = (id: string, title: string, look: string, see: string, where: Parameters<typeof open>[2], more: Partial<DesignState> = {}): DesignState =>
  ({ id, title, look, ...more, open: (stage) => git(stage, see, where) });
/** 在读到的快照上改几项。 */
const patchSnapshot = (change: (snapshot: Snapshot) => Partial<Snapshot>): DesignState["setup"] => (stage) => {
  const repo = repoOf(stage);
  const read = repo.snapshot.bind(repo);
  repo.snapshot = () => {
    const snapshot = read();
    return { ...snapshot, ...change(snapshot) };
  };
};
const failing = (code: ConstructorParameters<typeof GitFailure>[0]["code"], note = "") => (): never => {
  throw new GitFailure({ code, detail: note });
};

/** 直接放一个操作进行到某一步。 */
function setOp(stage: Stage, op: Omit<NonNullable<Repo["op"]>, "id" | "output"> & { output?: string }, path = TENON): void {
  const repo = repoOf(stage, path);
  repo.op = { id: 1, output: "", ...op };
  repo.folder.changed();
}
const operating = (id: string, title: string, look: string, see: string, op: Parameters<typeof setOp>[1]): DesignState => ({
  id, title, look,
  async open(stage) {
    await git(stage);
    // 成功提示 5 秒消失。
    await keep(stage, 5000);
    setOp(stage, op);
    await stage.inPanel.see(see);
  },
});

const failed = (id: string, title: string, look: string, see: string, kind: NonNullable<Repo["op"]>["kind"], code?: NonNullable<Repo["op"]>["code"], output = ""): DesignState =>
  operating(id, title, look, see, { kind, state: "failed", code, output });

/** 展开一个改动看差异。 */
async function diff(stage: Stage, name: string, see: string): Promise<void> {
  await git(stage, "未暂存", { wide: true });
  await tapText(stage, ".file-name", name);
  await stage.inPanel.see(see);
  await show(stage, ".file-name[aria-expanded=true]");
}
const differs = (id: string, title: string, look: string, name: string, see: string, setup?: DesignState["setup"]): DesignState =>
  ({ id, title, look, setup, open: (stage) => diff(stage, name, see) });
const fakeDiff = (patch: string, truncated = false): DesignState["setup"] => (stage) => {
  const repo = repoOf(stage);
  repo.diff = (group, path) => ({ patch, truncated, stamp: repo.groups()[group].find((item) => item.path === path)!.stamp });
};

async function branches(stage: Stage, see: string, where: Parameters<typeof open>[2] = {}): Promise<void> {
  await git(stage, where.project ? "有冲突" : "未暂存", where);
  await tap(stage, ".picker.branch");
  await stage.inPanel.see(see);
}

async function history(stage: Stage, see: string, where: Parameters<typeof open>[2] = {}): Promise<void> {
  await git(stage, "历史", where);
  await tapText(stage, '[role="tab"]', "历史");
  await stage.inPanel.see(see);
}

async function commit(stage: Stage, subject: string, see: string): Promise<void> {
  await history(stage, "断线重连", { wide: true });
  await tapText(stage, ".commits button", subject);
  await stage.inPanel.see(see);
}

const card = (id: string, title: string, look: string, see: string, pull: Partial<PullRequest>, expand = false): DesignState => ({
  id, title, look,
  setup(stage) {
    const repo = repoOf(stage, TENON_UI);
    repo.pulls.set("feat/ui", { ...repo.pulls.get("feat/ui")!, ...pull });
  },
  async open(stage) {
    await git(stage, see, { project: "p-tenon-ui" });
    if (expand) await tap(stage, ".pull-request summary");
  },
});
const check = (name: string, state: PullRequest["checks"][number]["state"]) => ({ name, state, url: "https://git.example.com/demo/tenon/pull/131/checks" });

const changes: DesignState[] = [
  {
    id: "panel-git-loading", title: "读取仓库中", look: "面板中间写着“正在读取…”",
    setup: (stage) => stall(stage, ({ method }) => method === "start"),
    open: (stage) => git(stage, "正在读取"),
  },
  gitAt("panel-git-no-repo", "没有 git 仓库", "空提示和“重试”按钮", "没有 git 仓库", { project: "p-handbook" }),
  gitAt("panel-git-broken", "读不出仓库", "错误说明和 git 给出的详情", "bad object", {}, {
    // 只留主仓库，不然会先选中别的。
    setup(stage) {
      folder(stage).repos.splice(1);
      repoOf(stage).error = "fatal: bad object HEAD";
    },
  }),
  {
    id: "panel-git-groups", title: "改动分组", look: "冲突、已暂存、未暂存、未跟踪分组，带状态字和行内按钮", size: [1280, 1100],
    setup: patchSnapshot(({ groups }) => {
      const extra = (path: string, status: "conflict" | "copied" | "type", from?: string) => ({ path, status, from, stamp: "x", canDiscard: false });
      const add = (list: Snapshot["groups"]["staged"], ...items: ReturnType<typeof extra>[]) => ({ files: [...items, ...list.files], total: list.total + items.length });
      return { groups: {
        ...groups, conflicts: add(groups.conflicts, extra("src/config.ts", "conflict")),
        staged: add(groups.staged, extra("src/api/email.ts", "copied", "src/api/sms.ts"), extra("bin/deploy", "type")),
      } };
    }),
    open: (stage) => git(stage, "类型变化", { wide: true }),
  },
  {
    id: "panel-git-commit-box", title: "还没有暂存", look: "提交框旁提示先暂存要提交的文件",
    async open(stage) {
      await git(stage, "已暂存");
      await tapText(stage, ".group button", "全部取消");
      await stage.inPanel.see("先暂存要提交的文件");
    },
  },
  gitAt("panel-git-clean", "没有改动", "面板中间“没有未提交的改动”", "没有未提交的改动", { project: "p-many-6" }, { mode: "many" }),
  gitAt("panel-git-empty-repo", "仓库还没有提交", "改动页提示这个仓库还没有提交", "这个仓库还没有提交", { project: "p-many-9" }, {
    mode: "many", setup: (stage) => folder(stage, "~/Developer/playground").work.clear(),
  }),
  {
    id: "panel-git-empty-repo-history", title: "空仓库的历史", look: "历史页提示还没有提交", mode: "many",
    open: (stage) => history(stage, "就有了第一条历史", { project: "p-many-9" }),
  },
  {
    id: "panel-git-more-files", title: "改动文件太多", look: "列表末尾写着还有多少个文件没列出", mode: "many",
    async open(stage) {
      await git(stage, "没有列出", { project: "p-many-2" });
      await show(stage, ".more-files");
    },
  },
  gitAt("panel-git-prefix", "只显示子目录", "顶部说明只显示某个路径里的内容", "只显示 apps/web", {}, { setup: patchSnapshot(() => ({ prefix: "apps/web/" })) }),
  gitAt("panel-git-outside-staged", "目录外还有暂存", "提交框上方提示目录外的文件会一起提交", "当前目录之外还有", {}, { setup: patchSnapshot(() => ({ outsideStaged: 3 })) }),
  {
    id: "panel-git-repo-picker", title: "多仓库菜单", look: "仓库菜单列出子模块、独立仓库和改动数",
    async open(stage) {
      await git(stage);
      await tap(stage, ".picker");
      await stage.inPanel.see("vendor/icons");
    },
  },
  {
    id: "panel-git-repo-limited", title: "仓库只列一部分", look: "仓库菜单底部说明没有列全", mode: "many",
    async open(stage) {
      await git(stage, "历史", { project: "p-many-2" });
      await tap(stage, ".picker");
      await stage.inPanel.see("只列出了一部分仓库");
      await stage.inPanel.run(`(() => { const note = [...document.querySelectorAll("p.muted")].find((p) => p.textContent.includes("一部分仓库")); note?.scrollIntoView(); return !!note; })()`);
    },
  },
  {
    id: "panel-git-branch-menu", title: "分支菜单", look: "新建、查找、本地和远端分支，被占用的分支置灰",
    open: (stage) => branches(stage, "远端分支"),
  },
  {
    id: "panel-git-branch-menu-loading", title: "分支读取中", look: "分支菜单里转圈",
    setup: (stage) => stall(stage, ({ method }) => method === "branches"),
    open: (stage) => branches(stage, "查找分支").catch(() => stage.inPanel.run(`!!document.querySelector('input[aria-label="查找分支"]')`)),
  },
  {
    id: "panel-git-branch-menu-error", title: "分支读取出错", look: "分支菜单里显示 git 的报错",
    setup: (stage) => void (repoOf(stage).branchList = failing("failed", "fatal: unable to read refs: Permission denied")),
    open: (stage) => branches(stage, "unable to read refs"),
  },
  {
    id: "panel-git-branch-menu-none", title: "没找到分支", look: "查找后菜单里写着“没有找到分支”",
    async open(stage) {
      await branches(stage, "远端分支");
      await stage.inPanel.fill("查找分支", "payment");
      await stage.inPanel.see("没有找到分支");
    },
  },
  {
    id: "panel-git-branch-menu-locked", title: "操作中不能换分支", look: "分支菜单全部置灰，提示先完成正在进行的操作",
    open: (stage) => branches(stage, "先完成或放弃", { project: "p-site" }),
  },
  gitAt("panel-git-detached", "停在某个提交上", "分支名显示短编号，下面有警告条", "不在任何分支上", { project: "p-many-1" }, { mode: "many" }),
  gitAt("panel-git-upstream-gone", "远端分支已删除", "提示条写着远端分支已不存在", "已不存在", { project: "p-many-4" }, { mode: "many" }),
  gitAt("panel-git-no-remote", "没有远端", "推送和拉取按钮不出现", "未暂存", {}, {
    setup(stage) {
      const repo = repoOf(stage);
      repo.remotes.clear();
      for (const branch of repo.branches.values()) delete branch.upstream;
    },
  }),
  gitAt("panel-git-sync-states", "领先远端", "推送按钮带提交数，拉取可点", "推送", {}),
  gitAt("panel-git-sync-states-publish", "分支还没发布", "只有“发布分支”按钮", "发布分支", {}, {
    setup(stage) {
      const repo = repoOf(stage);
      delete repo.branches.get("main")!.upstream;
      repo.remotes.delete("origin/main");
    },
  }),
  gitAt("panel-git-diverged", "本地远端分叉", "警告条说明无法直接推拉，按钮置灰", "无法直接推送或拉取", { project: "p-many-0" }, { mode: "many" }),
  {
    id: "panel-git-push-confirm", title: "推送默认分支确认", look: "确认弹窗说明提交会直接进主线",
    async open(stage) {
      await git(stage);
      await tap(stage, '.sync button[aria-label^="推送"]');
      await stage.inPanel.see("这是默认分支");
    },
  },
  operating("panel-git-op-running", "git 操作进行中", "顶部条转圈，带“停止”按钮", "正在推送", { kind: "push", state: "running", target: "origin/main" }),
  operating("panel-git-op-done", "git 操作成功", "绿色成功条", "已推送到", { kind: "push", state: "done", target: "origin/main" }),
  failed("panel-git-op-failed", "推送失败：网络", "错误条：标题、原因和 git 输出", "连不上远端", "push", "network",
    "ssh: connect to host git.example.com port 22: Operation timed out\nfatal: Could not read from remote repository."),
  failed("panel-git-op-failed-overwrite", "切换分支会盖改动", "错误条说明有改动会被覆盖，列出文件", "会被覆盖", "switch", "overwrite",
    "error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/pages/Login.tsx\nPlease commit your changes or stash them before you switch branches.\nAborting"),
  failed("panel-git-op-failed-rejected", "推送被拒", "错误条提示先拉取再推送", "请先拉取", "push", "rejected", " ! [rejected]        main -> main (fetch first)"),
  failed("panel-git-op-failed-diverged", "拉取时已分叉", "错误条说明不能直接接上", "不能直接接上", "pull", "diverged", "fatal: Not possible to fast-forward, aborting."),
  failed("panel-git-op-failed-locked", "仓库被锁住", "错误条提示另一个 git 操作正在进行", "另一个 git 操作", "commit", "locked",
    "fatal: Unable to create '/Users/demo/Developer/tenon/.git/index.lock': File exists."),
  failed("panel-git-op-failed-hook", "提交钩子失败", "错误条只有标题和钩子输出", "husky", "commit", undefined,
    "> pnpm lint\n\nsrc/pages/Login.tsx:14:9 error  'timer' is assigned but never used\n\n1 problem\nhusky - pre-commit script failed (code 1)"),
  failed("panel-git-op-failed-cancelled", "操作已停止", "错误条写着已停止", "已停止", "fetch", "cancelled"),
  failed("panel-git-op-failed-auth", "推送需要登录", "错误条说明先在终端登录一次", "需要登录", "push", "auth", "git@git.example.com: Permission denied (publickey)."),
  failed("panel-git-op-failed-auth-host", "远端身份未确认", "错误条说明先在终端确认远端身份", "确认过远端的身份", "push", "hostKey", "Host key verification failed."),
  failed("panel-git-op-failed-auth-identity", "没设置提交者", "错误条说明先设置姓名和邮箱", "还没有设置提交者", "commit", "identity", "Author identity unknown"),
  failed("panel-git-op-failed-auth-switched", "拉取时换了分支", "错误条说明已停下，没改动文件", "拉取期间切换了分支", "pull", "switched"),
  gitAt("panel-git-op-failed-auth-nogit", "电脑没装 git", "面板中间说明没有安装 git", "没有安装 git", {}, { setup: (stage) => void (repoOf(stage).snapshot = failing("noGit")) }),
  {
    id: "panel-git-inline-errors", title: "冲突标记还在", look: "点“标为已解决”后出现一条错误提示", mode: "daily",
    async open(stage) {
      await git(stage, "有冲突", { project: "p-site" });
      await tap(stage, 'button[aria-label^="标为已解决"]');
      await stage.inPanel.see("冲突标记");
    },
  },
  {
    id: "panel-git-inline-errors-branch", title: "分支名不可用", look: "新建分支后提示名称里不能有空格等符号",
    async open(stage) {
      await branches(stage, "远端分支");
      await tapText(stage, ".item", "新建分支");
      await stage.inPanel.fill("分支名称", "fix login page");
      await stage.inPanel.click("button", "新建");
      await stage.inPanel.see("分支名称不可用");
    },
  },
  {
    id: "panel-git-operation", title: "变基进行中", look: "顶部说明条写着步数和冲突数，没有提交框", mode: "many",
    open: (stage) => git(stage, "正在变基", { project: "p-many-5" }),
  },
  gitAt("panel-git-conflict", "合并有冲突", "冲突分组在最上面，提交按钮提示先解决冲突", "先解决冲突", { project: "p-site" }),
  gitAt("panel-git-conflict-resolved", "冲突已解决", "提交按钮变成“完成合并”", "完成合并", { project: "p-site" }, {
    setup: (stage) => repoOf(stage, "~/Developer/website").conflicts.clear(),
  }),
  {
    id: "panel-git-discard", title: "丢弃确认", look: "说明丢弃后找不回来",
    async open(stage) {
      await git(stage);
      await stage.inPanel.click("button", /^丢弃改动 src\/auth/);
      await stage.inPanel.see("无法撤销");
    },
  },
  {
    id: "panel-git-discard-new", title: "删除新文件确认", look: "说明新文件会从磁盘上永久删除",
    async open(stage) {
      await git(stage);
      await tap(stage, 'button[aria-label^="删除文件"]');
      await stage.inPanel.see("永久删除");
    },
  },
  {
    id: "panel-git-discard-restore", title: "恢复已删除确认", look: "确认恢复被删掉的文件",
    async open(stage) {
      await git(stage);
      await tap(stage, 'button[aria-label^="恢复文件"]');
      await stage.inPanel.see("会恢复成");
    },
  },
  differs("panel-git-diff-special", "二进制文件的差异", "展开后只有一行说明", "avatar.jpg", "二进制"),
  differs("panel-git-diff-special-submodule", "子模块里有改动", "说明要切到子模块里提交", "icons", "切换到这个子模块",
    fakeDiff("@@ -1 +1 @@\n-Subproject commit 3f2a91c04b7d\n+Subproject commit 3f2a91c04b7d-dirty\n")),
  differs("panel-git-diff-special-repo", "另一个独立仓库", "说明要在上方切换过去看", "playground", "另一个独立的仓库"),
  differs("panel-git-diff-special-mode", "只改了权限", "说明文件权限从什么变成什么", "session.ts", "100755",
    fakeDiff("diff --git a/a b/a\nold mode 100644\nnew mode 100755\n")),
  differs("panel-git-diff-special-none", "内容没有变化", "展开后说明没有可显示的差异", "session.ts", "session.ts", fakeDiff("")),
  differs("panel-git-diff-special-large", "差异太大", "差异下面说明太大，只显示一部分", "session.ts", "const value1",
    fakeDiff("@@ -1,3 +1,3 @@\n-const value1 = 1;\n+const value1 = 2;\n export {};\n", true)),
  {
    id: "panel-git-diff-special-fold", title: "长差异折叠", look: "300 行后是“显示更多”按钮",
    async open(stage) {
      await diff(stage, "pnpm-lock.yaml", "packages");
      await show(stage, ".diff .more");
    },
  },
  differs("panel-git-diff-loading-error", "差异读取中", "展开的文件下面转圈", "session.ts", "session.ts",
    (stage) => stall(stage, ({ method }) => method === "diff")),
  differs("panel-git-diff-loading-error-failed", "差异读取失败", "展开的文件下面是错误原文", "session.ts", "unable to read",
    (stage) => void (repoOf(stage).diff = failing("failed", "error: unable to read 3f2a91c04b7d: Input/output error"))),
  {
    id: "panel-git-not-changed", title: "链接指向未改文件", look: "提示这个文件没有改动，可看最近一次提交",
    async open(stage) {
      await git(stage);
      openTarget({ type: "diff", path: "README.md" });
      await stage.inPanel.see("没有未提交的改动");
    },
  },
  {
    id: "panel-git-history", title: "提交历史", look: "提交列表，末尾“显示更早的提交”",
    async open(stage) {
      await history(stage, "断线重连", { wide: true });
    },
  },
  {
    id: "panel-git-history-more", title: "历史末尾加载更早", look: "列表底部的“显示更早的提交”按钮",
    async open(stage) {
      await history(stage, "显示更早的提交", { wide: true });
      await show(stage, "button.more");
    },
  },
  {
    id: "panel-git-history-loading", title: "历史读取中", look: "历史页中间转圈",
    setup: (stage) => stall(stage, ({ method }) => method === "log"),
    async open(stage) {
      await history(stage, "历史");
      await stage.inPanel.run(`!!document.querySelector('[data-scroll="history"] .loading')`);
    },
  },
  {
    id: "panel-git-history-error", title: "历史读取失败", look: "历史页显示“操作失败”和报错",
    setup: (stage) => void (repoOf(stage).log = failing("failed", "fatal: your current branch appears to be broken")),
    open: (stage) => history(stage, "appears to be broken"),
  },
  { id: "panel-git-commit-detail", title: "提交详情", look: "标题、说明、作者和改动文件，顶部可返回", open: (stage) => commit(stage, "断线重连", "个文件") },
  { id: "panel-git-commit-detail-merge", title: "合并提交详情", look: "多一行说明只显示相对第一个上级的改动", open: (stage) => commit(stage, "Merge branch", "合并提交，显示") },
  {
    id: "panel-git-commit-detail-empty", title: "提交没改文件", look: "详情里写着这个提交没有改动文件",
    setup(stage) {
      const repo = repoOf(stage);
      const read = repo.commitDetail.bind(repo);
      repo.commitDetail = (hash) => ({ ...read(hash), files: { files: [], total: 0 } });
    },
    open: (stage) => commit(stage, "断线重连", "没有改动文件"),
  },
  card("panel-git-pr-card", "合并请求：等审查", "卡片写着等待审查、检查进行中", "等待审查", {}),
  card("panel-git-pr-card-approved", "合并请求：已通过", "审查通过、检查全过", "侧栏重新排版", { review: "approved", checks: [check("lint", "passed"), check("test", "passed")] }),
  card("panel-git-pr-card-failed", "合并请求：有问题", "草稿、要求修改、有冲突、检查失败并展开明细", "侧栏重新排版",
    { state: "draft", review: "changes", conflicting: true, checks: [check("lint", "passed"), check("test", "failed"), check("build / macos", "pending")] }, true),
];

// —— 终端面板 ——

async function terminal(stage: Stage, chat?: string): Promise<void> {
  await open(stage, "terminal", { chat, wide: true });
  await stage.inPanel.run(`!!document.querySelector(".xterm-rows, .xterm-screen")`);
  await stage.sleep(400);
}
/** 敲一条命令。 */
async function run(stage: Stage, command: string): Promise<void> {
  await stage.inPanel.fill("终端输入", command);
  await key(stage, `document.querySelector('textarea[aria-label="终端输入"]')`, { key: "Enter", code: "Enter", keyCode: 13 });
  await stage.sleep(300);
}
async function search(stage: Stage, text: string, see: string): Promise<void> {
  await terminal(stage);
  await run(stage, "git status");
  await key(stage, "window", { key: "f", metaKey: true });
  await stage.inPanel.fill("查找", text);
  await stage.inPanel.see(see);
}

const shell: DesignState[] = [
  {
    id: "panel-term-remote", title: "另一台电脑的终端", look: "标签标题带电脑名",
    async open(stage) {
      await terminal(stage, "检查移动端构建");
      await stage.see(/MacBook · 终端/);
    },
  },
  { id: "panel-term-search", title: "终端内查找", look: "查找条显示第几个、共几个", open: (stage) => search(stage, "src", "1/") },
  { id: "panel-term-search-none", title: "终端查找无结果", look: "查找条写着“没有结果”", open: (stage) => search(stage, "payment", "没有结果") },
  {
    id: "panel-term-exited", title: "终端已退出", look: "底部条写着退出码和“重新开始”",
    async open(stage) {
      await terminal(stage);
      await run(stage, "exit 1");
      await stage.inPanel.see("退出码 1");
    },
  },
  {
    id: "panel-term-exited-signal", title: "终端被信号结束", look: "底部条写着被几号信号结束",
    async open(stage) {
      await terminal(stage);
      await run(stage, "kill %1");
      await stage.inPanel.see("被信号 9 结束");
    },
  },
  {
    id: "panel-term-restarted", title: "换了一个新终端", look: "第一行说明之前的终端已经结束",
    async open(stage) {
      await stage.chat(CHAT);
      await stage.panel("terminal");
      // 记着一个早就不在的终端。
      const place = currentPlace();
      updateTab(place.key, usePanels.getState().places[place.key]!.tabs.at(-1)!.id, { state: { terminalId: "gone" } });
      await stage.click("button", stage.t("panels.maximize"));
      await stage.sleep(1200);
    },
  },
];

// —— 请求面板 ——

async function requests(stage: Stage, chat = CHAT, see = "输入", wide = false): Promise<void> {
  await open(stage, "requests", { chat, wide });
  await stage.inPanel.see(see);
}
const listed = (id: string, title: string, look: string, chat: string, see: string, setup?: DesignState["setup"]): DesignState =>
  ({ id, title, look, setup, open: (stage) => requests(stage, chat, see) });

/** 打开最新一次请求。 */
async function detail(stage: Stage, chat?: string, see = "在这次请求里查找"): Promise<void> {
  await requests(stage, chat, "请求", true);
  await tap(stage, ".list .row");
  if (see === "在这次请求里查找") await stage.inPanel.run(`!!document.querySelector(".detail .search")`);
  else await stage.inPanel.see(see);
}
/** 展开一段。 */
const section = async (stage: Stage, name: string) => {
  await tap(stage, `[data-section="${name}"] .section-head`);
  await show(stage, `[data-section="${name}"] .section-head`);
};
const top = (stage: Stage, selector: string) =>
  stage.inPanel.run(`(() => { const node = document.querySelector(${q(selector)}); node?.scrollIntoView({ block: "start" }); return !!node; })()`);

async function query(stage: Stage, text: string, see: string): Promise<void> {
  await detail(stage, "整理依赖版本（长任务）");
  await stage.inPanel.fill("在这次请求里查找", text);
  await stage.inPanel.see(see);
}

const LONG_CHAT = "整理依赖版本（长任务）";
const BROKEN_CHAT = "读取测试配置（进程退出）";

const log: DesignState[] = [
  listed("panel-req-reading", "读取请求记录中", "列表里写着“正在读取记录…”", "记录读取中的对话", "正在读取记录",
    ({ talk }) => void talk("记录读取中的对话")),
  {
    id: "panel-req-reading-item", title: "单条内容读取中", look: "展开的条目里写着“正在读取…”",
    setup: (stage) => stall(stage, ({ type }) => type === "text"),
    async open(stage) {
      await detail(stage);
      await tap(stage, '[data-section="output"] .item-head');
      await stage.inPanel.see("正在读取");
    },
  },
  {
    id: "panel-req-pick", title: "未选请求", look: "左边列表，右边提示选一次请求",
    open: (stage) => requests(stage, undefined, "选择一次请求查看内容", true),
  },
  listed("panel-req-row-states", "请求行：子任务", "列表行上有子任务标签和耗时", "请子 agent 核对测试命令", "子任务"),
  listed("panel-req-row-states-failed", "请求行：未完成", "列表行上红色“未完成”标签", BROKEN_CHAT, "未完成"),
  listed("panel-req-row-states-compact", "请求行：压缩", "列表行上有“压缩上下文”标签", "整理现有上下文", "压缩上下文"),
  {
    id: "panel-req-row-states-open", title: "请求行：进行中", look: "列表行上“还没有回复”标签",
    setup: ({ talk }) => void talk("正在生成发布说明"),
    open: (stage) => requests(stage, "正在生成发布说明", "还没有回复"),
  },
  {
    id: "panel-req-row-states-turn", title: "请求行：多次合计", look: "整轮合计的行和没记录用量的行",
    setup: ({ talk }) => void talk("核对构建脚本", (it) => {
      for (let i = 0; i < 5; i++) it.tool({ command: `pnpm build --filter p${i}` });
      it.say("构建脚本没有问题。");
      it.end();
    }, { runtimeId: "rt-grok" }),
    open: (stage) => requests(stage, "核对构建脚本", "次合计"),
  },
  {
    id: "panel-req-older", title: "请求很多要翻页", look: "列表底部“显示更早的请求”链接",
    async open(stage) {
      await requests(stage, LONG_CHAT);
      await show(stage, ".list > .link");
    },
  },
  listed("panel-req-raw-bad", "原始记录有坏行", "底部记录文件按钮标红坏行数", BROKEN_CHAT, "行无法解析"),
  {
    id: "panel-req-raw-bad-ok", title: "查看原始记录", look: "逐行列出记录文件内容",
    async open(stage) {
      await requests(stage, undefined, "原始记录", true);
      await tap(stage, ".foot .file");
      await stage.inPanel.run(`!!document.querySelector(".detail .item")`);
    },
  },
  listed("panel-req-remote", "记录在另一台电脑", "标题加说明，提示去那台电脑看", "在 MacBook 上修复登录页暗色样式", "请在另一台电脑上查看"),
  listed("panel-req-some-remote", "部分记录在别处", "列表底部提示有一部分在另一台电脑", "交接：本机 → MacBook → 本机", "有一部分在另一台电脑上运行"),
  {
    id: "panel-req-empty", title: "对话还没有请求", look: "标题加说明",
    setup: ({ talk }) => void talk("还没开始的对话", undefined, { ask: null }),
    open: (stage) => requests(stage, "还没开始的对话", "这个对话还没有请求"),
  },
  listed("panel-req-empty-nofile", "找不到记录文件", "说明 Agent 自己的记录可能已清理", "检查 codex CLI 更新", "没有找到记录"),
  listed("panel-req-unreadable", "记录读不出来", "说明认不出请求，可看原始记录", "认不出记录的对话", "没有认出这份记录",
    ({ talk }) => void talk("认不出记录的对话", (it) => { it.say("好的。"); it.end(); })),
  {
    id: "panel-req-detail-fail", title: "读取详情失败", look: "详情区写着读取失败",
    async open(stage) {
      await detail(stage, BROKEN_CHAT, "读取失败");
    },
  },
  {
    id: "panel-req-disconnected", title: "请求面板连接断开", look: "详情区写着连接已断开",
    setup: (stage) => cut(stage, ({ type }) => type === "detail"),
    async open(stage) {
      await detail(stage, undefined, "连接已断开");
    },
  },
  {
    id: "panel-req-section-absent", title: "部分内容没有记录", look: "缺的分区置灰写着没有，历史消息带“推测”说明",
    setup: ({ talk }) => void talk("整理发布说明", (it) => { it.say("发布说明整理好了。"); it.end(); }, { runtimeId: "rt-agy" }),
    async open(stage) {
      await detail(stage, "整理发布说明");
      await section(stage, "history");
      await stage.inPanel.see("实际发送的可能不同");
    },
  },
  {
    id: "panel-req-section-absent-note", title: "分区里的备注", look: "模型回复上方说明部分思考只有加密内容",
    setup: ({ talk }) => void talk("排查构建变慢", (it) => {
      it.add({ type: "reasoning", text: "先看构建日志。" });
      it.say("慢在类型检查这一步。");
      it.end();
    }, { runtimeId: "rt-codex" }),
    async open(stage) {
      await detail(stage, "排查构建变慢");
      await stage.inPanel.see("只有加密内容");
    },
  },
  {
    id: "panel-req-closed-item", title: "无法展开的条目", look: "图片和空内容的条目折叠着点不开",
    setup: ({ talk }) => void talk("看看这张截图", (it) => {
      it.add({ type: "userMessage", text: "登录页这里错位了", attachments: [it.file("登录页.png")] });
      it.tool({ command: "pnpm test", status: "running" });
    }),
    async open(stage) {
      await detail(stage, "看看这张截图", "模型回复");
      await section(stage, "history");
      await stage.inPanel.see("图片");
    },
  },
  {
    id: "panel-req-search", title: "在请求里查找", look: "结果按分区列出，带上下文片段",
    open: (stage) => query(stage, "vite", "历史消息"),
  },
  { id: "panel-req-search-none", title: "请求里没找到", look: "搜索框下写着“没有找到”", open: (stage) => query(stage, "支付网关", "没有找到") },
  {
    id: "panel-req-search-loading", title: "请求里查找中", look: "搜索框下写着“正在查找…”",
    setup: (stage) => stall(stage, ({ type }) => type === "search"),
    open: (stage) => query(stage, "vite", "正在查找"),
  },
  {
    id: "panel-req-search-more", title: "查找结果太多", look: "结果末尾提示只显示前 200 处",
    async open(stage) {
      await query(stage, "p", "只显示前 200 处");
      await show(stage, ".results .section-note");
    },
  },
  {
    id: "panel-req-paging", title: "历史消息分段", look: "分区开头有“显示前面的内容”",
    async open(stage) {
      await detail(stage, LONG_CHAT);
      await section(stage, "history");
      await stage.inPanel.see("显示前面的内容");
      await top(stage, '[data-section="history"]');
    },
  },
  {
    id: "panel-req-paging-more", title: "长内容继续显示", look: "很长的条目底部“继续显示”",
    async open(stage) {
      await detail(stage, LONG_CHAT);
      await section(stage, "history");
      // 锁文件在历史的最前面，先翻到头。
      for (let i = 0; i < 20; i++) {
        const more = await window.tenonDesign!.inPanel(`(() => { const link = document.querySelector('[data-section="history"] .section-body > .link'); if (!link || link.hidden) return "end"; if (!link.disabled) link.click(); return "more"; })()`);
        if (more === "end") break;
        await stage.sleep(150);
      }
      await tapText(stage, '[data-section="history"] .item-head', "pnpm-lock.yaml");
      await stage.inPanel.see("继续显示");
      await show(stage, ".item-body > .link:not([hidden])");
    },
  },
];

// —— 用量页 ——

const HOME_SEE = "缓存命中率";
async function usage(stage: Stage, see = HOME_SEE): Promise<void> {
  await stage.until(() => useApp.getState().hosts.local!.plugins.some(({ manifest }) => manifest.id === "usage"), "用量插件");
  stage.page("plugin:local/usage/usage");
  await stage.inPanel.see(see);
}
/** 扫描结束，图表出来了。 */
const settled = (stage: Stage) => stage.inPanel.run(`!document.querySelector(".scanline") && !!document.querySelector(".dashboard")`);
const other = (stage: Stage, see: string) => usage(stage, see).then(() => settled(stage));
/** 两台电脑都扫完了。 */
const loaded = async (stage: Stage) => {
  await usage(stage);
  await stage.inPanel.see("个文件没能读取");
  await stage.inPanel.run(`!document.querySelector(".scanline") && /2\\/2 台|3\\/4 台/.test(document.body.innerText)`);
};
const act = (name: string, value?: string | number) => `[data-act="${name}"]` + (value === undefined ? "" : `[data-value="${value}"]`);
const clicks = (id: string, title: string, look: string, see: string, selectors: string[], more: Partial<DesignState> = {}): DesignState => ({
  id, title, look, ...more,
  async open(stage) {
    await loaded(stage);
    for (const selector of selectors) await tap(stage, selector);
    await stage.inPanel.see(see);
  },
});
const hold = (stage: Stage, value: "scanning" | "counting" | "updating" | "blank", ...names: string[]) => {
  usageDemo.set(stage.local, value);
  for (const name of names) usageDemo.set(stage.host(name), value);
};

const usagePage: DesignState[] = [
  {
    id: "panel-usage-unpriced", title: "用量总览", look: "费用卡写着有几次未计价，页脚同样提示",
    async open(stage) {
      await loaded(stage);
      await stage.inPanel.see("次未计价");
    },
  },
  {
    id: "panel-usage-loading-first", title: "首次读取中", look: "主区是一张空卡“正在读取…”",
    setup: (stage) => stall(stage, ({ type }) => type === "query"),
    open: (stage) => usage(stage, "正在读取"),
  },
  {
    id: "panel-usage-scanning", title: "扫描中", look: "每台电脑一行进度条和“取消”",
    setup: (stage) => hold(stage, "scanning", "MacBook"),
    async open(stage) {
      await usage(stage);
      await stage.inPanel.run(`document.querySelectorAll(".scanline").length === 2`);
    },
  },
  {
    id: "panel-usage-scanning-unknown", title: "扫描中没有总数", look: "进度条没有具体进度，来回滚动",
    setup: (stage) => hold(stage, "counting", "MacBook"),
    async open(stage) {
      await usage(stage);
      await stage.inPanel.run(`document.querySelectorAll(".scanline").length === 2`);
    },
  },
  {
    id: "panel-usage-cancelled", title: "扫描被取消", look: "电脑那一行黄字写着扫描未完成",
    setup: (stage) => hold(stage, "scanning", "MacBook"),
    async open(stage) {
      await usage(stage);
      await stage.inPanel.run(`document.querySelectorAll(".scanline").length === 2`);
      await tap(stage, `.refresh-control ${act("cancel")}`);
      await stage.inPanel.see("扫描未完成");
    },
  },
  { id: "panel-usage-failed-files", title: "部分文件读取失败", look: "一行提示某台电脑有几个文件没能读取", open: loaded },
  {
    id: "panel-usage-range-loading", title: "切换范围读取中", look: "黄字说明正在读取新范围，下面仍是旧数据",
    async open(stage) {
      await loaded(stage);
      stall(stage, ({ type }) => type === "query");
      await tap(stage, act("range", "all"));
      await stage.inPanel.see("下方仍显示");
    },
  },
  {
    id: "panel-usage-empty", title: "这段时间没有用量", look: "空卡片带“查看全部时间”", mode: "fresh",
    async open(stage) {
      await usage(stage, "查看全部时间");
    },
  },
  {
    id: "panel-usage-empty-all", title: "一直没有用量", look: "范围是全部，空卡片没有按钮", mode: "fresh",
    async open(stage) {
      await usage(stage, "这段时间没有用量");
      await tap(stage, act("range", "all"));
      await stage.inPanel.run(`!document.querySelector(".card.empty button")`);
    },
  },
  {
    id: "panel-usage-empty-filtered", title: "筛选后没有用量", look: "空卡片带“清除筛选”", mode: "fresh",
    async open(stage) {
      await usage(stage, "这段时间没有用量");
      await tap(stage, act("menu", "origin"));
      await tap(stage, act("origin", "tenon"));
      await stage.inPanel.run(`!!document.querySelector('.card.empty [data-act="clear"]')`);
    },
  },
  {
    id: "panel-usage-host-offline", title: "某台电脑离线", look: "一行“电脑名 离线”，顶栏写已汇总几台", switches: { offline: true },
    open: (stage) => other(stage, "离线"),
  },
  {
    id: "panel-usage-host-outdated", title: "电脑插件版本旧", look: "那台电脑一行“插件版本过旧”",
    setup: ({ host }) => void (host()["options"].features!.pluginPanels = false),
    open: (stage) => other(stage, "版本过旧"),
  },
  {
    id: "panel-usage-host-disabled", title: "电脑插件停用", look: "那台电脑一行写着未启用用量插件",
    async open(stage) {
      await loaded(stage);
      const daemon = stage.host();
      daemon.setPlugin("usage", { ...daemon.plugin("usage"), enabled: false, status: "disabled" });
      await stage.inPanel.see("未启用");
    },
  },
  {
    id: "panel-usage-host-opening", title: "正在连接电脑", look: "那台电脑一行“正在连接”",
    setup: ({ on, host }) => on("OpenPluginPanel", { hang: true }, { pluginId: "usage" }, host()),
    open: (stage) => other(stage, "正在连接"),
  },
  {
    id: "panel-usage-host-failed", title: "电脑读取失败", look: "那台电脑一行“读取失败”",
    setup: ({ on, host }) => on("OpenPluginPanel", { fail: "Internal" }, { pluginId: "usage" }, host()),
    open: (stage) => other(stage, "读取失败"),
  },
  {
    id: "panel-usage-host-failed-stale", title: "读取失败留旧数据", look: "那台电脑一行“读取失败，显示上次结果”",
    async open(stage) {
      await loaded(stage);
      cut(stage, ({ type }) => type === "query", stage.host());
      await tap(stage, act("refresh"));
      await stage.inPanel.see("显示上次结果");
      await stage.inPanel.run(`!document.querySelector(".scanline")`);
    },
  },
  {
    id: "panel-usage-refresh-disabled", title: "刷新按钮禁用", look: "本机没勾选、别的电脑离线，刷新置灰", switches: { offline: true },
    async open(stage) {
      useShell.setState({ hiddenHosts: ["local"] });
      await usage(stage, "离线");
    },
  },
  {
    id: "panel-usage-price-states", title: "价格更新中", look: "页脚“正在更新”按钮不可点",
    setup: (stage) => hold(stage, "updating"),
    async open(stage) {
      await loaded(stage);
      await tap(stage, act("price"));
      await stage.inPanel.run(`!!document.querySelector('[data-act="price"]:disabled')`);
      await show(stage, "footer");
    },
  },
  {
    id: "panel-usage-price-states-failed", title: "价格更新失败", look: "页脚写着更新失败，保留原价格", switches: { failing: true },
    async open(stage) {
      await loaded(stage);
      await tap(stage, act("price"));
      await stage.inPanel.see("更新价格失败");
      await show(stage, "footer");
    },
  },
  {
    id: "panel-usage-send-failed", title: "更新价格没发出去", look: "面板底部短暂提示更新价格失败",
    setup: (stage) => cut(stage, ({ type }) => type === "updatePrices"),
    async open(stage) {
      await loaded(stage);
      await keep(stage, 2600);
      await tap(stage, act("price"));
      await stage.inPanel.run(`!document.querySelector("#toast").hidden`);
    },
  },
  {
    id: "panel-usage-send-failed-read", title: "取消扫描没发出去", look: "面板底部短暂提示读取失败",
    setup: (stage) => {
      hold(stage, "scanning", "MacBook");
      cut(stage, ({ type }) => type === "cancel");
    },
    async open(stage) {
      await usage(stage);
      await stage.inPanel.run(`!!document.querySelector(".scanline button")`);
      await keep(stage, 2600);
      await tap(stage, ".scanline button");
      await stage.inPanel.run(`!document.querySelector("#toast").hidden`);
    },
  },
  {
    id: "panel-usage-cost-unpriced-all", title: "按费用看但没价格", look: "只剩“没有价格”空卡和查看 Token 的按钮",
    async open(stage) {
      await loaded(stage);
      await tap(stage, act("menu", "filters"));
      await tap(stage, act("menu", "model"));
      await tap(stage, act("pick-model", "local-coder-30b"));
      await tap(stage, act("metric", "cost"));
      await stage.inPanel.see("查看 Token 用量");
    },
  },
  clicks("panel-usage-filtered", "已筛选用量", "工具栏下有筛选标签，筛选按钮高亮", "local-coder", [act("menu", "filters"), act("menu", "model"), act("pick-model", "local-coder-30b")]),
  clicks("panel-usage-filtered-multi", "多个筛选标签", "多个标签和“清除筛选”", "清除筛选", [`.legend${act("pick-harness", "codex")}`, act("group", "model"), `button${act("pick-model")}`]),
  clicks("panel-usage-drilled", "下钻到某一天", "日期变成所选那天，顶栏左侧有返回箭头", "个小时有用量", [`.columns ${act("bucket", 5)}`]),
  clicks("panel-usage-cursor", "只看 Cursor 的用量", "筛选标签和图例带 Cursor 图标", "Agent · Cursor", [`.legend${act("pick-harness", "cursor")}`]),
  clicks("panel-usage-rest", "其他项合并", "分布卡只列前 4 项加“其他 N 项”", "其他", [act("group", "project")], { size: [1280, 1100] }),
  {
    id: "panel-usage-unknown-project", title: "缺项目的用量", look: "分组里有一项“没有项目”",
    setup: (stage) => hold(stage, "blank", "MacBook"),
    size: [1280, 1100],
    async open(stage) {
      await loaded(stage);
      await tap(stage, act("group", "project"));
      await stage.inPanel.see("没有项目");
      await show(stage, ".breakdown");
    },
  },
  clicks("panel-usage-details", "用量明细表", "可排序的明细表，带分组、合计和返回总览", "返回总览", [".all-details", `.sort-head${act("sort", "requests")}`]),
  {
    id: "panel-usage-details-narrow", title: "窄窗口的明细表", look: "表格左右滚动", size: [860, 760],
    async open(stage) {
      await loaded(stage);
      await tap(stage, ".all-details");
      await stage.inPanel.see("返回总览");
    },
  },
  clicks("panel-usage-menu", "刷新频率菜单", "按钮下弹出刷新频率选项", "仅在用量总览可见时", [act("menu", "interval")]),
  clicks("panel-usage-menu-hosts", "汇总电脑菜单", "列出电脑和状态，附去重说明", "每次请求只统计一次", [act("menu", "hosts")]),
  clicks("panel-usage-menu-source", "来源菜单", "全部来源、Tenon 里、Tenon 外", "Tenon 之外", [act("menu", "origin")]),
  clicks("panel-usage-menu-filters", "筛选用量菜单", "带二级项的筛选菜单", "日期范围", [act("menu", "filters")]),
  clicks("panel-usage-menu-info", "统计说明", "说明数据来源、公式和费用估算", "订阅不按这个金额扣费", [act("menu", "info")]),
  clicks("panel-usage-calendar", "自选日期日历", "快捷范围、两个月、应用和取消", "应用", [`.calendar-btn`]),
  clicks("panel-usage-calendar-picking", "日历选了起始日", "只选了开始那天，等选结束日", "应用", [`.calendar-btn`, `.month .dates button:not(:disabled)`]),
  clicks("panel-usage-cache-popover", "缓存命中率浮层", "近 7 天折线、按天切换和公式", "近 7 天整体", [".cache-head .head-text"]),
  {
    id: "panel-usage-cache-nodata", title: "缓存命中缺几天", look: "没数据的日子折线断开", mode: "started",
    open: (stage) => other(stage, HOME_SEE),
  },
  {
    id: "panel-usage-cache-nodata-empty", title: "缓存命中暂无数据", look: "浮层里是“—”，查看当日按钮禁用", mode: "fresh",
    async open(stage) {
      await usage(stage);
      await stage.inPanel.see("这段时间没有用量");
      await tap(stage, ".cache-head .head-text");
      await stage.inPanel.see("当天没有可统计的输入");
    },
  },
  clicks("panel-usage-range-variants", "按小时的趋势", "今天按小时画柱", "每小时用量", [act("range", "today")]),
  clicks("panel-usage-range-variants-week", "按周的趋势", "范围很长时按周画柱", "每周用量", [act("range", "1y")], { mode: "many" }),
  clicks("panel-usage-period-popover", "某小时的浮层", "这一小时各 Agent 用量，可前后翻", "Token ·", [`.columns ${act("bucket", 5)}`, `.columns ${act("bucket", 10)}`]),
  clicks("panel-usage-period-popover-empty", "没用量的时段", "浮层写着没有用量，前一段箭头禁用", "这段时间没有用量", [`.columns ${act("bucket", 5)}`, `.columns ${act("bucket", 0)}`]),
  {
    id: "panel-usage-tooltip", title: "图表悬停提示", look: "柱子上方弹出各 Agent 用量小卡",
    async open(stage) {
      await loaded(stage);
      // 先滚到位再悬停，滚动事件会收起提示。
      await stage.inPanel.run(`(() => { const bar = document.querySelectorAll(".columns .bar")[3]; bar.scrollIntoView({ block: "center" }); return true; })()`);
      await stage.sleep(400);
      await stage.inPanel.run(`(() => { const bar = document.querySelectorAll(".columns .bar")[3]; const box = bar.getBoundingClientRect(); bar.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, clientX: box.x + 4, clientY: box.y + 4 })); return !document.querySelector("#hint").hidden; })()`);
    },
  },
  {
    id: "panel-usage-narrow", title: "窄窗口用量页", look: "单列排版，趋势小图和更新时间隐藏", size: [760, 900],
    open: loaded,
  },
];

export default [
  { title: "文件面板", states: files },
  { title: "改动面板（git）", states: changes },
  { title: "终端面板", states: shell },
  { title: "请求面板", states: log },
  { title: "用量页", states: usagePage },
] satisfies StateGroup[];
