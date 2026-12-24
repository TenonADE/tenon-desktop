import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseVersion } from "../src/shared/version.ts";
import { scanRelease } from "./scan-release.mjs";

const desktop = resolve(import.meta.dirname, "..");
const dist = join(desktop, "dist");
const pending = join(dist, "pending-release.json");
const read = file => readFileSync(file, "utf8");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
const args = process.argv.slice(2);
const dry = args.at(-1) === "--dry-run";
const [channel, input, evidence, ...rest] = dry ? args.slice(0, -1) : args;
const source = channel === "alpha" ? undefined : input;
const from = parseVersion(source ? source.slice(1) : input);
if (!from || from.digest || rest.length || (source && evidence !== undefined) || !(source
  ? source.startsWith("v") && (channel === "beta" && from.channel === "alpha" || channel === "stable" && from.channel !== "stable")
  : channel === "alpha" && from.channel === "stable")) {
  throw new Error("pnpm release alpha 0.2.0 <验收证据目录> | beta v0.2.0-alpha.1 | stable v0.2.0-beta.1 [--dry-run]");
}

const work = mkdtempSync(join(tmpdir(), "tenon-release-"));
const build = join(work, "desktop");
let step = "检查发版参数";
const command = `pnpm release ${channel} ${input}`;
const commits = {};
const localRepo = name => name === "desktop" ? desktop : resolve(desktop, "..", name);

// 每仓只在临时目录取远端 main 和 tag。晋级时插件名单也要读原版 daemon。
function checkout(name, retry) {
  step = "检查 " + name;
  const local = localRepo(name);
  if (git(local, "rev-parse", "--show-toplevel") !== local) throw new Error("不是独立仓库");
  if (git(local, "status", "--porcelain")) throw new Error("工作区不干净");
  const cwd = join(work, name);
  git(local, "clone", "-q", "--no-checkout", "--single-branch", "--branch", "main", "--no-tags", "--",
    git(local, "remote", "get-url", "origin"), cwd);
  git(cwd, "fetch", "-q", "origin", "refs/tags/v*:refs/tags/v*");
  const main = git(cwd, "rev-parse", "origin/main");
  if (!source && !retry && git(local, "rev-parse", "HEAD") !== main) throw new Error("HEAD 与 origin/main 不一致");
  const commit = source ? git(cwd, "rev-parse", "--verify", `refs/tags/${source}^{commit}`) : retry?.commits[name] ?? main;
  if (retry && retry.commits[name] !== commit) throw new Error("与上次发版提交不一致");
  if (source && git(local, "tag", "-l", source) && git(local, "rev-parse", `refs/tags/${source}^{commit}`) !== commit) {
    throw new Error(source + " 与远端不一致");
  }
  git(cwd, "merge-base", "--is-ancestor", commit, "origin/main");
  git(cwd, "checkout", "-q", "--detach", commit);
  commits[name] = commit;
}

// 证据目录由根仓的 verify.sh 生成，revisions 每行是“检出路径 请求的版本 实际提交”。
function checkVerified() {
  step = "核对已验收提交";
  const log = read(join(evidence, "run.log"));
  if (!/^Launch e2e$/m.test(log) || !/^Cleanup exit=0 /m.test(log)) throw new Error(evidence + " 不是通过的 e2e 验收");
  const revisions = read(join(evidence, "revisions"));
  const wrong = Object.entries(commits).flatMap(([name, commit]) => {
    const verified = revisions.match(new RegExp(`/work/${name} \\S+ ([0-9a-f]{40})$`, "m"))?.[1];
    return verified === commit ? [] : [`${name}：将打包 ${commit}，已验收 ${verified ?? "无记录"}`];
  });
  if (wrong.length) throw new Error("提交不一致\n" + wrong.join("\n"));
}

function nextVersion() {
  if (git(build, "tag", "-l", "v" + from.base)) throw new Error(from.base + " 已发正式版");
  if (channel === "stable") return from.base;
  const prefix = from.base + "-" + channel + ".";
  const tags = git(build, "tag", "-l", "v" + prefix + "*").split("\n");
  const max = Math.max(...tags.map(tag => Number(parseVersion(tag.slice(1))?.number ?? 0)));
  return prefix + (max + 1);
}

