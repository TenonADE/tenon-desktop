import { expect, it } from "vitest";
import { excerpt, firstEmoji, mentionRanges, sentMentionStarts, splitMentions } from "./text";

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

it("输入框只标记已选名字的完整范围，兼容表情、空格和正则字符", () => {
  const text = "🗂️看 @登录 重构，@登录\n@审查(c++)，@未选";
  const marks = mentionRanges(text, ["登录", "登录 重构", "审查(c++)"]);
  expect(marks.map(({ start, end }) => text.slice(start, end))).toEqual(["@登录 重构", "@登录", "@审查(c++)"]);
  expect(mentionRanges(text, [])).toEqual([]);
});

it("发送后只定位唯一的对话，引用的选择顺序与原文顺序可以不同", () => {
  const text = "看 @发布计划，参考 @Tenon 产品展示 (1) 和 @发布。";
  expect(sentMentionStarts(text, ["发布", "发布计划", "Tenon 产品展示 (1)"], [])).toEqual([
    text.lastIndexOf("@发布"), text.indexOf("@发布计划"), text.indexOf("@Tenon"),
  ]);
  const names = ["新标题", "同名", "同名", "重复", "邮件", "搭档", "工作台", "发布"];
  const other = "看 @旧标题 @同名 @重复 @重复 test@邮件 @搭档 @工作台 @发布计划";
  expect(sentMentionStarts(other, names, ["搭档", "工作台"])).toEqual(names.map(() => undefined));
});
