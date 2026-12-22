import { describe, expect, it } from "vitest";
import { dictionaries, isLanguagePreference, resolveLocale, translate, type MessageKey } from "./index";

const keys = Object.keys(dictionaries.zh) as MessageKey[];
const text = (message: (typeof dictionaries)["zh"][MessageKey]) => (typeof message === "string" ? [message] : Object.values(message));
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(",");

describe("字典", () => {
  it("中英文的键一一对应", () => {
    expect(Object.keys(dictionaries.en).sort()).toEqual([...keys].sort());
  });

  it("每条文案非空，两种语言用同样的占位符", () => {
    for (const key of keys) {
      const zh = text(dictionaries.zh[key]);
      const en = text(dictionaries.en[key]);
      expect([key, zh.every(Boolean), en.every(Boolean)]).toEqual([key, true, true]);
      expect([key, placeholders(zh.join())]).toEqual([key, placeholders(en[0]!)]);
    }
  });

  it("单复数的两种写法用同样的占位符", () => {
    const plurals = keys.flatMap((key) => {
      const message = dictionaries.en[key];
      return typeof message === "string" ? [] : [[key, placeholders(message.one), placeholders(message.other)]];
    });
    expect(plurals.length).toBeGreaterThan(0);
    expect(plurals.filter(([, one, other]) => one !== other)).toEqual([]);
  });
});

describe("取文案", () => {
  it("替换占位符，缺少参数时原样保留", () => {
    expect(translate("en", "connection.connecting", { name: "Lab" })).toBe("Connecting to Lab…");
    expect(translate("zh", "connection.connecting", { name: "Lab" })).toBe("正在连接 Lab…");
    expect(translate("en", "connection.connecting")).toBe("Connecting to {name}…");
  });

  it("英文按数量选单复数，中文不分", () => {
    expect(translate("en", "steps.commands", { count: 1 })).toBe("Ran 1 command");
    expect(translate("en", "steps.commands", { count: 3 })).toBe("Ran 3 commands");
    expect(translate("zh", "steps.commands", { count: 1 })).toBe("运行了 1 条命令");
  });
});

describe("语言选择", () => {
  it("跟随系统时，首选语言是中文就用中文，其余用英文", () => {
    expect(resolveLocale("system", ["zh-CN", "en-US"])).toBe("zh");
    expect(resolveLocale("system", ["zh-Hans-CN"])).toBe("zh");
    expect(resolveLocale("system", ["zh-TW"])).toBe("zh");
    expect(resolveLocale("system", ["en-US", "zh-CN"])).toBe("en");
    expect(resolveLocale("system", ["ja-JP"])).toBe("en");
    expect(resolveLocale("system", [])).toBe("en");
  });

  it("手动选择优先于系统语言", () => {
    expect(resolveLocale("en", ["zh-CN"])).toBe("en");
    expect(resolveLocale("zh", ["en-US"])).toBe("zh");
  });

  it("只接受三种偏好", () => {
    expect(["system", "zh", "en"].every(isLanguagePreference)).toBe(true);
    expect(["fr", "", undefined, 1].some(isLanguagePreference)).toBe(false);
  });
});
