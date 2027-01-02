import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const read = (file: string) => readFileSync(file, "utf8");

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "release-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const desktop = join(root, "desktop");
  const bin = join(root, "bin");
  const calls = join(root, "calls");
  mkdirSync(bin);
  const stub = (name: string, body: string) => writeFileSync(join(bin, name), "#!/bin/sh\nset -eu\n" + body, { mode: 0o755 });
  // clone、fetch、检出用真实 Git。拦截所有 push，只记录参数，gh 也不连接外网。
  const gitReal = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  stub("git", `if [ "$1" = push ]; then
    echo "$PWD $*" >> "$ROOT/calls"
    if [ -f "$ROOT/change-apk" ]; then printf bad > "$ROOT/output/Tenon-arm64.apk"; fi
    test ! -f "$ROOT/fail-push"
  else exec "${gitReal}" "$@"; fi`);
  stub("gh", `if [ "$1" = api ]; then
    case "$2" in
      */actions/runs/42) cat "$ROOT/workflow.json" ;;
      */assets/123) cat "$ROOT/previous" ;;
      *) if [ -f "$ROOT/previous" ]; then
           printf '2026-12-31T00:00:00Z\\tv0.2.0-beta.1\\t123\\n'
         fi
         printf '2026-12-30T00:00:00Z\\tv0.2.0-alpha.20\\t100\\n' ;;
    esac
  elif [ "$1" = workflow ]; then
    echo "$*" > "$ROOT/dispatch"
    echo "https://github.com/TenonADE/tenon-desktop/actions/runs/42"
  elif [ "$1 $2" = "run download" ]; then
    case "$7" in
      *-linux-x64) cp "$ROOT/linux.json" .; printf 'tgz' > daemon-linux-x64.tgz ;;
      *) cp "$ROOT/windows.json" .; printf 'exe' > "$7.exe" ;;
    esac
  else echo "$*" >> "$ROOT/calls"; fi`);
  stub("pnpm", 'if [ "$1" = typecheck ] && [ -f "$ROOT/fail-types" ]; then exit 1; fi; if [ "$1" = build ]; then mkdir -p out; if [ -f "$ROOT/leak" ]; then echo "/Users/example/app" > out/main.js; fi; fi; if [ "$1" = exec ]; then case "$*" in *"--mac dmg"*) echo dmg > dist/Tenon-arm64.dmg ;; esac; fi');
  stub("codesign", 'test ! -f "$ROOT/fail-sign"');
  stub("ditto", 'if [ "$1" = -c ]; then echo app > "$5"; else mkdir -p "$2"; fi');
  stub("tar", 'echo daemon > "$2"');
  const commits: Record<string, string> = {};
  const source = "v0.2.0-alpha.9";
  for (const name of ["desktop", "protocol", "daemon", "mobile", "plugins/sample", "plugins/other"]) {
    const cwd = join(root, name);
    const bare = join(root, name + ".git");
    mkdirSync(cwd, { recursive: true });
    git(cwd, "init", "-q", "-b", "main");
    git(cwd, "config", "user.name", "Test");
    git(cwd, "config", "user.email", "test@example.org");
    writeFileSync(join(cwd, ".git/info/exclude"), "dist/\nout/\n");
    writeFileSync(join(cwd, "package.json"), "{}");
    if (name === "daemon") writeFileSync(join(cwd, "build-plugins.mjs"), 'for (const id of ["sample"]) {}');
    if (name === "desktop") {
      mkdirSync(join(cwd, "scripts"));
      mkdirSync(join(cwd, "e2e/gallery"), { recursive: true });
      writeFileSync(join(cwd, "e2e/gallery/packaged.ts"), `
        import { readFileSync, existsSync } from "node:fs";
        export async function withPackaged(app, home, run) {
          if (!existsSync(app) || !existsSync(home)) throw Error("missing app or home");
          const version = JSON.parse(readFileSync(app + "/../manifest.json")).version;
          await run(null, existsSync(process.env.ROOT + "/wrong-version") ? "0.1.0" : version);
        }
      `);
      mkdirSync(join(cwd, "src/shared"), { recursive: true });
      for (const path of ["scripts/release.mjs", "scripts/scan-release.mjs", "scripts/render-installer.mjs",
        "scripts/install.sh", "scripts/install-service.mjs", "src/shared/version.ts"]) {
        copyFileSync(path, join(cwd, path));
      }
      writeFileSync(join(cwd, "scripts/pack-daemon.mjs"), `
        import { mkdirSync, writeFileSync, existsSync } from "node:fs";
        if (process.argv[2].includes("beta") && existsSync("../plugins/sample/advanced")) throw Error("wrong checkout");
        mkdirSync("dist/daemon", { recursive: true });
        writeFileSync("dist/daemon/package.json", JSON.stringify({ version: process.argv[2] + "+123456789abc" }));
      `);
    }
    git(cwd, "add", "package.json", ...(name === "desktop" ? ["scripts", "src", "e2e"] : name === "daemon" ? ["build-plugins.mjs"] : []));
    git(cwd, "commit", "-qm", "alpha");
    if (name !== "plugins/other" && name !== "mobile") commits[name] = git(cwd, "rev-parse", "HEAD");
    git(cwd, "tag", source);
    git(cwd, "tag", "v0.2.0-alpha.2");
    writeFileSync(join(cwd, "advanced"), "");
    if (name === "daemon") writeFileSync(join(cwd, "build-plugins.mjs"), 'for (const id of ["sample","other"]) {}');
    git(cwd, "add", "advanced");
    git(cwd, "commit", "-qam", "main advanced");
    git(cwd, "clone", "-q", "--bare", cwd, bare);
    git(cwd, "remote", "add", "origin", bare);
  }
  const output = join(root, "output");
  mkdirSync(join(desktop, "out"));
  for (const id of ["sample", "other"]) mkdirSync(join(root, "daemon/dist/builtins", id), { recursive: true });
  const verify = () => {
    const manifestSha256 = createHash("sha256").update(read(join(output, "manifest.json"))).digest("hex");
    writeFileSync(join(output, "verified.json"), JSON.stringify({ manifestSha256 }));
  };
  const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/release.mjs", ...args], {
    cwd: desktop, encoding: "utf8", env: { ...process.env, ROOT: root, PATH: bin + ":" + process.env.PATH },
  });
  const signed = (dir: string, versionCode = 8) => {
    const { version, commits: sources } = JSON.parse(read(join(dir, "manifest.json")));
    const file = join(root, "signed.apk");
    writeFileSync(file, "apk");
    const info = { version, versionCode, protocol: sources.protocol, mobile: git(join(root, "mobile"), "rev-parse", source),
      size: 3, sha256: createHash("sha256").update("apk").digest("hex") };
    writeFileSync(file + ".json", JSON.stringify(info));
    return { file, info };
  };
  return { root, desktop, calls, commits, source, output, verify, run, signed };
}

