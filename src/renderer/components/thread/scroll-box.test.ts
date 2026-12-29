import { expect, it } from "vitest";
import { syncScrollFade } from "./scroll-box";

/** 构造用于校验溢出与上下渐隐标记的最小元素桩。 */
function fakeBox(scrollHeight: number, clientHeight: number, scrollTop: number) {
  const attrs = new Set<string>();
  const node = {
    scrollHeight,
    clientHeight,
    scrollTop,
    hasAttribute: (name: string) => attrs.has(name),
    toggleAttribute: (name: string, force?: boolean) => {
      const on = force ?? !attrs.has(name);
      if (on) attrs.add(name);
      else attrs.delete(name);
      return on;
    },
  };
  return { node: node as unknown as HTMLElement, attrs };
}

it("按内容是否溢出与滚动位置切换上下渐隐属性", () => {
  const { node, attrs } = fakeBox(180, 240, 0);
  syncScrollFade(node);
  expect([...attrs]).toEqual([]);

  Object.assign(node, { scrollHeight: 500, clientHeight: 240, scrollTop: 0 });
  syncScrollFade(node);
  expect([...attrs].sort()).toEqual(["data-fade-bottom", "data-overflow"]);

  Object.assign(node, { scrollTop: 100 });
  syncScrollFade(node);
  expect([...attrs].sort()).toEqual(["data-fade-bottom", "data-fade-top", "data-overflow"]);

  Object.assign(node, { scrollTop: 260 });
  syncScrollFade(node);
  expect([...attrs].sort()).toEqual(["data-fade-top", "data-overflow"]);

  Object.assign(node, { scrollHeight: 200, scrollTop: 0 });
  syncScrollFade(node);
  expect([...attrs]).toEqual([]);
});
