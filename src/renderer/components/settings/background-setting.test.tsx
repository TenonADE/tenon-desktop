// 本机后台设置：从源码运行时不显示，开机自启关着时才提示。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import { useBackground } from "@/state/background";
import type { BackgroundState } from "../../../shared/bridge";
import { AutostartHint, BackgroundSetting } from "./background-setting";

const seed = (state: BackgroundState | null) => { useBackground.getInitialState().state = state; };
const state: BackgroundState = { keepRunning: true, autostart: false, tool: { installed: false, path: "/me/.local/bin/tenon" } };
afterEach(() => seed(null));

it("从源码运行时不显示", () => {
  expect(renderToStaticMarkup(<><BackgroundSetting /><AutostartHint /></>)).toBe("");
});

it("显示两个开关，工具要用户点按钮安装", () => {
  seed(state);
  const html = renderToStaticMarkup(<BackgroundSetting />);
  expect(html).toMatch(/<input[^>]*aria-label="退出后保持运行"[^>]*checked/);
  expect(html).not.toMatch(/<input[^>]*aria-label="开机自启"[^>]*checked/);
  expect(html).toContain("安装命令行工具");
  expect(html).not.toContain("export PATH");
});

it("工具装好后显示位置和要加的一行", () => {
  seed({ ...state, tool: { ...state.tool, installed: true } });
  const html = renderToStaticMarkup(<BackgroundSetting />);
  expect(html).toContain("/me/.local/bin/tenon");
  expect(html).toContain("export PATH");
});

it("内网访问的提示只在没有开机自启时出现", () => {
  seed(state);
  expect(renderToStaticMarkup(<AutostartHint />)).toContain("打开开机自启");
  seed({ ...state, autostart: true });
  expect(renderToStaticMarkup(<AutostartHint />)).toBe("");
});
