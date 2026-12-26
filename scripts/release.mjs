import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const core = ["desktop", "protocol", "daemon"];
const gallery = resolve(desktop, "../gallery");
const zip = "Tenon-arm64.zip";
const tgz = "daemon-arm64.tgz";
const args = process.argv.slice(2);
const [action, input, base, root, dir] = args;
const dry = args.at(-1) === "--dry-run";
const promote = action === "beta" || action === "stable";
const from = parseVersion(promote ? input?.slice(1) : base);
if (!(action === "pack" && args.length === 5 && root && dir && !dry && input === "alpha" && from?.channel === "stable" && !from.digest
  || action === "publish" && args.length === 2 && input && !dry
  || promote && args.length === (dry ? 3 : 2) && input?.startsWith("v") && from && !from.digest
    && (from.channel === "alpha" || action === "stable" && from.channel === "beta"))) {
  throw new Error("用法：pnpm release pack alpha 0.2.0 <检出根目录> <输出目录> | publish <输出目录> | beta v0.2.0-alpha.1 | stable v0.2.0-beta.1 [--dry-run]");
}

const command = "pnpm release " + args.join(" ");
let step = "检查发版参数";

function pluginNames(script) {
  const list = script.match(/for\s*\(const id of (\[[^\]]+\])\)/)?.[1];
  if (!list) throw new Error("无法读取 daemon/build-plugins.mjs 的插件名单");
  const ids = JSON.parse(list);
  if (!ids.length || !ids.every(id => /^[a-z0-9-]+$/.test(id))) throw new Error("插件名单无效");
  return ids.map(id => "plugins/" + id);
}

function checkRepo(cwd) {
  if (git(cwd, "rev-parse", "--show-toplevel") !== cwd) throw new Error("不是独立仓库");
  if (action !== "publish" && git(cwd, "status", "--porcelain")) throw new Error("工作区不干净");
}

function nextVersion(cwd, channel) {
  const tags = git(cwd, "ls-remote", "--tags", "--refs", "origin", "v" + from.base + "*")
    .split("\n").map(line => line.split("refs/tags/v")[1]);
  if (tags.includes(from.base)) throw new Error(from.base + " 已发正式版");
  if (channel === "stable") return from.base;
  const prefix = from.base + "-" + channel + ".";
  const max = Math.max(0, ...tags.filter(tag => tag?.startsWith(prefix)).map(tag => Number(parseVersion(tag)?.number ?? 0)));
  return prefix + (max + 1);
}

