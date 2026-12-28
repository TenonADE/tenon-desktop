// 在一次性 Windows runner 实际安装后验证。只用临时数据，不访问模型账号。
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join, dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "@playwright/test";
import { windowsPipe } from "@tenonade/protocol/connection";

const [exe, version] = process.argv.slice(2);
assert.equal(process.platform, "win32");
assert.ok(existsSync(exe));
const home = mkdtempSync(join(tmpdir(), "Tenon Windows 验证 "));
const env = { ...process.env, TENON_HOME: home, TENON_MOCK: "0" };
const daemon = join(dirname(exe), "resources/daemon");
const entry = join(daemon, "dist/cli.js");
const node = { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 70000, windowsHide: true };
function cli(...args) {
  console.log("Calling", args.slice(0, 2).join(" "));
  return JSON.parse(execFileSync(exe, [entry, ...args], node));
}
async function launch() {
  console.log("Starting installed desktop");
  const app = await _electron.launch({ executablePath: exe, args: ["--user-data-dir=" + join(home, "profile")], env, timeout: 60000 });
  try {
    const page = await app.firstWindow({ timeout: 45000 });
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), version);
    await page.locator("body").waitFor();
    await page.waitForFunction(() => !!window.tenon && document.querySelectorAll("button").length > 2, undefined, { timeout: 30000 });
    console.log("Window and preload ready");
    for (let i = 0; i < 90 && !existsSync(join(home, "runtime/current")); i++) await delay(1000);
    assert.ok(existsSync(join(home, "runtime/current")), "Packaged daemon did not start");
    const status = cli("daemon", "status");
    assert.ok(status.running && status.version.startsWith(version + "+"), "No matching local daemon");
    assert.ok(existsSync(join(home, "data/tenon.db")));
    console.log("Installed Tenon", version, "daemon", status.version, "pid", status.pid);
    return status;
  } finally {
    console.log("Closing window");
    const pid = await app.evaluate(() => process.pid);
    const closing = app.close();
    const result = await Promise.race([closing.then(() => true), delay(15000, false, { ref: false })]);
    if (!result) {
      try {
        process.kill(pid, 0);
        throw new Error("Window did not exit");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    console.log("Window closed");
  }
}
try {
  console.log("Checking bundled plugins and native WebRTC");
  assert.equal(readdirSync(join(daemon, "dist/builtins")).length, 7);
  assert.ok(!existsSync(join(daemon, "node_modules/@anthropic-ai/claude-agent-sdk")));
  execFileSync(exe, ["-e", 'require("node-datachannel")'], { ...node, cwd: daemon });
  const { executable } = await import(pathToFileURL(join(daemon, "dist/runtime/stdio.js")).href);
  const cliRoot = join(process.env.RUNNER_TEMP, "tenon-cli");
  for (const name of ["codex", "claude"]) {
    const binary = executable(name, cliRoot);
    assert.ok(binary, `Missing Windows executable for ${name}`);
    const text = execFileSync(binary, ["--version"], { encoding: "utf8", timeout: 30000 });
    assert.match(text, /\d+\.\d+\.\d+/);
    console.log("Windows CLI found:", name, text.trim());
  }
  const first = await launch();
  const project = join(home, "中文项目");
  mkdirSync(project);
  // Windows TEMP 可能使用 8.3 短路径。daemon 保存的是 realpathSync.native 解析后的路径。
  const added = cli("project", "add", project);
  assert.equal(added.path, realpathSync.native(project));
  const saved = cli("project", "list").projects.find(item => item.id === added.id);
  assert.equal(saved?.path, added.path);
  assert.equal(saved?.name, "中文项目");
  console.log("Chinese project round-trip verified");
  const second = await launch();
  assert.equal(first.pid, second.pid);
  console.log("Reopened the desktop with the existing daemon");
  const pipe = windowsPipe(home);
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File",
    resolve("scripts/windows-acl.ps1"), pipe.slice(pipe.lastIndexOf("\\") + 1), home], { stdio: "inherit", timeout: 45000 });
  assert.equal(cli("daemon", "stop", "--if-idle").running, false);
  assert.equal(cli("daemon", "status").running, false);
  console.log("Real daemon IPC, project, restart and shutdown verified");
} catch (error) {
  console.error(error.message);
  // 在临时目录重试 CLI 以显示启动错误。
  try {
    const status = cli("daemon", "status");
    console.error("Daemon running:", status.running);
    if (!status.running) cli("daemon", "start", "--detach");
  } catch (e) { console.error(e.message); }
  throw error;
} finally {
  try { if (cli("daemon", "status").running) cli("daemon", "stop", "--if-idle"); } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}
