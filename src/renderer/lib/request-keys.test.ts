import { beforeEach, expect, test } from "vitest";
import { KEY_DELAY_MS, markSent, takesKey } from "./request-keys";

const key = (name: string, more = {}) =>
  ({ key: name, keyCode: 0, isComposing: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });

beforeEach(() => markSent(-Infinity));

test("从卡片发送后，连按的回车不会批准正在等的命令", () => {
  markSent(1000);
  for (const place of ["idle", "request"] as const) {
    expect(takesKey(key("Enter"), place, 1000 + KEY_DELAY_MS - 1)).toBe(false);
    expect(takesKey(key("Escape"), place, 1000 + KEY_DELAY_MS - 1)).toBe(false);
  }
  expect(takesKey(key("Enter", { repeat: true }), "idle", 1000 + KEY_DELAY_MS)).toBe(false);
  expect(takesKey(key("Enter"), "idle", 1000 + KEY_DELAY_MS)).toBe(true);
});

test("在有字的输入框里按回车发送后，连按同样不算", () => {
  expect(takesKey(key("Enter"), "draft", 1000)).toBe(false);
  expect(takesKey(key("Enter"), "idle", 1100)).toBe(false);
  expect(takesKey(key("Enter"), "idle", 1000 + KEY_DELAY_MS)).toBe(true);
});

test("焦点在按钮上时回车交给按钮，在别的控件上不接按键", () => {
  expect(takesKey(key("Enter"), "button", 1000)).toBe(false);
  expect(takesKey(key("Escape"), "button", 1000)).toBe(true);
  expect(takesKey(key("Enter"), "other", 1000)).toBe(false);
});
