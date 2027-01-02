import { expect, it } from "vitest";
import { PreviewPool } from "./preview-pool";

it("预览离开视口仍保活，重新可见更新顺序，第四张只淘汰最久未见的一张", () => {
  const pool = new PreviewPool();
  const active = new Set<string>();
  const preview = (name: string) => (on: boolean) => { if (on) active.add(name); else active.delete(name); };
  const a = preview("a"), b = preview("b"), c = preview("c"), d = preview("d");
  for (const view of [a, b, c]) {
    pool.visible(view, true);
    pool.visible(view, false);
  }
  expect([...active]).toEqual(["a", "b", "c"]);
  pool.visible(a, true);
  pool.visible(d, true);
  expect([...active]).toEqual(["a", "c", "d"]);
  pool.release(a);
  active.delete("a");
  pool.visible(b, true);
  expect([...active]).toEqual(["c", "d", "b"]);
});

it("弹窗和关窗重叠时，最后一层解除才恢复仍在视口内的缩略图", () => {
  const pool = new PreviewPool();
  const active = new Set<string>();
  const view = (name: string) => (on: boolean) => { if (on) active.add(name); else active.delete(name); };
  const first = view("a"), second = view("b"), third = view("c");
  pool.visible(first, true);
  pool.visible(second, true);
  pool.visible(second, false);
  const dismiss = pool.pause();
  expect([...active]).toEqual([]);
  const show = pool.pause();
  pool.visible(third, true);
  pool.release(first);
  show();
  expect([...active]).toEqual([]);
  dismiss();
  expect([...active]).toEqual(["c"]);
  pool.visible(second, true);
  expect([...active]).toEqual(["c", "b"]);
});
