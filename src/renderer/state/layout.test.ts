// 左侧栏和右侧边栏放不下时谁让位。
import { expect, it } from "vitest";
import { arrange } from "./layout";

const base = { window: 1440, sidebar: true, side: 388, panel: true, panelWidth: 360, panelFirst: false, maximized: false };
const show = (wanted: Partial<typeof base>) => {
  const { sidebar, panel, width } = arrange({ ...base, ...wanted });
  return `${sidebar ? "侧栏 " : ""}${panel}${panel === "docked" ? ` ${width}` : ""}`;
};

it("够宽时三栏并排，右侧边栏先缩到最窄", () => {
  expect(show({})).toBe("侧栏 docked 360");
  expect(show({ window: 1144 })).toBe("侧栏 docked 320");
  expect(show({ maximized: true })).toBe("侧栏 full");
});

it("三栏放不下时留后打开的，收起侧栏后还放不下就占满", () => {
  expect(show({ window: 1143 })).toBe("侧栏 hidden");
  expect(show({ window: 1143, panelFirst: true })).toBe("docked 360");
  expect(show({ window: 816, panelFirst: true })).toBe("docked 320");
  expect(show({ window: 815, panelFirst: true })).toBe("full");
  expect(show({ window: 815 })).toBe("侧栏 hidden");
});

it("侧栏本来就收起时，放得下就并排，放不下也要用户打开才占满", () => {
  expect(show({ window: 900, sidebar: false })).toBe("docked 360");
  expect(show({ window: 760, sidebar: false })).toBe("hidden");
  expect(show({ window: 760, sidebar: false, panelFirst: true })).toBe("full");
});

it("关着的面板不影响侧栏", () => {
  expect(show({ window: 760, panel: false, panelFirst: true })).toBe("侧栏 hidden");
});
