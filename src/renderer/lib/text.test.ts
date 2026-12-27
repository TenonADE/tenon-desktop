import { expect, it } from "vitest";
import { excerpt, firstEmoji, splitMentions } from "./text";

it("excerpt 去掉标记和代码块", () => {
  expect(excerpt("## 结论\n\n- 用 `pnpm build`，见 [说明](https://x.y)\n\n```ts\nlet a = 1\n```\n**完成**")).toBe("结论 用 pnpm build，见 说明 完成");
  expect(excerpt("改了 src/a_b.ts\n```\n还没写完")).toBe("改了 src/a_b.ts");
});

it("firstEmoji 只认表情，组合表情不拆开", () => {
  expect(firstEmoji("项目 👩‍💻🚀")).toBe("👩‍💻");
  expect(firstEmoji("🇨🇳")).toBe("🇨🇳");
  // 半面旗帜和拼不成一个的组合，daemon 不收。
  expect(firstEmoji("🇨 🚀\u200d🚀 ❤")).toBe("❤");
  expect(firstEmoji("abc 12")).toBeUndefined();
});

it("splitMentions 拆出 @ 的名字，名字有相同开头时按长的算", () => {
  expect(splitMentions("让 @审查 和 @审查员(c++) 看，@别人不算", ["审查", "审查员(c++)"])).toEqual(["让 ", "审查", " 和 ", "审查员(c++)", " 看，@别人不算"]);
  expect(splitMentions("@审查员", ["审查", "审查员"])).toEqual(["", "审查员", ""]);
  expect(splitMentions("没有 @", [])).toEqual(["没有 @"]);
});
