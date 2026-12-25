// 消息流里的计划卡，和标题栏、概览用同一套步骤状态。
import type { EndStatus, PlanItem, PlanStep } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { PlanBlock } from "./misc-entries";
import { PlanSteps } from "./plan-steps";

const steps: PlanStep[] = [{ text: "核对用例", status: "completed" }, { text: "跑测试", status: "running" }, { text: "更新文档", status: "pending" }];
const plan: PlanItem = { type: "plan", id: "p", turnId: "t", status: "running", steps };

// 服务端渲染读取 store 的初始状态。
const initial = { ...useApp.getInitialState() };
afterEach(() => void Object.assign(useApp.getInitialState(), initial));

function statuses(end?: EndStatus, online = true) {
  const state = useApp.getInitialState();
  state.hosts = { ...state.hosts, local: { ...state.hosts.local, connection: { status: online ? "open" : "closed" } } };
  state.sessions = { s: { ...emptySlice("s"), stream: "live", turnEnds: end ? { t: { status: end } } : {} } };
  const read = (html: string) => [...html.matchAll(/class="sr-only">([^<]+)/g)].map(([, text]) => text);
  const block = read(renderToStaticMarkup(<PlanBlock item={plan} sessionId="s" />));
  expect(block).toEqual(read(renderToStaticMarkup(<PlanSteps plan={plan} sessionId="s" />)));
  return block;
}

it("这一轮进行中时显示进行中，出错、中断后改成这一轮的结果", () => {
  expect(statuses()).toEqual(["已完成", "进行中", "等待中"]);
  expect(statuses("failed")).toEqual(["已完成", "失败", "等待中"]);
  expect(statuses("cancelled")).toEqual(["已完成", "已取消", "等待中"]);
});

it("断线时标明只知道上次同步的状态，已经结束的一轮不受影响", () => {
  expect(statuses(undefined, false)[1]).toBe("上次同步时仍在进行，当前状态未知");
  expect(statuses("failed", false)[1]).toBe("失败");
});
