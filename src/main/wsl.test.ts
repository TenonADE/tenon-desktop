import { expect, it } from "vitest";
import { distributions, openWsl, registerWsl, removeWsl, wslAgent, wslHosts } from "./wsl";

it("只列真正的 WSL2 用户发行版，接受本地化输出和带空格的名称", () => {
  const text = "\uFEFF  NAME                   STATE           VERSION\r\n" +
    "* Ubuntu-24.04           Running         2\r\n" +
    "  Debian                 Stopped         1\r\n" +
    "  工作 环境              正在运行        2\r\n" +
    "  docker-desktop         Stopped         2\r\n" +
    "  docker-desktop-data    Stopped         2\r\n" +
    "  --help                 Running         2\r\n" +
    "  Bad\"name               Running         2\r\n";
  for (const encoding of ["utf8", "utf16le"] as const) {
    expect(distributions(Buffer.from(text, encoding))).toEqual(["Ubuntu-24.04", "工作 环境"]);
  }
  expect(distributions(Buffer.from("No installed distributions."))).toEqual([]);
});

it("未由用户选中的发行版不能建立通道、安装或启动 Agent", async () => {
  expect(wslHosts()).toEqual([]);
  await expect(openWsl("wsl:Ubuntu")).rejects.toThrow("WSL2");
  await expect(wslAgent("wsl:Ubuntu", "codex", "install")).rejects.toThrow("WSL2");
  await expect(wslAgent("wsl:Ubuntu", "claude", "login")).rejects.toThrow("WSL2");
});

it("克隆发行版保留了设备和对话 ID 时不能覆盖原连接，断开切换后使用不同的本地缓存", () => {
  const uuid = "3f75f7b4-a605-413a-9da7-e3a3df968563";
  const sha = "a".repeat(64);
  const first = registerWsl("Ubuntu", uuid, sha);
  expect(registerWsl("Ubuntu", uuid, sha)).toEqual(first);
  expect(() => registerWsl("Ubuntu-copy", uuid, sha)).toThrow("断开");
  expect(wslHosts()).toEqual([first]);
  removeWsl(first.id);
  const copy = registerWsl("Ubuntu-copy", uuid, sha);
  expect(copy.id).not.toBe(first.id);
  expect(wslHosts()).toEqual([copy]);
  removeWsl(copy.id);
});
