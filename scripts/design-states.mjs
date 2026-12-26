// 逐个打开设计版的全部状态，截图，列出打不开和报错的。
// 用法：node scripts/design-states.mjs <Tenon Design.app 或构建目录> <截图目录> [--only 前缀,前缀] [--appearance light|dark] [--jobs 4]
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { _electron } from "@playwright/test";

const { positionals: [target, output], values } = parseArgs({
  allowPositionals: true,
  options: { only: { type: "string", default: "" }, appearance: { type: "string", default: "light" }, jobs: { type: "string", default: "4" } },
});
if (!target || !output) throw new Error("用法：node scripts/design-states.mjs <Tenon Design.app 或构建目录> <截图目录> [--only 前缀,前缀] [--appearance light|dark] [--jobs 4]");

const packaged = target.replace(/\/$/, "").endsWith(".app");
const bin = packaged && join(resolve(target), "Contents/MacOS");
mkdirSync(output, { recursive: true });

async function withApp(run) {
  const profile = mkdtempSync(join(tmpdir(), "tenon-design-states-"));
  writeFileSync(join(profile, "settings.json"), JSON.stringify({ language: "zh", theme: { appearance: values.appearance } }));
  const app = await _electron.launch({
    ...(packaged && { executablePath: join(bin, readdirSync(bin)[0]) }),
    args: [
      "--user-data-dir=" + profile, "--background",
      // 几个窗口叠在一起，被挡住的也要照常画。
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
      ...(packaged ? [] : [join(resolve(target), "main/index.js")]),
    ],
    colorScheme: null,
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.designStates);
    return await run(page);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

const started = performance.now();
const prefixes = values.only.split(",");
const queue = (await withApp((page) => page.evaluate(() => window.designStates.list)))
  .filter(({ id }) => prefixes.some((prefix) => id.startsWith(prefix)));
const total = queue.length;
const results = [];

async function work(page) {
  let errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // 面板网页里带 autofocus 的按钮在正式版里也会报这一条，不影响画面。
  const known = /^Blocked autofocusing/;
  page.on("console", (message) => { if (message.type() === "error" && !known.test(message.text())) errors.push(message.text()); });
  for (let state; (state = queue.shift());) {
    errors = [];
    const { id, title } = state;
    // 马上就重新载入，等不到返回值。
    await page.evaluate((next) => void window.designStates.enter(next), id);
    let status = "timeout";
    try {
      const done = page.locator(`html[data-design-state$=":${id}"]`);
      await done.waitFor({ state: "attached", timeout: 40_000 });
      [status] = (await done.getAttribute("data-design-state")).split(":");
    } catch (error) {
      errors.push(error.message);
    }
    await page.screenshot({ path: join(output, id + ".png"), scale: "css", style: "[data-design-bar] { visibility: hidden !important }" });
    results.push({ id, title, status, errors });
    console.log(`${String(results.length).padStart(3)}/${total} ${status === "ready" ? (errors.length ? "报错" : "好") : "打不开"} ${id} ${title}`);
  }
}

await Promise.all(Array.from({ length: Math.min(Number(values.jobs), total) }, () => withApp(work)));
const bad = results.filter(({ status, errors }) => status !== "ready" || errors.length).sort((a, b) => a.id.localeCompare(b.id));
for (const { id, title, status, errors } of bad) {
  console.log(`\n${status === "ready" ? "报错" : "打不开"}：${id} ${title}`);
  for (const error of errors) console.log("  " + error.split("\n").slice(0, 4).join("\n  "));
}
console.log(`\n共 ${total} 个，打不开 ${bad.filter(({ status }) => status !== "ready").length} 个，能打开但有报错 ${bad.filter(({ status }) => status === "ready").length} 个，用时 ${Math.round((performance.now() - started) / 1000)} 秒`);
if (bad.length) process.exitCode = 1;
