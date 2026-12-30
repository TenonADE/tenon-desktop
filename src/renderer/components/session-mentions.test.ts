import type { Session } from "@tenonade/protocol";
import { expect, it } from "vitest";
import { editMentions, mentionAt, mentionable } from "./session-mentions";

const query = (text: string) => mentionAt(text, text.length)?.query;

it("@ 后可以带词间空格，紧跟空格或写完一句就不再查找", () => {
  expect(query("看看 @登录 重构")).toBe("登录 重构");
  expect(query("看看 @src/app.ts")).toBe("src/app.ts");
  expect(query("@")).toBe("");
  for (const text of ["看看 @ 登录", "@登录。", "@登录！然后", "@login? yes", "@login. Then", "@README.", "@登录\n", "me@example"]) expect(query(text)).toBeUndefined();
});

it("候选去掉子代理和没说过话的，当前项目在前，再按最近活动排", () => {
  const session = (id: string, projectId: string, updatedAt: number, extra: Partial<Session> = {}) =>
    ({ type: "Session", id, projectId, title: id, createdAt: 1, updatedAt, ...extra }) as Session;
  const list = [
    session("other-new", "b", 9), session("here-old", "a", 2), session("sub", "a", 8, { kind: "subagent" }),
    session("empty", "a", 7, { title: undefined }), session("here-new", "a", 5), session("topic", "b", 3, { topicOf: "domo" }),
  ];
  expect(mentionable(list, "a").map(({ id }) => id)).toEqual(["here-new", "here-old", "other-new", "topic"]);
  expect(mentionable(list).map(({ id }) => id)).toEqual(["other-new", "here-new", "topic", "here-old"]);
});

it("删掉同名对话中的一个，只保留光标另一侧的引用", () => {
  const local = { id: "a", title: "同名" };
  const remote = { id: "b", title: "同名", peerId: "other" };
  expect(editMentions("@同名", [local, remote], 0)).toEqual([remote]);
  expect(editMentions("@同名", [local, remote], 3)).toEqual([local]);
  expect(editMentions("@同名 和 @同名 ", [remote], 0, local)).toEqual([local, remote]);
  expect(editMentions("@同名 和 @同名 ", [local], 6, remote)).toEqual([local, remote]);
  expect(editMentions("都取消", [local, remote], 3)).toEqual([]);
});
