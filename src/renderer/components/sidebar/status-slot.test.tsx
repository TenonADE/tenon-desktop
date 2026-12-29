import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { StatusSlot } from "./status-slot";

vi.mock("@/theme", () => ({}));

it("后台运行沿用三个点和提示，只有正在回复的点跳动", () => {
  const background = renderToStaticMarkup(<StatusSlot status="background" />);
  const running = renderToStaticMarkup(<StatusSlot status="running" />);
  for (const html of [background, running]) {
    expect(html).toContain("activity-dots");
    expect(html).toContain("<i></i><i></i><i></i>");
  }
  expect(background).toContain('aria-label="后台运行中"');
  expect(background).toContain('title="后台运行中"');
  expect(background).toContain("text-fg-muted");
  expect(background).not.toContain("hop");
  expect(running).toContain("hop");
});
