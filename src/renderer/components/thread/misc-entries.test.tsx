import type { CompactionItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CompactionRow } from "./misc-entries";
import { TurnEnd } from "./turn-end";

it("压缩按状态说明，没成功的不说已压缩", () => {
  const show = (status: CompactionItem["status"]) =>
    renderToStaticMarkup(<CompactionRow item={{ type: "compaction", id: "c", turnId: "t", status }} />).replace(/<[^>]*>/g, "");
  expect(show("running")).toBe("正在压缩较早的内容");
  expect(show("completed")).toBe("较早的内容已压缩");
  expect(show("failed")).toBe("较早的内容没有压缩成功");
  expect(show("cancelled")).toBe("已取消压缩较早的内容");
});

it("插件出错红卡先展示人话说明，内部报错原文默认折叠在详情里", () => {
  const html = renderToStaticMarkup(
    <TurnEnd sessionId="s" item={{ type: "turnEnd", id: "e", turnId: "t", end: { status: "failed", error: { kind: "plugin" }, reason: "remote-hand · turn.ending: boom" } }} />,
  );
  expect(html).toContain("插件出错");
  expect(html).toContain("这一轮因插件出错中止了");
  expect(html).toContain("详情");
  expect(html).not.toContain("remote-hand · turn.ending: boom");
});
