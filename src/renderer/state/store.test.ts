import type { Session } from "@tenonade/protocol";
import { expect, it } from "vitest";
import { titleOf } from "./store";

it("旧标题里 Tenon 附加的内容不显示，截断的也去掉", () => {
  const show = (title: string) => titleOf({ title } as Session);
  expect(show("工具调用有问题 [Attached: image.png, saved a")).toBe("工具调用有问题");
  expect(show('看结果 <tenon-event kind="task">\n内容')).toBe("看结果");
  expect(show("[1] 普通标题")).toBe("[1] 普通标题");
  expect(show("[Attached: a.png]")).toBe(titleOf(undefined));
});
