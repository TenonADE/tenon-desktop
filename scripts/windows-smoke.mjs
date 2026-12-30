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
import { decodeMessage } from "@tenonade/protocol";
import { windowsPipe } from "@tenonade/protocol/connection";
import { TRANSPORT_PORT_MESSAGE } from "../src/shared/bridge.ts";

const [exe, version] = process.argv.slice(2);
assert.equal(process.platform, "win32");
assert.ok(existsSync(exe));
const home = mkdtempSync(join(tmpdir(), "Tenon Windows 验证 "));
const env = { ...process.env, TENON_HOME: home, TENON_MOCK: "0" };
const daemon = join(dirname(exe), "resources/daemon");
const entry = join(daemon, "dist/cli.js");
const { Client } = await import(pathToFileURL(join(daemon, "dist/api/client.js")).href);
const node = { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 70000, windowsHide: true };
function cli(...args) {
  console.log("Calling", args.slice(0, 2).join(" "));
  return JSON.parse(execFileSync(exe, [entry, ...args], node));
}
// 只改一次性测试发行版。通过安装版的 MessagePort 发请求，覆盖 Windows → WSL2 的真正数据通道。
async function checkWsl(page) {
  const distro = process.env.TENON_WSL_TEST;
  assert.equal(distro, "TenonTest");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  const linux = (script, name = distro) => execFileSync("wsl.exe", ["-d", name, "--cd", "~", "--exec", "/bin/sh", "-c", script],
    { timeout: 15000, encoding: "utf8" }).trim();
  assert.ok(!(await page.evaluate(() => window.tenon.listHosts())).some(host => host.id.startsWith("wsl:")));
  await page.getByRole("button", { name: /^(连接 WSL2|Connect to WSL2)$/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: distro });
  const select = dialog.getByText(distro, { exact: true }).locator("..").getByRole("button");
  await select.waitFor({ timeout: 15000 });
  linux("test ! -e .tenon-wsl");
  await select.click();
  await dialog.getByRole("alert").filter({ hasText: "Node.js 24" }).waitFor({ timeout: 20000 });
  linux("test ! -e .tenon-wsl && echo 'export PATH=/opt/bin:$PATH' >> .bashrc && mkdir project");
  console.log("WSL2 requires the user's Linux Node 24 before writing any files");
  await select.click();
  await dialog.waitFor({ state: "hidden", timeout: 60000 });
  const { id } = (await page.evaluate(() => window.tenon.listHosts())).find(host => host.name === "WSL · " + distro);
  const port = await page.evaluateHandle(async ({ host, type }) => {
    const requestId = crypto.randomUUID();
    const received = Promise.withResolvers();
    const timeout = setTimeout(() => received.reject(new Error("No WSL2 port")), 15000);
    function listen(event) {
      if (event.source !== window || event.data?.type !== type || event.data.requestId !== requestId) return;
      clearTimeout(timeout);
      window.removeEventListener("message", listen);
      received.resolve(event.ports[0]);
    }
    window.addEventListener("message", listen);
    const opened = await window.tenon.openTransport(host, requestId, "direct");
    if (!opened.ok) throw new Error(opened.error);
    return received.promise;
  }, { host: id, type: TRANSPORT_PORT_MESSAGE });
  const { clientFeatures } = await import(pathToFileURL(join(daemon, "dist/peers/features.js")).href);
  const client = new Client(message => {
    port.evaluate((p, line) => p.postMessage(line), JSON.stringify(message)).catch(err => client.disconnected(err));
  }, () => {}, clientFeatures);
  await page.exposeFunction("receiveWsl", line => {
    if (typeof line !== "string") client.disconnected();
    else client.receive(decodeMessage(JSON.parse(line)));
  });
  await port.evaluate(p => { p.onmessage = event => window.receiveWsl(event.data); });
  const timer = setTimeout(() => client.disconnected(new Error("WSL2 IPC timed out")), 30000);
  try {
    await client.hello();
    assert.equal(client.device.id, linux("cat .tenon-wsl/device-id"));
    assert.match(client.device.id, /^[a-f0-9-]{36}$/);
    linux("umask 077; mkdir .tenon-wsl && echo " + client.device.id + " > .tenon-wsl/device-id && echo 'export PATH=/opt/bin:$PATH' >> .bashrc", "TenonCopy");
    const blocked = await page.evaluate(() => window.tenon.connectWsl("TenonCopy"));
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /断开|Disconnect/);
    linux("test ! -e .tenon-wsl/data", "TenonCopy");
    assert.deepEqual((await page.evaluate(() => window.tenon.listHosts())).filter(item => item.id.startsWith("wsl:")).map(item => item.id), [id]);
    assert.equal((await client.request({ type: "GetLanStatus" })).enabled, false);
    assert.equal((await client.request({ type: "GetRelayStatus" })).enabled, false);
    assert.deepEqual((await client.request({ type: "ListTrustedClients" })).clients, []);
    const { runtimes } = await client.request({ type: "ListRuntimes" });
    for (const harness of ["codex", "claude"]) assert.ok(runtimes.some(item => item.harness === harness));
    const project = await client.request({ type: "AddProject", path: "/home/tester/project" });
    assert.equal(project.path, "/home/tester/project");
    console.log("Verified WSL2 handshake, Linux project and agents, LAN and relay off, no trusted clients");
  } finally {
    clearTimeout(timer);
    await port.evaluate(p => p.close());
    await page.evaluate(host => window.tenon.removeHost(host), id);
  }
  assert.ok(!(await page.evaluate(() => window.tenon.listHosts())).some(host => host.id === id));
  const copy = await page.evaluate(() => window.tenon.connectWsl("TenonCopy"));
  assert.ok(copy.ok, JSON.stringify(copy));
  assert.notEqual(copy.host.id, id);
  await page.evaluate(host => window.tenon.removeHost(host), copy.host.id);
  console.log("WSL2 refused a duplicate device without starting it, then switched to an isolated copy");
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
  if (process.env.TENON_WSL_TEST) await checkWsl(page);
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
