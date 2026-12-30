// 一次性 Windows runner。替换测试安装的版本标记，拦截更新专用会话的请求，走真实 NSIS 和重启。
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const shell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
  "$p = Get-Process -Name Tenon -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:TENON_TEST_EXE }; " + script],
  { encoding: "utf8", env: { ...env, TENON_TEST_EXE: exe } }).trim();
async function attempt(rollback) {
  assert.ok(!stage());
  console.log("NSIS registration", shell("Get-ItemProperty -LiteralPath 'HKCU:\\Software\\3c58bdb6-2db8-5382-aa57-fb7410a07167' | Select-Object -ExpandProperty InstallLocation"));
  assert.ok(existsSync(join(dirname(exe), "Uninstall Tenon.exe")));
  writeFileSync(pkg, JSON.stringify({ ...data, version: original }));
  const runtime = rollback ? version + "+000000000000" : data.version;
  const app = await _electron.launch({ executablePath: exe, args: ["--user-data-dir=" + join(home, "profile")], env, timeout: 60000 });
  const page = await app.firstWindow({ timeout: 45000 });
  await page.waitForFunction(() => !!window.tenon);
  await app.evaluate(({ session }, payload) => {
    // 只在 runner 里采集交接前的 PowerShell 诊断，不写入成品或用户日志。
    const cp = process.getBuiltinModule("node:child_process");
    const spawn = cp.spawn;
    cp.spawn = function(command, args, options) {
      if (!options?.env?.TENON_UPDATE_APP) return spawn(command, args, options);
      const child = spawn(command, args, { ...options, stdio: ["ignore", "ignore", "pipe"] });
      globalThis.helperCheck = { stderr: "" };
      child.stderr.on("data", chunk => { globalThis.helperCheck.stderr += chunk.toString().slice(0, 2000); });
      child.on("exit", code => { globalThis.helperCheck.code = code; });
      return child;
    };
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
  const closed = app.waitForEvent("close", { timeout: 90000 });
  const result = await page.evaluate(v => window.tenon.updates({ action: "app", version: v }), version).catch(() => undefined);
  if (result?.error) console.error("Update helper diagnostics", await app.evaluate(() => globalThis.helperCheck));
  assert.equal(result?.error, undefined);
  await closed;
  for (let i = 0; i < 600 && stage(); i++) await delay(500);
  assert.ok(!stage(), "The updater did not finish");
  assert.equal(JSON.parse(readFileSync(pkg)).version, rollback ? original : data.version);
  assert.ok(shell("$p.Id"), "The application did not restart");
  assert.ok(existsSync(join(home, "data/tenon.db")));
  console.log(rollback ? "Windows installer version mismatch rolled back" : "Windows update restarted and acknowledged the verified version");
  shell("$p | Stop-Process -Force");
  await delay(2000);
}
try {
  await attempt(true);
  await attempt(false);
} finally {
  shell("$p | Stop-Process -Force -ErrorAction SilentlyContinue");
  if (existsSync(exe)) execFileSync(exe, [join(dirname(pkg), "dist/cli.js"), "daemon", "stop", "--if-idle"],
    { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30000 });
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