it("仅放行 daemon 的完整网段表，其他内网地址仍被拦截", () => {
  const { desktop } = fixture();
  mkdirSync(join(desktop, "out/main"));
  const main = join(desktop, "out/main/index.js");
  const scan = () => spawnSync(process.execPath, ["--input-type=module", "-e",
    'import { scanRelease } from "./scripts/scan-release.mjs"; scanRelease("package.json")'],
    { cwd: desktop, encoding: "utf8" });
  mkdirSync(join(desktop, "dist/daemon/dist/api"), { recursive: true });
  const daemon = join(desktop, "dist/daemon/dist/api/network.js");
  const subnets = '    ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],';
  writeFileSync(daemon, subnets);
  expect(scan().status).toBe(0);
  writeFileSync(daemon, subnets + ' "10.2.3.4"');
  expect(scan().stderr).toContain("产物含内网地址");
  writeFileSync(daemon, subnets);
  writeFileSync(main, subnets);
  expect(scan().stderr).toContain("产物含内网地址");
}, 30000);

it("按原 tag 晋级，使用原插件名单和提交；签名通过后才推 tag 并创建对应级别的 Release", () => {
  const { root, desktop, calls, commits, source, run } = fixture();
  const dry = run("beta", source, "--dry-run");
  expect(dry).toMatchObject({ status: 0 });
  for (const sha of Object.values(commits)) expect(dry.stdout).toContain(sha);
  expect(existsSync(calls)).toBe(false);
  expect(git(desktop, "status", "--porcelain", "--untracked-files=no")).toBe("");
  const types = join(root, "fail-types");
  writeFileSync(types, "");
  expect(run("beta", source).stderr).toContain("plugins/sample 的 pnpm typecheck");
  expect(existsSync(calls)).toBe(false);
  rmSync(types);
  const sign = join(root, "fail-sign");
  writeFileSync(sign, "");
  expect(run("beta", source).stderr).toContain("校验签名失败");
  expect(existsSync(calls)).toBe(false);
  rmSync(sign);
  const leak = join(root, "leak");
  writeFileSync(leak, "");
  expect(run("beta", source).stderr).toContain("产物含用户目录");
  expect(existsSync(calls)).toBe(false);
  rmSync(leak);
  const wrong = join(root, "wrong-version");
  writeFileSync(wrong, "");
  expect(run("beta", source).stderr).toContain("App 版本应为");
  expect(existsSync(calls)).toBe(false);
  rmSync(wrong);
  const beta = run("beta", source);
  expect(beta).toMatchObject({ status: 0 });
  for (const [repo, sha] of Object.entries(commits)) expect(read(calls)).toContain(repo + " push origin " + sha + ":refs/tags/v0.2.0-beta.1");
  expect(read(calls)).toMatch(/release create v0.2.0-beta.1 .*--prerelease --latest=false/);
  for (const [repo, sha] of Object.entries(commits)) git(join(root, repo + ".git"), "tag", "v0.2.0-beta.1", sha);
  const stable = run("stable", "v0.2.0-beta.1");
  expect(stable).toMatchObject({ status: 0 });
  expect(read(calls)).toMatch(/release create v0.2.0 .*--latest /);
}, 30000);

