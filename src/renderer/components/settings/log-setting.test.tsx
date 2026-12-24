// 测试日志开关按电脑安装的版本显示，内测版开着超过两小时仍继续发送协议记录。
import type { LogStatus } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { desktopLogs, logProtocol } from "@/lib/logging";
import { TestLogging } from "./log-setting";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const status = (testEnabled: boolean): LogStatus => ({ type: "LogStatus", testEnabled, sizeBytes: 0, writeStopped: false });
const render = (version: string | undefined, ...enabled: boolean[]) => renderToStaticMarkup(
  <TestLogging version={version} statuses={enabled.map(status)} remaining={enabled.includes(true) ? 7_200_000 : 0} busy={false} onChange={() => {}} />);

it("内测版有开关，不显示剩余时间", () => {
  const html = render("0.2.0-alpha.4+f635b8ccfa03", true);
  expect(html).toMatch(/<input[^>]*checked/);
  expect(html).not.toContain("剩余");
  expect(render("0.2.0-alpha.4+f635b8ccfa03", false)).not.toMatch(/<input[^>]*checked/);
  expect(render("0.2.0-alpha.4+f635b8ccfa03", true, false)).toContain("仅部分开启");
});

it.each(["0.2.0-beta.1+f635b8ccfa03", "0.1.0", undefined])("测试版、开发版和未知版本（%s）打开后显示剩余时间", version => {
  expect(render(version, true)).toContain("剩余 120 分钟");
  const off = render(version, false);
  expect(off).toContain("测试日志");
  expect(off).not.toContain("剩余");
});

it("正式版不显示开关和提示", () => {
  expect(render("0.2.0+f635b8ccfa03", true, false)).toBe("");
});

it("到期后重新询问主进程，内测版继续发送增量记录", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const log = vi.fn<() => void>();
  const logStatus = vi.fn<() => Promise<LogStatus>>(async () => ({ ...status(true), testExpiresAt: Date.now() + 7_200_000 }));
  vi.stubGlobal("window", { tenon: { log, logStatus } });
  await desktopLogs();
  vi.setSystemTime(Date.now() + 7_200_000);
  const send = () => logProtocol("local", "send", { type: "Ping" } as never, 1);
  send();
  await vi.waitFor(() => expect(logStatus).toHaveBeenCalledTimes(2));
  await Promise.resolve();
  send();
  expect(log).toHaveBeenCalled();
});
