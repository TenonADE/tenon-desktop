// 在一次性 runner 的检出根目录运行。输入只允许已知仓库的完整提交号。
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const requested = process.env.TENON_COMMITS ? JSON.parse(process.env.TENON_COMMITS) : undefined;
const commits = {};
const git = (...args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { encoding: "utf8" }).trim();
function checkout(name, repo) {
  const sha = requested?.[name];
  if (requested !== undefined && (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))) throw new Error("Missing commit: " + name);
  if (name !== "desktop") {
    git("init", "-q", name);
    git("-C", name, "remote", "add", "origin", "https://github.com/TenonADE/" + repo + ".git");
  }
  if (sha || name !== "desktop") {
    git("-C", name, "fetch", "--quiet", "--no-tags", "--depth=1", "origin", sha ?? "refs/heads/main");
    git("-C", name, "checkout", "-q", "--detach", "FETCH_HEAD");
  }
  commits[name] = git("-C", name, "rev-parse", "HEAD");
  if (sha && commits[name] !== sha) throw new Error("Unexpected commit: " + name);
}
checkout("desktop", "tenon-desktop");
checkout("protocol", "tenon-protocol");
checkout("daemon", "tenon-daemon");
const script = readFileSync("daemon/build-plugins.mjs", "utf8");
const plugins = JSON.parse(script.match(/for\s*\(const id of (\[[^\]]+\])\)/)?.[1] ?? "[]");
if (!plugins.length || !plugins.every(id => /^[a-z0-9-]+$/.test(id))) throw new Error("Invalid plugin list");
for (const id of plugins) checkout("plugins/" + id, "plugin-" + id);
if (requested && Object.keys(requested).length !== Object.keys(commits).length) throw new Error("Unexpected repositories");
writeFileSync("sources.json", JSON.stringify(commits));
appendFileSync(process.env.GITHUB_STEP_SUMMARY, "| Repository | Commit |\n| --- | --- |\n" +
  Object.entries(commits).map(([name, sha]) => "| " + name + " | " + sha + " |\n").join(""));
