import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    test ! -f "$ROOT/fail-push"
  else exec "${gitReal}" "$@"; fi`);
  stub("gh", 'echo "$*" >> "$ROOT/calls"');
  stub("pnpm", 'if [ "$1" = typecheck ] && [ -f "$ROOT/fail-types" ]; then exit 1; fi; if [ "$1" = build ]; then mkdir -p out; if [ -f "$ROOT/leak" ]; then echo "/Users/example/app" > out/main.js; fi; fi');
  stub("codesign", 'test ! -f "$ROOT/fail-sign"');
  stub("ditto", 'echo app > "$5"');
  stub("tar", 'echo daemon > "$2"');
  const commits: Record<string, string> = {};
  const source = "v0.2.0-alpha.9";
  for (const name of ["desktop", "protocol", "daemon", "plugins/sample", "plugins/other"]) {
    const cwd = join(root, name);
    const bare = join(root, name + ".git");
    mkdirSync(cwd, { recursive: true });
    git(cwd, "init", "-q", "-b", "main");
    git(cwd, "config", "user.name", "Test");
    git(cwd, "config", "user.email", "test@example.org");
    writeFileSync(join(cwd, ".git/info/exclude"), "dist/\n");
    writeFileSync(join(cwd, "package.json"), "{}");
    if (name === "daemon") writeFileSync(join(cwd, "build-plugins.mjs"), 'for (const id of ["sample"]) {}');
    if (name === "desktop") {
      mkdirSync(join(cwd, "scripts"));
      mkdirSync(join(cwd, "src/shared"), { recursive: true });
      for (const path of ["scripts/release.mjs", "scripts/scan-release.mjs", "src/shared/version.ts"]) {
        copyFileSync(path, join(cwd, path));
      }
      writeFileSync(join(cwd, "scripts/pack-daemon.mjs"), `
        import { mkdirSync, writeFileSync, existsSync } from "node:fs";
        if (process.argv[2].includes("beta") && existsSync("../plugins/sample/advanced")) throw Error("wrong checkout");
        mkdirSync("dist/daemon", { recursive: true });
        writeFileSync("dist/daemon/package.json", JSON.stringify({ version: process.argv[2] + "+123456789abc" }));
      `);
    }
    git(cwd, "add", "package.json", ...(name === "desktop" ? ["scripts", "src"] : name === "daemon" ? ["build-plugins.mjs"] : []));
    git(cwd, "commit", "-qm", "alpha");
    if (name !== "plugins/other") commits[name] = git(cwd, "rev-parse", "HEAD");
    git(cwd, "tag", source);
    git(cwd, "tag", "v0.2.0-alpha.2");
    writeFileSync(join(cwd, "advanced"), "");
    if (name === "daemon") writeFileSync(join(cwd, "build-plugins.mjs"), 'for (const id of ["sample","other"]) {}');
    git(cwd, "add", "advanced");
    git(cwd, "commit", "-qam", "main advanced");
    git(cwd, "clone", "-q", "--bare", cwd, bare);
    git(cwd, "remote", "add", "origin", bare);
  }
  const evidence = join(root, "evidence");
  mkdirSync(evidence);
  writeFileSync(join(evidence, "run.log"), "Launch e2e\nCleanup exit=0 Evidence: x\n");
  writeFileSync(join(evidence, "revisions"), ["desktop", "protocol", "daemon", "plugins/sample", "plugins/other"]
    .map((name) => `/job/work/${name} main ${git(join(root, name), "rev-parse", "HEAD")}\n`).join(""));
  const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/release.mjs", ...args], {
    cwd: desktop, encoding: "utf8", env: { ...process.env, ROOT: root, PATH: bin + ":" + process.env.PATH },
  });
  return { root, desktop, calls, commits, source, evidence, run };
}

it("按原 tag 晋级，使用原插件名单和提交；签名通过后才推 tag 并创建对应级别的 Release", () => {
  const { root, desktop, calls, commits, source, run } = fixture();
  const dry = run("beta", source, "--dry-run");
  expect(dry).toMatchObject({ status: 0 });
  for (const sha of Object.values(commits)) expect(dry.stdout).toContain(sha);
  expect(existsSync(calls)).toBe(false);
  expect(git(desktop, "status", "--porcelain", "--untracked-files=no")).toBe("");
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
  const beta = run("beta", source);
  expect(beta).toMatchObject({ status: 0 });
  for (const [repo, sha] of Object.entries(commits)) expect(read(calls)).toContain(repo + " push origin " + sha + ":refs/tags/v0.2.0-beta.1");
  expect(read(calls)).toMatch(/release create v0.2.0-beta.1 .*--prerelease --latest=false/);
  const stable = run("stable", source);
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

it("内测版按最大序号递增，推送中断时没有 Release，重试沿用原版本", () => {
  const { root, calls, evidence, run } = fixture();
  const fail = join(root, "fail-push");
  writeFileSync(fail, "");
  expect(run("alpha", "0.2.0", evidence).stderr).toContain("推送 desktop v0.2.0-alpha.10失败");
  expect(read(calls)).not.toContain("release create");
  rmSync(fail);
  git(join(root, "desktop.git"), "tag", "v0.2.0-alpha.10");
  const retry = run("alpha", "0.2.0");
  expect(retry).toMatchObject({ status: 0 });
  expect(read(calls).match(/desktop push/g)).toHaveLength(1);
  expect(read(calls)).toMatch(/release create v0.2.0-alpha.10 .*--prerelease/);
}, 30000);

it("正式发内测版时没给证据、验收未通过、提交不一致或类型检查失败均不推送", () => {
  const { root, desktop, calls, evidence, run } = fixture();
  const reject = (reason: string, ...args: string[]) => {
    const result = run("alpha", "0.2.0", ...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
    expect(existsSync(calls)).toBe(false);
    expect(existsSync(join(desktop, "dist/pending-release.json"))).toBe(false);
  };
  reject("没给已验收的提交");
  const types = join(root, "fail-types");
  writeFileSync(types, "");
  reject("plugins/sample 的 pnpm typecheck", evidence);
  reject("plugins/sample 的 pnpm typecheck", "--dry-run");
  rmSync(types);
  const revisions = read(join(evidence, "revisions"));
  for (const name of ["protocol", "plugins/other"]) {
    const head = git(join(root, name), "rev-parse", "HEAD");
    const old = git(join(root, name), "rev-parse", "HEAD~");
    writeFileSync(join(evidence, "revisions"), revisions.replace(`/${name} main ${head}`, `/${name} main ${old}`));
    reject(`${name}：将打包 ${head}，已验收 ${old}`, evidence);
  }
  writeFileSync(join(evidence, "revisions"), revisions);
  writeFileSync(join(evidence, "run.log"), "Launch e2e\nCleanup exit=1 Evidence: x\n");
  reject("不是通过的 e2e 验收", evidence);
}, 30000);
