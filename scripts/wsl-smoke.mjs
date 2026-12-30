// 用与 Windows 相同的安装脚本和压缩包，验证干净 Linux 用户可离线安装、启动、握手和断开。
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { hash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const home = mkdtempSync(join(tmpdir(), "tenon wsl-"));
const env = { ...process.env, HOME: home, WSL_DISTRO_NAME: "Test-Linux", TENON_HOME: join(home, ".tenon-wsl") };
const bundle = readFileSync("dist/tenon-wsl-x64.tgz");
const sha = hash("sha256", bundle);
const app = join(env.TENON_HOME, sha);
const node = process.execPath;
const options = { cwd: app, env, encoding: "utf8", timeout: 45000 };
const prepare = (action, input) => execFileSync("/bin/sh", ["scripts/wsl-install.sh", sha, action],
  { env, input, encoding: "utf8", timeout: 60000 }).trim();
const cli = (...args) => JSON.parse(execFileSync(node, ["dist/cli.js", ...args], options));
let bridge;
try {
  symlinkSync("/bin/false", join(home, "node"));
  assert.throws(() => execFileSync("/bin/sh", ["scripts/wsl-install.sh", sha, "install"],
    { env: { ...env, PATH: home + ":" + env.PATH, SHELL: "/bin/false" }, input: "" }), { status: 44 });
  assert.ok(!existsSync(env.TENON_HOME));
  assert.throws(() => prepare("prepare"), { status: 42 });
  assert.throws(() => prepare("install", "bad archive"));
  const id = prepare("install", bundle);
  assert.ok(!existsSync(join(app, "node")));
  assert.match(id, /^[0-9a-f-]{36}$/);
  const pid = cli("daemon", "status").pid;
  assert.equal(prepare("prepare"), id);
  assert.equal(cli("daemon", "status").pid, pid);
  assert.equal(cli("lan", "status").enabled, false);
  assert.equal(cli("relay", "status").enabled, false);
  execFileSync(node, ["-e", 'require("./dist/builtins/terminal/prebuilds/linux-x64/pty.node");require("node-datachannel")'], options);
  const { Client } = await import(pathToFileURL(join(app, "dist/api/client.js")));
  const { decodeMessage } = await import(pathToFileURL(join(app, "node_modules/@tenonade/protocol/dist/ts/src/index.js")));
  const { clientFeatures } = await import(pathToFileURL(join(app, "dist/peers/features.js")));
  bridge = spawn("/bin/sh", ["-c", readFileSync("scripts/wsl-install.sh", "utf8"), "tenon", sha, "connect", id],
    { cwd: home, env, stdio: ["pipe", "pipe", "inherit"] });
  const client = new Client(message => bridge.stdin.write(JSON.stringify(message) + "\n"), () => bridge.stdin.end(), clientFeatures);
  bridge.on("exit", () => client.disconnected());
  createInterface({ input: bridge.stdout }).on("line", line => client.receive(decodeMessage(JSON.parse(line))));
  await client.hello();
  assert.equal(client.device.id, id);
  const project = await client.request({ type: "AddProject", path: home });
  assert.equal(project.path, home);
  assert.ok((await client.request({ type: "ListRuntimes" })).runtimes.some(item => item.harness === "codex"));
  client.close();
  console.log("WSL offline install, native modules, local IPC and projects verified");
  // 安装一个启动即失败的新版本。旧后台需要重新握手，原项目和已确认的运行时都要保留。
  const broken = join(home, "broken");
  cpSync(app, broken, { recursive: true });
  const pkg = join(broken, "package.json");
  const old = JSON.parse(readFileSync(pkg, "utf8"));
  writeFileSync(pkg, JSON.stringify({ ...old, version: "99.0.0+000000000000" }));
  writeFileSync(join(broken, "dist/cli.js"), "process.exit(1)");
  const update = execFileSync("tar", ["-czf", "-", "-C", broken, "."], { maxBuffer: 32 * 1024 * 1024 });
  const restored = execFileSync("/bin/sh", ["scripts/wsl-install.sh", hash("sha256", update), "install"],
    { input: update, env, encoding: "utf8", timeout: 60000 }).trim();
  assert.equal(restored, id + " " + sha);
  const current = cli("daemon", "status");
  assert.ok(current.running && current.pid !== pid && current.version === old.version);
  assert.equal(readFileSync(join(env.TENON_HOME, "current"), "utf8"), sha);
  assert.ok(cli("project", "list").projects.some(item => item.id === project.id));
  console.log("WSL2 restored the previous daemon and original project after a failed upgrade");
} finally {
  bridge?.kill();
  try { cli("daemon", "stop", "--if-idle"); } finally { rmSync(home, { recursive: true, force: true }); }
}
