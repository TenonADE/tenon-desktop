// 安装版的后台运行环境：按版本复制的运行时。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: true }, dialog: {} }));
const { installRuntime } = await import("./local-daemon");

const roots: string[] = [];
const temporary = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tenon-local-")));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("按版本复制运行时，App 移走后仍完整，current 指向最近的版本", async () => {
  const app = join(temporary(), "Contents");
  for (const directory of ["MacOS", "Frameworks", "Resources/daemon"]) mkdirSync(join(app, directory), { recursive: true });
  writeFileSync(join(app, "Info.plist"), "");
  writeFileSync(join(app, "MacOS/Tenon"), "one", { mode: 0o755 });
  writeFileSync(join(app, "Resources/daemon/package.json"), "{}");
  writeFileSync(join(app, "Resources/app.asar"), "");
  const root = join(temporary(), "runtime");
  const first = await installRuntime(app, root, "1.0.0+a");
  expect(first).toBe(join(root, "1.0.0+a/Contents"));
  expect(existsSync(join(first, "Resources/daemon/package.json"))).toBe(true);
  expect(existsSync(join(first, "Resources/app.asar"))).toBe(false);
  writeFileSync(join(app, "MacOS/Tenon"), "two");
  await installRuntime(app, root, "1.0.0+a");
  expect(readFileSync(join(first, "MacOS/Tenon"), "utf8")).toBe("one");
  await installRuntime(app, root, "1.0.0+b");
  expect(readlinkSync(join(root, "current"))).toBe("1.0.0+b");
  rmSync(app, { recursive: true });
  expect(readFileSync(join(root, "current/Contents/MacOS/Tenon"), "utf8")).toBe("two");
  await expect(installRuntime(app, root, "1.0.0+c")).rejects.toThrow("No such file");
  expect(existsSync(join(root, "1.0.0+c"))).toBe(false);
});