async function asset(output, name) {
  const path = join(output, name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { name, size: statSync(path).size, sha256: hash.digest("hex") };
}

async function pack(build, output, version, commits) {
  const app = join(output, "Tenon.app");
  mkdirSync(output, { recursive: true });
  for (const name of ["manifest.json", "verified.json", zip, tgz, "Tenon.app"]) {
    if (existsSync(join(output, name))) throw new Error("输出目录已有 " + name);
  }
  step = "打包 daemon";
  run(build, "node", "scripts/pack-daemon.mjs", version, ...(promote ? [] : ["--prebuilt"]));
  const runtime = JSON.parse(read(join(build, "dist/daemon/package.json"))).version;
  if (!parseVersion(runtime)?.digest || !runtime.startsWith(version + "+")) throw new Error("daemon 版本不匹配");
  step = "打包 App";
  if (promote) run(build, "pnpm", "build");
  run(build, "pnpm", "exec", "electron-builder", "--config", "electron-builder.yml", "--mac", "dir", "--arm64",
    "--publish", "never", "-c.extraMetadata.version=" + version);
  run(build, "ditto", "dist/mac-arm64/Tenon.app", app);
  step = "校验签名";
  run(build, "codesign", "--verify", "--deep", "--strict", app);
  step = "压缩和扫描产物";
  run(output, "ditto", "-c", "-k", "--keepParent", "Tenon.app", zip);
  run(build, "tar", "-czf", join(output, tgz), "-C", "dist", "daemon");
  const manifest = { version, commits, app: await asset(output, zip),
    daemon: { ...await asset(output, tgz), version: runtime } };
  writeFileSync(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  scanRelease(join(output, "manifest.json"), build);
  console.log(output, manifest);
}

async function packAlpha() {
  const work = realpathSync(root);
  const plugins = pluginNames(read(join(work, "daemon/build-plugins.mjs")));
  const commits = {};
  for (const name of [...core, ...plugins]) {
    step = "检查 " + name;
    const cwd = join(work, name);
    checkRepo(cwd);
    commits[name] = git(cwd, "rev-parse", "HEAD");
  }
  step = "核对已构建的内置插件";
  const built = readdirSync(join(work, "daemon/dist/builtins")).map(id => "plugins/" + id);
  if (built.length !== plugins.length || plugins.some(name => !built.includes(name))) throw new Error("请先构建全部内置插件");
  step = "读取远端版本";
  const build = join(work, "desktop");
  await pack(build, resolve(dir), nextVersion(build, "alpha"), commits);
}

async function verified(output) {
  step = "核对验收记录";
  if (!existsSync(join(output, "gallery/index.html"))) throw new Error("缺少界面截图 gallery/index.html");
  const bytes = readFileSync(join(output, "manifest.json"));
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (JSON.parse(read(join(output, "verified.json"))).manifestSha256 !== sha) throw new Error("verified.json 与 manifest.json 不一致");
  const manifest = JSON.parse(bytes);
  const parsed = parseVersion(manifest.version);
  if (parsed?.channel !== "alpha" || parsed.digest) throw new Error("只接受内测版清单");
  for (const [name, expected] of [[zip, manifest.app], [tgz, manifest.daemon]]) {
    const file = await asset(output, name);
    if (expected.name !== name || expected.size !== file.size || expected.sha256 !== file.sha256) {
      throw new Error(name + " 与 manifest.json 的大小或 SHA-256 不一致");
    }
  }
  return { manifest, sha };
}

// 在临时仓库核对远端历史和 tag，不改现有工作区的引用。插件名单始终取本次发版的 daemon。
function prepare(work, manifest, retry) {
  const commits = {};
  function checkout(name) {
    step = "检查 " + name;
    const local = resolve(desktop, "..", name);
    checkRepo(local);
    const cwd = join(work, name);
    git(local, "clone", "-q", "--no-checkout", "--single-branch", "--branch", "main", "--no-tags", "--",
      git(local, "remote", "get-url", "origin"), cwd);
    git(cwd, "fetch", "-q", "origin", "refs/tags/v*:refs/tags/v*");
    const commit = promote ? git(cwd, "rev-parse", "--verify", `refs/tags/${input}^{commit}`) : manifest.commits[name];
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("清单提交无效");
    if (retry && retry.commits[name] !== commit) throw new Error("与上次发版提交不一致");
    if (promote && git(local, "tag", "-l", input) && git(local, "rev-parse", `refs/tags/${input}^{commit}`) !== commit) {
      throw new Error(input + " 与远端不一致");
    }
    git(cwd, "merge-base", "--is-ancestor", commit, "origin/main");
    if (promote) git(cwd, "checkout", "-q", "--detach", commit);
    commits[name] = commit;
  }
  for (const name of core) checkout(name);
  const plugins = pluginNames(git(join(work, "daemon"), "show", commits.daemon + ":build-plugins.mjs"));
  for (const name of plugins) checkout(name);
  if (manifest && Object.keys(manifest.commits).length !== Object.keys(commits).length) throw new Error("清单仓库名单不一致");
  return { commits, plugins };
}

async function promoteBuild(work, plugins, commits, version, output) {
  for (const name of ["protocol", ...plugins, "daemon", "desktop"]) {
    step = "安装依赖 " + name;
    run(join(work, name), "pnpm", "install", "--frozen-lockfile");
    const script = name === "protocol" ? "build" : "typecheck";
    step = `${name} 的 pnpm ${script}`;
    run(join(work, name), "pnpm", script);
  }
  await pack(join(work, "desktop"), output, version, commits);
  step = "启动并核对 App 版本";
  const { withPackaged } = await import("../e2e/gallery/packaged.ts");
  const home = mkdtempSync("/tmp/tenon-smoke-");
  try {
    await withPackaged(join(output, "Tenon.app"), home, async (_page, actual) => {
      if (actual !== version) throw new Error(`App 版本应为 ${version}，实际为 ${actual}`);
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

// 只留最近发布的内测版截图，新版发布成功后才删上一版。
function keepGallery(output, version) {
  step = "已发布，留存截图";
  const name = version + ".html";
  mkdirSync(gallery, { recursive: true });
  copyFileSync(join(output, "gallery/index.html"), join(gallery, name));
  for (const old of readdirSync(gallery)) if (old.endsWith(".html") && old !== name) rmSync(join(gallery, old));
  console.log("截图留在 " + join(gallery, name));
}

async function release(work) {
  const retry = !dry && existsSync(pending) ? JSON.parse(read(pending)) : undefined;
  if (retry && retry.command !== command) throw new Error("请先完成 " + retry.command);
  const checked = promote ? undefined : await verified(resolve(input));
  if (retry && checked && retry.manifestSha256 !== checked.sha) throw new Error("与上次发版清单不一致");
  const { commits, plugins } = prepare(work, checked?.manifest, retry);
  step = "核对目标 tag";
  const version = checked?.manifest.version ?? retry?.version ?? nextVersion(join(work, "desktop"), action);
  const parsed = parseVersion(version);
  if (promote && (parsed?.channel !== action || parsed.base !== from.base || parsed.digest)) throw new Error("目标版本无效");
  if (checked && git(join(work, "desktop"), "tag", "-l", "v" + parsed.base)) throw new Error(parsed.base + " 已发正式版");
  const tag = "v" + version;
  const push = [];
  for (const [name, commit] of Object.entries(commits)) {
    const cwd = join(work, name);
    const local = resolve(desktop, "..", name);
    if (git(local, "tag", "-l", tag) && git(local, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) {
      throw new Error(name + " 本地已有冲突的 " + tag);
    }
    if (git(cwd, "tag", "-l", tag)) {
      if (!retry || git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) throw new Error(name + " 已有 " + tag);
    } else push.push(name);
  }
  mkdirSync(dist, { recursive: true });
  const output = promote ? mkdtempSync(join(dist, version + "-")) : resolve(input);
  if (promote) await promoteBuild(work, plugins, commits, version, output);
  if (dry) return;

  // 跨仓不能原子推送。中断后固定版本、提交和内测清单，只补缺失的 tag。
  if (!retry) writeFileSync(pending, JSON.stringify({ command, version, commits, manifestSha256: checked?.sha }), { flag: "wx" });
  for (const name of push) {
    step = `推送 ${name} ${tag}`;
    run(join(work, name), "git", "push", "origin", commits[name] + ":refs/tags/" + tag);
  }
  // 跨仓操作耗时较长，上传前再次确认输出目录仍是验收过的那一份。
  if (checked && (await verified(output)).sha !== checked.sha) throw new Error("发布期间清单有变化");
  step = "上传并发布 " + tag;
  run(output, "gh", "release", "create", tag, "--repo", "TenonADE/tenon-releases", "--title", version,
    "--notes", "macOS arm64", ...(parsed.channel === "stable" ? ["--latest"] : ["--prerelease", "--latest=false"]),
    "manifest.json", zip, tgz);
  rmSync(pending);
  if (checked) keepGallery(output, version);
}

const work = action === "pack" ? undefined : mkdtempSync(join(tmpdir(), "tenon-release-"));
try {
  if (work) await release(work);
  else await packAlpha();
} catch (error) {
  console.error(`${step}失败：${error.message}`);
  if (work && !dry && existsSync(pending)) console.error("请先核对 GitHub Release，如有未发布的同名草稿，清理草稿后再重试。进度保存在 " + pending);
  console.error(`修复后重试：${command}`);
  process.exitCode = 1;
} finally {
  if (work) rmSync(work, { recursive: true, force: true });
}
