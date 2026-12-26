// 设计版带上的内置插件网页：用各插件自己的构建脚本生成，只取网页和许可证，不带插件进程的代码。
import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/** 构建并放到一起，返回目录，作为渲染层的静态文件。地址是 plugins/<插件>/ui/…。electron-vite 会把本文件并进配置里，位置由调用处传入。 */
export function stagePluginPages(desktop) {
  const stage = join(desktop, "node_modules/.cache/design-plugins");
  rmSync(stage, { recursive: true, force: true });
  for (const id of ["files", "git", "terminal", "requests", "usage"]) {
    const root = join(desktop, "../plugins", id);
    execFileSync(process.execPath, ["build.mjs"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    const from = join(root, "package");
    const to = join(stage, "plugins", id);
    cpSync(join(from, "ui"), join(to, "ui"), { recursive: true });
    for (const name of readdirSync(from)) if (/^(LICENSE|NOTICE|THIRD)/.test(name)) cpSync(join(from, name), join(to, name));
  }
  return stage;
}