it("插件脏、远端缺 tag、tag 不在 main 或目标 tag 冲突均中止", () => {
  const { root, calls, source, run } = fixture();
  const dirty = join(root, "plugins/sample/dirty");
  const bare = join(root, "plugins/sample.git");
  const reject = () => {
    const result = run("beta", source);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("plugins/sample");
    expect(existsSync(calls)).toBe(false);
  };
  writeFileSync(dirty, "");
  reject();
  rmSync(dirty);
  git(bare, "tag", "-d", source);
  reject();
  const other = git(bare, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit-tree", "HEAD^{tree}", "-m", "other");
  git(bare, "tag", source, other);
  git(join(root, "plugins/sample"), "tag", "-d", source);
  reject();
  git(bare, "tag", "-d", source);
  git(bare, "tag", source, "HEAD~");
  git(bare, "tag", "v0.2.0-beta.1");
  reject();
}, 30000);

it("两个 macOS 增量包都纳入验收和上传，损坏时不推送", () => {
  const { root, calls, output, verify, run } = fixture();
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  const file = join(output, "manifest.json");
  const manifest = JSON.parse(read(file));
  const sha = createHash("sha256").update("part").digest("hex");
  const part = (name: string) => {
    writeFileSync(join(output, name), "part");
    return { name, size: 4, sha256: sha };
  };
  const patch = part("Tenon-arm64-incremental.tgz");
  const modules = part("Tenon-arm64-modules.tgz");
  verify();
  expect(run("publish", output).stderr).toContain("增量包尚未登记");
  manifest.incremental = { patch, modules, appSha256: sha, frameworksSha256: sha, modulesSha256: sha };
  writeFileSync(file, JSON.stringify(manifest));
  verify();
  for (const asset of [patch, modules]) {
    writeFileSync(join(output, asset.name), "oops");
    expect(run("publish", output).stderr).toContain(asset.name + " 与 manifest.json");
    expect(existsSync(calls)).toBe(false);
    writeFileSync(join(output, asset.name), "part");
  }
  expect(run("publish", output).status).toBe(0);
  expect(read(calls)).toContain(patch.name + " " + modules.name);
}, 30_000);

it("内测版只打包一次，中断后复用清单并跳过已推的 tag", () => {
  const { root, calls, output, verify, run } = fixture();
  const wrong = join(root, "wrong-version");
  writeFileSync(wrong, "");
  expect(run("pack", "alpha", "0.2.0", root, join(root, "wrong-output")).stderr).toContain("启动并核对 App 版本失败");
  rmSync(wrong);
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  expect(existsSync(calls)).toBe(false);
  expect(existsSync(join(output, "Tenon.app"))).toBe(true);
  verify();
  // 发布和重试均不能再打包。
  writeFileSync(join(root, "fail-sign"), "");
  const fail = join(root, "fail-push");
  writeFileSync(fail, "");
  expect(run("publish", output).stderr).toContain("推送 desktop v0.2.0-alpha.10失败");
  expect(read(calls)).not.toContain("release create");
  rmSync(fail);
  git(join(root, "desktop.git"), "tag", "v0.2.0-alpha.10");
  const manifest = join(output, "manifest.json");
  const original = read(manifest);
  writeFileSync(manifest, original + "\n");
  verify();
  expect(run("publish", output).stderr).toContain("与上次发版清单不一致");
  writeFileSync(manifest, original);
  verify();
  expect(run("publish", output).status).toBe(0);
  expect(read(calls).match(/desktop push/g)).toHaveLength(1);
  expect(read(calls)).toMatch(/release create v0.2.0-alpha.10 .*--prerelease.*manifest.json Tenon-arm64.dmg Tenon-arm64.zip daemon-arm64.tgz/);
}, 30000);

it("拒绝旧入口、缺验收记录、清单或压缩包被改和未合入 main 的提交", () => {
  const { root, desktop, calls, output, verify, run } = fixture();
  const reject = (reason: string) => {
    const result = run("publish", output);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
    expect(existsSync(calls)).toBe(false);
    expect(existsSync(join(desktop, "dist/pending-release.json"))).toBe(false);
  };
  expect(run("alpha", "0.2.0", output).status).toBe(1);
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  reject("verified.json");
  verify();
  const manifest = join(output, "manifest.json");
  writeFileSync(manifest, read(manifest) + "\n");
  reject("verified.json 与 manifest.json 不一致");
  verify();
  for (const name of ["Tenon-arm64.dmg", "Tenon-arm64.zip", "daemon-arm64.tgz"]) {
    const path = join(output, name);
    const original = read(path);
    writeFileSync(path, "X" + original.slice(1));
    reject(name);
    writeFileSync(path, original);
  }
  git(join(root, "plugins/other.git"), "update-ref", "refs/heads/main", "HEAD~");
  reject("origin/main");
}, 30000);

it("登记核对桌面验收摘要与签名机记录，发布拒绝版本号重用和 APK 篡改", () => {
  const { root, output, calls, run, signed } = fixture();
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  const manifest = join(output, "manifest.json");
  const record = join(output, "verified.json");
  const checksum = () => createHash("sha256").update(read(manifest)).digest("hex");
  const { file, info } = signed(output);
  const register = () => run("android", output, file);
  writeFileSync(record, JSON.stringify({ manifestSha256: "wrong" }));
  expect(register().stderr).toContain("verified.json 与 manifest.json 不一致");
  writeFileSync(record, JSON.stringify({ manifestSha256: checksum(), tested: true }));
  const dest = join(output, "Tenon-arm64.apk");
  for (const change of [{ version: "0.2.0" }, { versionCode: 7 }, { protocol: "f".repeat(40) }, { sha256: "0".repeat(64) }]) {
    writeFileSync(file + ".json", JSON.stringify({ ...info, ...change }));
    expect(register().status).toBe(1);
    expect(existsSync(dest)).toBe(false);
  }
  writeFileSync(file + ".json", JSON.stringify(info));
  expect(register().status).toBe(0);
  expect(register().stderr).toContain("已登记 APK");
  expect(JSON.parse(read(record))).toEqual({ manifestSha256: checksum(), tested: true });
  expect(JSON.parse(read(manifest))).toMatchObject({ commits: { mobile: info.mobile },
    android: { name: "Tenon-arm64.apk", versionCode: 8, size: 3, sha256: info.sha256 } });
  for (const bytes of ["ap", "bad"]) {
    writeFileSync(dest, bytes);
    expect(run("publish", output).stderr).toContain("Tenon-arm64.apk 与 manifest.json");
  }
  writeFileSync(dest, "apk");
  const previous = join(root, "previous");
  writeFileSync(previous, JSON.stringify({ version: "0.2.0-beta.1", android: { name: "Tenon-arm64.apk", versionCode: 8 } }));
  expect(run("android-code").stdout.trim()).toBe("9");
  expect(run("publish", output).stderr).toContain("versionCode 应为 9");
  expect(existsSync(calls)).toBe(false);
  rmSync(previous);
  const change = join(root, "change-apk");
  writeFileSync(change, "");
  expect(run("publish", output).stderr).toContain("Tenon-arm64.apk 与 manifest.json");
  expect(read(calls)).not.toContain("release create");
  rmSync(change);
  writeFileSync(dest, "apk");
  expect(run("publish", output).status).toBe(0);
  expect(read(calls)).toContain("mobile push origin " + info.mobile + ":refs/tags/v0.2.0-alpha.10");
  expect(read(calls)).toMatch(/release create v0.2.0-alpha.10 .*manifest.json Tenon-arm64.dmg Tenon-arm64.zip daemon-arm64.tgz Tenon-arm64.apk install.sh\n$/);
}, 30000);

it("安装器固定版本并校验 Linux 来源、压缩包和验收后的脚本", () => {
  const { root, output, calls, run, verify } = fixture();
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  verify();
  const manifest = join(output, "manifest.json");
  const { version, commits, installer } = JSON.parse(read(manifest));
  const entry = join(output, "install.sh");
  const script = read(entry);
  expect(script).toContain("version='" + version + "'");
  expect(script).toContain(read("scripts/install-service.mjs"));
  expect(installer.sha256).toBe(createHash("sha256").update(script).digest("hex"));
  const workflow = { event: "workflow_dispatch", head_branch: "main", path: ".github/workflows/daemon-linux.yml",
    status: "completed", conclusion: "success", head_repository: { full_name: "TenonADE/tenon-desktop" } };
  const job = join(root, "workflow.json");
  const register = () => run("linux", output, "42");
  const file = join(output, "daemon-linux-x64.tgz");
  const info = { version, commits, runtime: version + "+abcdef123456", size: 3, sha256: createHash("sha256").update("tgz").digest("hex") };
  writeFileSync(job, JSON.stringify({ ...workflow, path: ".github/workflows/windows.yml" }));
  expect(register().stderr).toContain("只接受 desktop 主线手动构建的 Linux 产物");
  writeFileSync(job, JSON.stringify(workflow));
  for (const change of [{ commits: { ...commits, daemon: "f".repeat(40) } }, { sha256: "0".repeat(64) }]) {
    writeFileSync(join(root, "linux.json"), JSON.stringify({ ...info, ...change }));
    expect(register().status).toBe(1);
    expect(existsSync(file)).toBe(false);
  }
  writeFileSync(join(root, "linux.json"), JSON.stringify(info));
  expect(run("linux", output).status).toBe(0);
  expect(read(join(root, "dispatch"))).toContain("workflow run daemon-linux.yml");
  expect(JSON.parse(read(manifest)).linuxDaemon).toEqual({ name: "daemon-linux-x64.tgz", size: 3, sha256: info.sha256, version: info.runtime });
  expect(JSON.parse(read(join(output, "verified.json"))).linuxRun).toBe("42");
  writeFileSync(entry, script + "exit 1");
  expect(run("publish", output).stderr).toContain("install.sh 与 manifest.json");
  writeFileSync(entry, script);
  writeFileSync(file, "bad");
  expect(run("publish", output).stderr).toContain("daemon-linux-x64.tgz 与 manifest.json");
  expect(existsSync(calls)).toBe(false);
  writeFileSync(file, "tgz");
  expect(run("publish", output).status).toBe(0);
  expect(read(calls)).toContain("daemon-arm64.tgz install.sh daemon-linux-x64.tgz");
}, 30000);

it("Windows 锁定桌面各仓提交，拒绝分支构建和不同源码，登记后和安卓一起复核上传", () => {
  const { root, output, calls, run, signed, verify } = fixture();
  expect(run("pack", "alpha", "0.2.0", root, output).status).toBe(0);
  verify();
  const manifest = join(output, "manifest.json");
  const { version, commits } = JSON.parse(read(manifest));
  const { file } = signed(output);
  expect(run("android", output, file).status).toBe(0);
  const workflow = { event: "workflow_dispatch", head_branch: "main", path: ".github/workflows/windows.yml",
    status: "completed", conclusion: "success", head_repository: { full_name: "TenonADE/tenon-desktop" } };
  const job = join(root, "workflow.json");
  const register = () => run("windows", output, "42");
  const exe = join(output, "Tenon-windows-x64.exe");
  const info = { version, commits, runtime: version + "+0123456789ab", size: 3, sha256: createHash("sha256").update("exe").digest("hex") };
  for (const bad of [{ event: "pull_request" }, { head_branch: "feat/test" }, { conclusion: "failure" }]) {
    writeFileSync(job, JSON.stringify({ ...workflow, ...bad }));
    expect(register().status).toBe(1);
  }
  writeFileSync(job, JSON.stringify(workflow));
  for (const change of [{ version: "0.1.0" }, { commits: { ...commits, daemon: "f".repeat(40) } }, { runtime: "0.1.0+0123456789ab" },
    { size: 1 }, { sha256: "0".repeat(64) }]) {
    writeFileSync(join(root, "windows.json"), JSON.stringify({ ...info, ...change }));
    expect(register().status).toBe(1);
    expect(existsSync(exe)).toBe(false);
  }
  writeFileSync(join(root, "windows.json"), JSON.stringify(info));
  const added = run("windows", output);
  expect(added).toMatchObject({ status: 0 });
  expect(read(join(root, "dispatch"))).toContain("--ref main -f version=" + version + " -f commits=" + JSON.stringify(commits));
  expect(register().stderr).toContain("已登记 Windows");
  expect(JSON.parse(read(manifest)).windows).toEqual({ name: "Tenon-windows-x64.exe", size: 3, sha256: info.sha256, runtime: info.runtime });
  expect(JSON.parse(read(join(output, "verified.json"))).windowsRun).toBe("42");
  writeFileSync(exe, "bad");
  expect(run("publish", output).stderr).toContain("Tenon-windows-x64.exe 与 manifest.json");
  expect(existsSync(calls)).toBe(false);
  writeFileSync(exe, "exe");
  expect(run("publish", output).status).toBe(0);
  expect(read(calls)).toContain("macOS arm64, Windows x64, Android arm64");
  expect(read(calls)).toContain("Tenon-arm64.dmg Tenon-arm64.zip daemon-arm64.tgz Tenon-windows-x64.exe Tenon-arm64.apk");
}, 30000);

it.each(["beta", "stable"])("%s 从原 tag 验收后可登记同一提交的 APK 再发布", channel => {
  const { root, desktop, source, calls, run, signed } = fixture();
  expect(run(channel, source, "--dry-run").status).toBe(0);
  const dist = join(desktop, "dist");
  const output = join(dist, readdirSync(dist)[0]!);
  const { file } = signed(output);
  expect(run("android", output, file).status).toBe(0);
  expect(JSON.parse(read(join(output, "verified.json")))).toMatchObject({ sourceTag: source, tested: false });
  expect(existsSync(calls)).toBe(false);
  const mobile = join(root, "mobile.git");
  git(mobile, "tag", "-d", source);
  git(mobile, "tag", source, "HEAD");
  expect(run("publish", output).stderr).toContain("mobile 与晋级来源 tag 不一致");
  expect(existsSync(calls)).toBe(false);
  git(mobile, "tag", "-d", source);
  git(mobile, "tag", source, "HEAD~");
  expect(run("publish", output).status).toBe(0);
  expect(read(calls)).toContain(channel === "stable" ? "release create v0.2.0 " : "release create v0.2.0-beta.1 ");
  expect(read(calls)).toContain("daemon-arm64.tgz Tenon-arm64.apk");
}, 30000);
