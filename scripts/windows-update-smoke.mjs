// 一次性 Windows runner。替换测试安装的版本标记，拦截更新专用会话的请求，走真实 NSIS 和重启。
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "@playwright/test";

const [file, version] = process.argv.slice(2);
const exe = resolve(file);
const root = dirname(dirname(exe));
assert.equal(process.platform, "win32");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(exe, join(process.env.RUNNER_TEMP, "Tenon 验证", "Tenon.exe"));
const home = mkdtempSync(join(root, "tenon-update-"));
const env = { ...process.env, TENON_HOME: home, TENON_MOCK: "0" };
const pkg = join(dirname(exe), "resources/daemon/package.json");
const data = JSON.parse(readFileSync(pkg));
const original = "0.0.0+111111111111";
const installer = resolve("dist/Tenon-" + version + "-windows-x64.exe");
const windows = { name: "Tenon-windows-x64.exe", size: statSync(installer).size, sha256: hash("sha256", readFileSync(installer)) };
const stage = () => readdirSync(root).find(name => /^\.tenon-win-[a-zA-Z0-9]{6}$/.test(name));
const files = () => {
  const current = stage();
  return current ? readdirSync(join(root, current)) : [];
};
const shell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
  "$p = Get-Process -Name Tenon -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:TENON_TEST_EXE }; " + script],
  { encoding: "utf8", env: { ...env, TENON_TEST_EXE: exe } }).trim();
