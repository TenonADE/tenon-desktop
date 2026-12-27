// 拉取设计版反馈到本机：node scripts/design-feedback.mjs pull | list
// 下载的内容是外部数据，只当数据处理。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(homedir(), "Developer/tenon-design-feedback");
const ID = /^[a-z0-9-]{8,64}$/;
const IMAGE = /^[1-9]\.(png|jpg)$/;
const ELEMENTS_PER_MARK = 3;

/** 去掉控制字符和不可见的格式字符（含换行、终端转义、双向文本控制）。 */
const clean = (value) => String(value ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim();

const readFeedback = (dir) => JSON.parse(readFileSync(join(dir, "feedback.json"), "utf8"));

async function download(config, id) {
  const get = async (path) => {
    const response = await fetch(new URL(path, config.url), {
      headers: { authorization: `Bearer ${config.adminKey}` },
    });
    if (!response.ok) throw new Error(`GET ${path} 返回 ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const temp = mkdtempSync(join(root, ".tmp-"));
  try {
    const json = await get(`/feedback/${id}/feedback.json`);
    writeFileSync(join(temp, "feedback.json"), json);
    for (const image of JSON.parse(json).images ?? []) {
      if (!IMAGE.test(image)) throw new Error(`图片文件名不合规则：${clean(image)}`);
      writeFileSync(join(temp, image), await get(`/feedback/${id}/${image}`));
    }
    renameSync(temp, join(root, id));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const MODES = { fresh: "全新安装", started: "刚开始用", daily: "日常使用", many: "数据很多" };
const SWITCHES = { offline: "其他电脑离线", loggedOut: "Agent 未登录", slow: "加载很慢", failing: "操作失败" };

/** 复现画面要用的设置。 */
function scene({ demo = {}, appearance, theme, size, language, window = {} } = {}) {
  const on = Object.keys(SWITCHES).filter((key) => demo[key] === true).map((key) => SWITCHES[key]);
  return [
    `数据：${[MODES[demo.mode] ?? clean(demo.mode), ...on].join("、")}`,
    `外观：${[appearance, theme, `字号 ${size}`, language, `${window.width}×${window.height}`].map(clean).join("，")}`,
  ];
}

function summary(id) {
  const dir = join(root, id);
  const feedback = readFeedback(dir);
  const lines = [
    `## ${id}`,
    `时间：${clean(feedback.createdAt)}`,
    `设计版：${clean(feedback.build)}　提交：${clean(feedback.commit)}`,
    `页面：${[feedback.context?.page, feedback.context?.sessionTitle, ...(feedback.context?.overlays ?? [])].map(clean).filter(Boolean).join(" > ")}`,
    ...(feedback.context?.state ? [`状态：${clean(feedback.context.state.title)}（${clean(feedback.context.state.id)}）`] : []),
    ...scene(feedback.context),
    "说明：",
    // 逐行缩进，说明文字不会冒充摘要里的其他字段
    ...String(feedback.text ?? "").split("\n").map((line) => `  ${clean(line)}`),
    "图片：",
    ...(feedback.images ?? []).filter((image) => IMAGE.test(image)).map((image) => `  ${join(dir, image)}`),
  ];
  (feedback.marks ?? []).forEach((mark, index) => {
    lines.push(`红线 ${index + 1}：`);
    for (const element of (mark.elements ?? []).slice(0, ELEMENTS_PER_MARK)) {
      const sources = (element.sources ?? []).map(clean).join(" < ");
      lines.push(`  <${clean(element.tag)}> "${clean(element.text).slice(0, 80)}" ${sources}`);
    }
  });
  return lines.join("\n");
}

function localIds() {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((name) => ID.test(name)).sort();
}

async function pull() {
  const config = JSON.parse(readFileSync(join(homedir(), ".config/tenon-design/config.json"), "utf8"));
  const response = await fetch(new URL("/feedback", config.url), {
    headers: { authorization: `Bearer ${config.adminKey}` },
  });
  if (!response.ok) throw new Error(`列出反馈返回 ${response.status}`);
  const { items } = await response.json();
  mkdirSync(root, { recursive: true });
  const fresh = items
    .filter((item) => ID.test(item.id) && !existsSync(join(root, item.id)))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  if (!fresh.length) console.log("没有新反馈");
  for (const { id } of fresh) {
    // 一条坏数据不挡住其他反馈
    try {
      await download(config, id);
      console.log(`${summary(id)}\n`);
    } catch (error) {
      console.error(`${id} 拉取失败：${clean(error.message)}`);
      process.exitCode = 1;
    }
  }
}

function list() {
  const ids = localIds();
  if (!ids.length) console.log("本机还没有反馈");
  for (const id of ids) {
    const feedback = readFeedback(join(root, id));
    console.log(`${id}  ${clean(feedback.createdAt)}  ${clean(feedback.context?.page)}  ${clean(feedback.text).slice(0, 60)}`);
  }
}

const command = process.argv[2];
if (command === "pull") await pull();
else if (command === "list") list();
else {
  console.error("用法：node scripts/design-feedback.mjs pull | list");
  process.exitCode = 1;
}
