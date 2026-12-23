// 提问卡在交出去之后、对方不支持时能不能操作。
import type { QuestionBatchItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { Outbox } from "@/state/outbox";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { QuestionBatchCard } from "./question-batch";

const initial = { ...useApp.getInitialState() };
afterEach(() => { Object.assign(useApp.getInitialState(), initial); });

const item: QuestionBatchItem = {
  type: "questionBatch", id: "q", turnId: "t", status: "pending",
  questions: [{ question: "哪种格式？", title: "格式", options: [{ label: "CSV", description: "能直接打开" }, { label: "JSON", description: "方便程序读" }] }],
};
function render(questionBatches: boolean, outbox: Record<string, Outbox> = {}) {
  const state = useApp.getInitialState();
  const { local } = state.hosts;
  state.sessions = { s: { ...emptySlice("s"), openBatch: "q" } };
  state.hosts = { local: { ...local, connection: { status: "open" }, features: { ...local.features, questionBatches }, outbox } };
  return renderToStaticMarkup(<QuestionBatchCard item={item} sessionId="s" />);
}
const queued = { id: "1", text: "", mentions: [], answers: { itemId: "q", picks: [{ choice: 1 }] } };

describe("提问卡", () => {
  it("回答在排队时仍显示所选，不能再改，也没有发送按钮", () => {
    const html = render(true, { s: { items: [queued] } });
    expect(html).toContain("已排队，这一轮结束后发出");
    expect(html).toContain("<fieldset disabled");
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).not.toContain("<button");
  });

  it("对方不支持时不能作答", () => {
    expect(render(true)).not.toContain("<fieldset disabled");
    const html = render(false);
    expect(html).toContain("<fieldset disabled");
    expect(html.match(/<button[^>]* disabled=""/g)).toHaveLength(2);
  });
});