async function attempt(mode) {
  const rollback = mode !== "success";
  assert.ok(!stage());
  console.log("NSIS registration", shell("Get-ItemProperty -LiteralPath 'HKCU:\\Software\\3c58bdb6-2db8-5382-aa57-fb7410a07167' | Select-Object -ExpandProperty InstallLocation"));
  assert.ok(existsSync(join(dirname(exe), "Uninstall Tenon.exe")));
  writeFileSync(pkg, JSON.stringify({ ...data, version: original }));
  // 旧版本由当前包模拟，只改对应的清单条目，其他文件仍用打包时的清单验收。
  const manifest = join(dirname(exe), "resources/tenon-files.json");
  const entries = JSON.parse(readFileSync(manifest));
  entries["resources/daemon/package.json"] = hash("sha256", readFileSync(pkg));
  writeFileSync(manifest, JSON.stringify(entries));
  const runtime = mode === "mismatch" ? version + "+000000000000" : data.version;
  const candidate = join(home, "runtime", data.version);
  // 模拟新版本后台运行时损坏，窗口本身仍然能打开。
  if (mode === "broken") mkdirSync(candidate, { recursive: true });
  const app = await _electron.launch({ executablePath: exe, args: ["--user-data-dir=" + join(home, "profile")], env, timeout: 60000 });
  const page = await app.firstWindow({ timeout: 45000 });
  await page.waitForFunction(() => !!window.tenon);
  await app.evaluate(({ session }, payload) => {
    const updates = session.fromPartition("tenon-updates", { cache: false });
    const { version: v, installer: path, asset } = payload;
    updates.fetch = async url => {
      if (url.includes("?per_page=")) return Response.json([{ tag_name: "v" + v, draft: false, prerelease: v.includes("-"), assets: [asset] }]);
      if (url.endsWith("/manifest.json")) return Response.json({ version: v, windows: asset,
        daemon: { version: v + "+0123456789ab", name: "daemon-arm64.tgz", sha256: "0".repeat(64) } });
      if (!url.endsWith("/" + asset.name)) throw Error("Unexpected update URL");
      return new Response(process.getBuiltinModule("node:stream").Readable.toWeb(process.getBuiltinModule("node:fs").createReadStream(path)));
    };
  }, { version, installer, asset: { ...windows, runtime } });
  const state = await page.evaluate(async () => {
    await window.tenon.updates({ action: "channel", channel: "alpha" });
    return window.tenon.updates({ action: "check" });
  });
  assert.ok(state.newer && state.latest === version, JSON.stringify(state));
  // Windows 下 Playwright 通过 cmd 启动 Electron，子进程持有管道时 close 会晚于主进程退出。
  // 核对真正的 Electron PID 和换包事务，不等待整个进程树关闭。
  const pid = await app.evaluate(() => process.pid);
  console.log("Starting Windows update from PID", pid, mode);
  const update = () => page.evaluate(v => window.tenon.updates({ action: "app", version: v }), version).catch(error => {
    if (!/closed|destroyed/i.test(error.message)) throw error;
  });
  if (mode === "mismatch") {
    for (const relative of ["用户笔记.txt", "resources/daemon/notes.txt", "resources/daemon/NOTICE"]) {
      const extra = join(dirname(exe), relative);
      const saved = relative.endsWith("/NOTICE") ? readFileSync(extra) : undefined;
      writeFileSync(extra, "keep me", { flag: saved ? "w" : "wx" });
      const blocked = await update();
      assert.match(blocked?.error ?? "", /额外文件|extra or changed files/);
      assert.equal(readFileSync(extra, "utf8"), "keep me");
      assert.ok(!stage());
      assert.equal(await app.evaluate(() => process.pid), pid);
      if (saved) writeFileSync(extra, saved);
      else rmSync(extra);
    }
    console.log("Protected root, nested and modified files in the Windows installation");
  }
  const result = await update();
  assert.equal(result?.error, undefined);
  console.log("Update handed off", files());
  for (let i = 0; i < 300; i++) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === "ESRCH") break; throw error; }
    await delay(100);
  }
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  const recovery = "(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' -ErrorAction SilentlyContinue).TenonUpdateRecovery";
  for (let i = 0; i < 150 && stage() && !files().includes("previous"); i++) await delay(100);
  console.log("Previous version and recovery state", files());
  assert.match(shell(recovery), /windows-update\.exe" --recover "/i);
  for (let i = 0; i < 600 && stage(); i++) {
    if (i % 60 === 0) console.log("Waiting for installer", files());
    await delay(500);
  }
  assert.ok(!stage(), "The updater did not finish: " + files().join(", "));
  assert.equal(shell(recovery), "");
  assert.equal(JSON.parse(readFileSync(pkg)).version, rollback ? original : data.version);
  assert.ok(shell("$p.Id"), "The application did not restart");
  assert.ok(existsSync(join(home, "data/tenon.db")));
  if (mode === "broken") {
    assert.equal(readFileSync(join(home, "runtime/current"), "utf8"), original);
    rmSync(candidate, { recursive: true });
    console.log("Windows rolled back after the new daemon failed to start");
  } else if (rollback) console.log("Windows installer version mismatch rolled back");
  else {
    assert.equal(readFileSync(join(home, "runtime/current"), "utf8"), data.version);
    console.log("Windows update restarted and acknowledged the verified version");
  }
  shell("$p | Stop-Process -Force");
  await delay(2000);
}

// 模拟移动旧目录后突然重启，安装目录和 Tenon.exe 均已不在原处。
async function interrupted() {
  const dir = mkdtempSync(join(root, ".tenon-win-"));
  const recover = join(home, "windows-update.exe");
  copyFileSync(join(dirname(pkg), "dist/windows-update.exe"), recover);
  writeFileSync(join(dir, "go"), "");
  writeFileSync(join(dir, "transaction"), [dirname(exe), "Tenon " + version, version, data.version].join("\r\n"));
  renameSync(dirname(exe), join(dir, "previous"));
  execFileSync(recover, ["--recover", dir], { env, timeout: 30000, stdio: "inherit" });
  assert.ok(existsSync(exe) && !existsSync(dir));
  console.log("Windows recovery restored the installation after interrupted replacement");
}
try {
  await attempt("mismatch");
  await attempt("broken");
  await attempt("success");
  await interrupted();
} finally {
  shell("$p | Stop-Process -Force -ErrorAction SilentlyContinue");
  if (existsSync(exe)) execFileSync(exe, [join(dirname(pkg), "dist/cli.js"), "daemon", "stop", "--if-idle"],
    { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30000 });
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
