import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initLanguage, setLanguage } from "./language";
import { DEFAULT_THEME } from "../shared/theme";
import { ThemeStore } from "./themes";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "tenon-theme-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function themeFile(name: string, accent: string) {
  const path = join(dir, "source.json");
  writeFileSync(path, JSON.stringify({ tenonTheme: 1, name, dark: { "accent.default": accent } }));
  return path;
}

describe("主题存储", () => {
  it("导入后启用并在重启后保留，同名替换，移除后回到默认", () => {
    const store = new ThemeStore(dir);
    store.import(themeFile("森林", "#74c7a4"));
    store.import(themeFile("森林", "#66bb99"));
    expect(readdirSync(join(dir, "themes"))).toHaveLength(1);
    const reopened = new ThemeStore(dir);
    const { themeId, theme } = reopened.state();
    expect(theme).toEqual({ name: "森林", dark: { "accent.default": "#66bb99" } });
    expect(reopened.remove(themeId)).toEqual(DEFAULT_THEME);
    expect(readdirSync(join(dir, "themes"))).toEqual([]);
  });

  it("外观和语言存在同一个文件，互不覆盖", () => {
    const file = join(dir, "settings.json");
    initLanguage(file, []);
    setLanguage("en");
    new ThemeStore(dir).set({ appearance: "dark", accent: "#7c66d9" });
    setLanguage("zh");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      language: "zh", theme: { appearance: "dark", tone: "soft", size: "standard", toolIcons: "color", accent: "#7c66d9", themeId: "sky", background: "theme", relief: true, veil: 25 },
    });
  });

  it.each([["graphite", "soft"], ["navy", "strong"], ["strong", "strong"], [undefined, "soft"]])("旧版存的深色底调 %s 读成 %s，其余设置不变", (tone, expected) => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ language: "zh", theme: { appearance: "light", tone, themeId: "rose" } }));
    const store = new ThemeStore(dir);
    expect(store.state()).toEqual({ ...DEFAULT_THEME, appearance: "light", tone: expected, themeId: "rose" });
    expect(store.state().relief).toBe(true);
    store.set({ size: "large", relief: false });
    expect(new ThemeStore(dir).state()).toMatchObject({ tone: expected, size: "large", relief: false });
  });

  it("背景图片只收 WebP，换成别的背景时留着，切回来还是那张", () => {
    const store = new ThemeStore(dir);
    const image = Buffer.from("RIFF\0\0\0\0WEBPVP8 ");
    expect(() => store.setImage(Buffer.from("<svg/>"))).toThrow("Invalid background image");
    expect(store.set({ background: "image" }).background).toBe("theme");
    expect(store.setImage(image).background).toBe("image");
    expect(new ThemeStore(dir).image()).toEqual(image);
    expect(store.set({ background: "plain", veil: 90 })).toMatchObject({ background: "plain", veil: 25 });
    expect(new ThemeStore(dir).state().hasImage).toBe(true);
    expect(store.set({ background: "image" }).background).toBe("image");
    expect(store.image()).toEqual(image);
  });

  it("无效的取值不生效，也不能用 id 指向目录外的文件", () => {
    const store = new ThemeStore(dir);
    expect(store.set({ appearance: "neon", tone: "pink", size: "huge", toolIcons: "pink", accent: "red", themeId: "../settings" })).toEqual(DEFAULT_THEME);
    // 旧版存的 null 是默认主题。
    expect(store.set({ themeId: null }).themeId).toBe("sky");
    expect(store.remove("../settings").themes).toEqual([]);
  });
});
