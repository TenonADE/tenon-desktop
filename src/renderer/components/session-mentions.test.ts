import type { Session } from "@tenonade/protocol";
import { expect, it } from "vitest";
import { editMentions, inputMarks, mentionAt, mentionable } from "./session-mentions";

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

it("按选中的位置保留同名对话，包括后选的引用插在前面的情况", () => {
  const first = { id: "a", title: "同名", start: 0 };
  const second = { id: "b", title: "同名", peerId: "other", start: 3 };
  const refs = [second, first];
  expect(editMentions("@同名@同名", refs, "@同名", 0)).toEqual([{ ...second, start: 0 }]);
  expect(editMentions("@同名@同名", refs, "@同名", 3)).toEqual([first]);
  expect(editMentions("@同名@同名", refs, "都取消", 3)).toEqual([]);
});

it("只标选中的位置，删除后不把引用转给手打的同名前缀", () => {
  const login = { id: "one", title: "登录", start: 0 };
  const text = "@登录 @登录重构";
  expect(inputMarks(text, [login])).toEqual([{ title: "登录", start: 0, end: 3 }]);
  expect(editMentions(text, [login], "@登录重构", 0)).toEqual([]);
  expect(editMentions(text, [login], "看 " + text, 2)).toEqual([{ ...login, start: 2 }]);
  expect(editMentions(text, [login], "@登 @登录重构", 2)).toEqual([]);
});

it("旧草稿保留唯一的引用，同名引用删一处时不猜剩余的 ID", () => {
  const old = [{ id: "local", title: "同名" }, { id: "remote", title: "同名", peerId: "p" }];
  expect(editMentions("@同名 @同名", old, "@同名", 0)).toEqual([]);
  expect(editMentions("@同名 @同名", old, "看@同名 @同名", 1)).toEqual(old);
  expect(editMentions("@同名", [old[0]!], "看@同名", 1)).toEqual([{ ...old[0], start: 1 }]);
});

it("工作台卡片不在正文里，改正文不影响它，也不标出手打的同名文字", () => {
  const card = { id: "t", title: "登录", resource: "todo" as const, card: true as const };
  const note = { id: "n", title: "登录", resource: "artifact" as const, start: 3 };
  expect(inputMarks("@登录", [card])).toEqual([]);
  expect(editMentions("看看 @登录", [card, note], "@登录", 0)).toEqual([card, { ...note, start: 0 }]);
  expect(editMentions("看看 @登录", [card, note], "", 0)).toEqual([card]);
});
