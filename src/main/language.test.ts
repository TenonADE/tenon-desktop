import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initLanguage, languageState, setLanguage, t } from "./language";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tenon-lang-"));
  file = join(dir, "settings.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("主进程语言", () => {
  it("没有保存过时跟随系统", () => {
    initLanguage(file, ["zh-CN"]);
    expect(languageState()).toEqual({ preference: "system", locale: "zh" });
    initLanguage(file, ["en-US"]);
    expect(languageState()).toEqual({ preference: "system", locale: "en" });
  });

  it("手动选择保存到文件，重启后沿用，菜单和错误提示随之变化", () => {
    initLanguage(file, ["zh-CN"]);
    expect(setLanguage("en")).toEqual({ preference: "en", locale: "en" });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ language: "en" });
    expect(t("menu.edit")).toBe("Edit");
    initLanguage(file, ["zh-CN"]);
    expect(languageState()).toEqual({ preference: "en", locale: "en" });
    setLanguage("system");
    expect(t("menu.edit")).toBe("编辑");
  });

  it("文件损坏或内容无效时按跟随系统处理", () => {
    writeFileSync(file, "{oops");
    initLanguage(file, ["en-US"]);
    expect(languageState().preference).toBe("system");
    writeFileSync(file, JSON.stringify({ language: "fr" }));
    initLanguage(file, ["en-US"]);
    expect(languageState().preference).toBe("system");
  });
});
