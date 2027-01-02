import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import compress from "./compress-dmg.mjs";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "tenon-dmg-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

it("更新包保持原样", () => {
  const file = join(fixture(), "Tenon-arm64.zip");
  writeFileSync(file, "original");
  compress({ file });
  expect(readFileSync(file, "utf8")).toBe("original");
});

it.runIf(process.platform === "darwin")("首装镜像原位转为 ULMO", () => {
  const file = join(fixture(), "Tenon arm64.dmg");
  execFileSync("hdiutil", ["create", "-size", "128k", "-layout", "NONE", file, "-quiet"]);
  compress({ file });
  const info = execFileSync("hdiutil", ["imageinfo", "-plist", file]);
  expect(execFileSync("plutil", ["-extract", "Format", "raw", "-o", "-", "-"], { input: info, encoding: "utf8" }).trim()).toBe("ULMO");
});

it.runIf(process.platform === "darwin")("转换失败时停止打包，保留源文件并清理临时镜像", () => {
  const dir = fixture();
  const file = join(dir, "bad.dmg");
  writeFileSync(file, "");
  expect(() => compress({ file })).toThrow(/hdiutil convert/);
  expect(readdirSync(dir)).toEqual(["bad.dmg"]);
  expect(readFileSync(file)).toHaveLength(0);
});