async function asset(dir, name) {
  const path = join(dir, name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { name, size: statSync(path).size, sha256: hash.digest("hex") };
}

async function release() {
  const retry = !dry && existsSync(pending) ? JSON.parse(read(pending)) : undefined;
  if (retry && retry.command !== command) throw new Error("请先完成 " + retry.command);
  // 重试用进度文件里固定的提交，首次运行时已核对过。
  if (channel === "alpha" && !dry && !retry && !evidence) {
    throw new Error("没给已验收的提交，请传入 verify.sh e2e 的证据目录：" + command + " <验收证据目录>");
  }
  for (const name of ["desktop", "protocol", "daemon"]) checkout(name, retry);
  const list = read(join(work, "daemon/build-plugins.mjs")).match(/for\s*\(const id of (\[[^\]]+\])\)/)?.[1];
  if (!list) throw new Error("无法读取 daemon/build-plugins.mjs 的插件名单");
  const ids = JSON.parse(list);
  if (!ids.length || !ids.every(id => /^[a-z0-9-]+$/.test(id))) throw new Error("插件名单无效");
  const plugins = ids.map(id => "plugins/" + id);
  for (const name of plugins) checkout(name, retry);
  if (evidence) checkVerified();
  step = "核对目标 tag";
  const version = retry?.version ?? nextVersion();
  const parsed = parseVersion(version);
  if (parsed?.channel !== channel || parsed.base !== from.base || parsed.digest) throw new Error("目标版本无效");
  const tag = "v" + version;
  const push = [];
  for (const [name, commit] of Object.entries(commits)) {
    const cwd = join(work, name);
    const local = localRepo(name);
    if (git(local, "tag", "-l", tag) && git(local, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) {
      throw new Error(name + " 本地已有冲突的 " + tag);
    }
    if (git(cwd, "tag", "-l", tag)) {
      if (!retry || git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) throw new Error(name + " 已有 " + tag);
    } else push.push(name);
  }
  console.log(tag, commits);
  for (const name of ["protocol", ...plugins, "daemon", "desktop"]) {
    step = "安装依赖 " + name;
    run(join(work, name), "pnpm", "install", "--frozen-lockfile");
    // protocol 没有 typecheck 脚本，它的 build 就是 tsc，类型错误同样会失败。
    const script = name === "protocol" ? "build" : "typecheck";
    step = `${name} 的 pnpm ${script} `;
    run(join(work, name), "pnpm", script);
  }
  step = "打包 daemon";
  run(build, "node", "scripts/pack-daemon.mjs", version);
  const runtime = JSON.parse(read(join(build, "dist/daemon/package.json"))).version;
  if (!parseVersion(runtime)?.digest || !runtime.startsWith(version + "+")) throw new Error("daemon 版本不匹配");
  step = "构建 App";
  run(build, "pnpm", "build");
  run(build, "pnpm", "exec", "electron-builder", "--config", "electron-builder.yml", "--mac", "dir", "--arm64",
    "--publish", "never", "-c.extraMetadata.version=" + version);
  const app = "dist/mac-arm64/Tenon.app";
  step = "校验签名";
  run(build, "codesign", "--verify", "--deep", "--strict", app);
  step = "压缩和扫描产物";
  const dir = join(build, "dist", version);
  mkdirSync(dir);
  run(build, "ditto", "-c", "-k", "--keepParent", app, join(dir, "Tenon-arm64.zip"));
  run(build, "tar", "-czf", join(dir, "daemon-arm64.tgz"), "-C", "dist", "daemon");
  const manifest = { version, commits, app: await asset(dir, "Tenon-arm64.zip"),
    daemon: { ...await asset(dir, "daemon-arm64.tgz"), version: runtime } };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  scanRelease(join(dir, "manifest.json"), build);
  mkdirSync(dist, { recursive: true });
  const output = mkdtempSync(join(dist, version + "-"));
  for (const name of ["manifest.json", manifest.app.name, manifest.daemon.name]) renameSync(join(dir, name), join(output, name));
  console.log(output, manifest);
  if (dry) return;

  // 跨仓不能原子推送。中断后固定版本与提交，只补缺失的 tag，绝不移动已有 tag。
  if (!retry) writeFileSync(pending, JSON.stringify({ command, version, commits }), { flag: "wx" });
  for (const name of push) {
    step = `推送 ${name} ${tag}`;
    run(join(work, name), "git", "push", "origin", commits[name] + ":refs/tags/" + tag);
  }
  step = "上传并发布 " + tag;
  // gh 带附件创建时先上传到草稿，附件全部上传成功才公开。
  run(output, "gh", "release", "create", tag, "--repo", "TenonADE/tenon-releases", "--title", version,
    "--notes", "macOS arm64", ...(channel === "stable" ? ["--latest"] : ["--prerelease", "--latest=false"]),
    "manifest.json", manifest.app.name, manifest.daemon.name);
  rmSync(pending);
}

try {
  await release();
} catch (error) {
  console.error(`${step}失败：${error.message}`);
  if (!dry && existsSync(pending)) console.error("请先核对 GitHub Release，如有未发布的同名草稿，清理草稿后再重试。进度保存在 " + pending);
  console.error(`修复后重试：${command}${evidence ? " " + evidence : ""}${dry ? " --dry-run" : ""}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
