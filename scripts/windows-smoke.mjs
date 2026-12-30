// 在一次性 Windows runner 实际安装后验证。只用临时数据，不访问模型账号。
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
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
async function onboarding(page) {
  const steps = page.getByRole("list", { name: /^(引导步骤|Setup steps)$/ });
  await steps.waitFor({ timeout: 30000 });
  assert.equal(await steps.getByRole("listitem").count(), 3);
  for (const name of ["codex", "claude"]) {
    const setup = await page.evaluate(agent => window.tenon.agentSetup(agent), name);
    assert.deepEqual(setup.options.map(item => item.method), ["script", "npm"]);
    assert.match(setup.options[0].command, /install\.ps1/);
    assert.equal(setup.options[1].available, true);
  }
  // 临时 npm.cmd 只记录参数。安装入口从桌面进程实际经由 PowerShell 调用它。
  for (const [name, command] of [["codex", "install -g @openai/codex"],
    ["claude", "install -g @anthropic-ai/claude-code@latest --allow-scripts=@anthropic-ai/claude-code"]]) {
    const request = await page.evaluate(agent => window.tenon.installAgent(agent, "npm", false), name);
    assert.ok(request.ok, JSON.stringify(request));
    assert.equal(readFileSync(join(home, "requested.txt"), "utf8").trim(), command);
  }
  await page.locator("section:visible footer button:enabled").last().click({ timeout: 20000 });
  await page.getByRole("button", { name: /^(下一步|Next)$/ }).click({ timeout: 30000 });
  await page.getByRole("button", { name: /^(进入 Tenon|Enter Tenon)$/ }).click({ timeout: 30000 });
  await steps.waitFor({ state: "hidden", timeout: 10000 });
  await page.waitForFunction(() => window.tenon.getOnboarded(), undefined, { timeout: 10000 });
  console.log("Three-step onboarding and Windows agent install command verified");
}

// 只验证登录终端拿到的程序和参数，绝不触发真实登录。
async function checkLogin(page) {
  const src = join(home, "login.cs");
  writeFileSync(src, `using System;
using System.IO;
class Login {
  static void Main(string[] args) {
    var exe = System.Reflection.Assembly.GetExecutingAssembly().Location;
    File.WriteAllText(exe + ".txt", String.Join(" ", args));
  }
}`);
  const csc = join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  for (const [name, expected] of [["codex", "login"], ["claude", "auth login"]]) {
    const program = join(home, name + ".exe");
    execFileSync(csc, ["/nologo", "/out:" + program, src]);
    await page.evaluate(agent => window.tenon.loginAgent(agent, false), name);
    for (let i = 0; i < 100 && !existsSync(program + ".txt"); i++) await delay(100);
    assert.equal(readFileSync(program + ".txt", "utf8"), expected);
    rmSync(program, { maxRetries: 5, recursive: true });
  }
  console.log("Windows login executables and arguments verified");
}
async function launch(firstOpen = false) {
  console.log("Starting installed desktop");
  const app = await _electron.launch({ executablePath: exe, args: ["--user-data-dir=" + join(home, "profile")], env, timeout: 60000 });
  try {
    const page = await app.firstWindow({ timeout: 45000 });
    assert.equal(await app.evaluate(({ app: electronApp }) => electronApp.getVersion()), version);
    await page.locator("body").waitFor();
    await page.waitForFunction(() => !!window.tenon && document.querySelectorAll("button").length > 2, undefined, { timeout: 30000 });
    console.log("Window and preload ready");
    for (let i = 0; i < 90 && !existsSync(join(home, "runtime/current")); i++) await delay(1000);
    assert.ok(existsSync(join(home, "runtime/current")), "Packaged daemon did not start");
    const status = cli("daemon", "status");
    assert.ok(status.running && status.version.startsWith(version + "+"), "No matching local daemon");
    assert.ok(existsSync(join(home, "data/tenon.db")));
    console.log("Installed Tenon", version, "daemon", status.version, "pid", status.pid);
    if (firstOpen) {
      await onboarding(page);
      if (process.env.TENON_WSL_TEST) {
        const distro = process.env.TENON_WSL_TEST;
        const before = await page.evaluate(() => window.tenon.listHosts());
        assert.ok(!before.some(host => host.id.startsWith("wsl:")));
        const names = await page.evaluate(() => window.tenon.listWsl());
        assert.ok(names.includes(distro), JSON.stringify(names));
        const result = await page.evaluate(name => window.tenon.connectWsl(name), distro);
        assert.ok(result.ok, JSON.stringify(result));
        await page.getByText("WSL · " + distro, { exact: true }).first().waitFor({ timeout: 30000 });
        await page.evaluate(id => window.tenon.removeHost(id), result.host.id);
        console.log("Installed desktop connected to the selected WSL2 distribution");
      }
      const client = await page.evaluate(() => window.tenon.feedbackClient());
      assert.equal(client.platform, "windows");
      assert.equal(client.version, version);
      assert.ok(await page.evaluate(async () => (await window.tenon.feedbackLogs(true)).daemon?.length > 0));
    } else {
      assert.equal(await page.evaluate(() => window.tenon.getOnboarded()), true);
      await checkLogin(page);
    }
    return status;
  } finally {
    await closeWindow(app);
  }
}
async function closeWindow(app) {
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
try {
  console.log("Checking bundled plugins and native WebRTC");
  assert.ok(existsSync(join(dirname(exe), "resources/tenon-wsl-x64.tgz")));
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
  writeFileSync(join(home, "npm.cmd"), '@echo %* > "%~dp0requested.txt"\r\n@exit /b 0\r\n');
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = home + ";" + process.env.PATH;
  env.npm_config_offline = "true";
  env.npm_config_prefix = cliRoot;
  const first = await launch(true);
  const { Client } = await import(pathToFileURL(join(daemon, "dist/api/client.js")).href);
  const local = await Client.connect(windowsPipe(home));
  try {
    const { runtimes } = await local.request({ type: "ListRuntimes" });
    for (const harness of ["codex", "claude"]) {
      const runtimeId = runtimes.find(item => item.harness === harness).id;
      const result = await local.request({ type: "RefreshRuntime", runtimeId }, undefined, AbortSignal.timeout(65000));
      console.log("Native Windows runtime", harness, result.discoveryStatus, result.cliVersion, result.discoveryError ?? "");
      assert.ok(["ready", "not-logged-in"].includes(result.discoveryStatus));
      assert.ok(result.cliVersion);
    }
    const logs = await local.request({ type: "ReadLogs" }, undefined, AbortSignal.timeout(20000));
    assert.ok(gunzipSync(Buffer.from(logs.data, "base64")).length > 0, "Missing daemon feedback logs");
    console.log("Windows feedback metadata and local log export verified without submitting");
  } finally { local.close(); }
  assert.equal(cli("daemon", "stop", "--force", "--expected-pid", String(first.pid + 1)).pid, first.pid);
  console.log("Refused to stop a different daemon");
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
    resolve("scripts/windows-acl.ps1"), pipe.slice(pipe.lastIndexOf("\\") + 1), home, join(daemon, "dist/windows.js")], { stdio: "inherit", timeout: 45000 });
  assert.equal(cli("daemon", "stop", "--force", "--expected-pid", String(first.pid)).running, false);
  assert.equal(cli("daemon", "status").running, false);
  assert.ok(!existsSync(join(home, "run/daemon.pid")), "Graceful stop must clean up the PID");
  assert.ok(cli("daemon", "start", "--detach").running);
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
