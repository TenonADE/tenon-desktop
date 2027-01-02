// reply-cases.json 和手机的 test/reply_cases.json 是同一份，改一边要同步另一边。
import type { SessionItem } from "@tenonade/protocol";
import type { Element, Root } from "hast";
import { expect, it } from "vitest";
import { markdownTree } from "./markdown-blocks";
import { askMessage, askState, canSendAsk, findAsks, initialValues, readAnswer } from "./reply-ask";
import { parseReplyCard } from "./reply-card";
import cases from "./reply-cases.json";

it.each(cases.cards)("$name", ({ text, writing, expect: { show, ...fields } }) => {
  const [pre] = (markdownTree(text) as Root).children as Element[];
  const code = pre!.children[0] as Element;
  const body = code.children.map(node => node.type === "text" ? node.value : "").join("").replace(/\n$/, "");
  const data = parseReplyCard(text, body, writing ? { partial: !text.endsWith("\n") } : undefined);
  const shown = data === null ? "none" : !data ? "code" : data.kind === "table" ? "table" : data.writing ? "blank" : "card";
  expect(shown).toBe(show);
  expect(data ?? {}).toMatchObject(fields);
});

it.each(cases.messages)("消息只有看得到的问题和回答：$message", ({ text, card, values, message, read }) => {
  const ask = findAsks(text)[card]!;
  expect(askMessage(ask, values)).toBe(message);
  expect(readAnswer(ask, message)).toEqual(read ?? values);
});

it.each(cases.states)("$name", ({ items, expect: states }) => {
  const list = items.map(({ agent, user, incoming }: { agent?: string; user?: string; incoming?: string }, at): SessionItem => agent !== undefined
    ? { type: "agentMessage", id: String(at), turnId: "t", status: "completed", text: agent }
    : { type: "userMessage", id: String(at), turnId: "t", status: "completed", text: (user ?? incoming)!, ...(incoming && { replyFrom: "other" }) });
  expect(states.map((_, index) => askState(list, 0, index, ({ replyFrom }) => !replyFrom).type)).toEqual(states);
});

it("必填项没填、什么都没选时不能发送", () => {
  const [choice, form] = [cases.cards[0]!, cases.cards[1]!].map(({ text }) => findAsks(text)[0]!);
  expect(canSendAsk(choice!, initialValues(choice!.data))).toBe(false);
  expect(canSendAsk(choice!, ["先改手机产物页"])).toBe(true);
  expect(canSendAsk(form!, initialValues(form!.data))).toBe(true);
  expect(canSendAsk(form!, [" ", "测试版", "改了产物页"])).toBe(false);
  const optional = findAsks(cases.messages.at(-1)!.text)[0]!;
  expect(canSendAsk(optional, ["", ""])).toBe(false);
});
