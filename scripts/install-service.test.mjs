import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { cliUsage } from "./install-service.mjs";

function fixture(shell = "zsh", folder = ".tenon") {
  const home = mkdtempSync(join(tmpdir(), "tenon-path-"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });
  vi.stubEnv("HOME", home);
  vi.stubEnv("SHELL", "/bin/" + shell);
  vi.stubEnv("PATH", "/usr/bin:/bin");
  vi.stubEnv("ZDOTDIR", undefined);
  const cli = join(home, folder, "bin/tenon");
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(cli, "#!/bin/sh\necho installed\n", { mode: 0o755 });
  return { cli, home, shortcut: join(home, ".local/bin/tenon") };
}

it.each([["zsh", ".zshrc", ".tenon"], ["bash", ".bashrc", "user's data"]])(
  "%s 找不到 tenon 时只提示，执行后当前及新终端都能用，重复执行不重复写入",
  (shell, profile, folder) => {
    const { cli, home } = fixture(shell, folder);
    const rc = join(home, profile);
    writeFileSync(rc, "# existing");
    const { command, hint } = cliUsage(cli);
    expect(command).toBe('"' + cli + '"');
    expect(readFileSync(rc, "utf8")).toBe("# existing");
    const setup = hint.split("\n").at(-1);
    const run = script => execFileSync(shell === "zsh" && process.platform !== "darwin" ? "/bin/sh" : "/bin/" + shell,
      ["-c", script], { encoding: "utf8" }).trim();
    expect(run(setup + "\ntenon")).toBe("installed");
    expect(run(setup + "\ntenon")).toBe("installed");
    expect(readFileSync(rc, "utf8").split("\n")).toEqual(["# existing", expect.stringContaining("export PATH="), ""]);
    expect(run('. "$HOME/' + profile + '" && tenon')).toBe("installed");
    expect(existsSync(join(home, ".profile"))).toBe(false);
  },
);

it("Bash 登录终端沿用原有的登录配置，不创建优先级更高的文件", () => {
  const { cli, home } = fixture("bash");
  const profile = join(home, ".profile");
  writeFileSync(profile, "export TENON_PREVIOUS=ok\n");
  const setup = cliUsage(cli).hint.split("\n").at(-1);
  const login = script => execFileSync("/bin/bash", ["-ilc", script], {
    env: { HOME: home, PATH: "/usr/bin:/bin", TEST_HOME: home }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  expect(login('test "$HOME" = "$TEST_HOME" || exit 1\n' + setup + "\ntenon")).toBe("installed");
  expect(login('test "$TENON_PREVIOUS" = ok && tenon')).toBe("installed");
  expect(existsSync(join(home, ".bash_profile"))).toBe(false);
  expect(existsSync(join(home, ".bash_login"))).toBe(false);
});

it("直达安装目录或通过快捷方式找到本次安装时只提示短命令", () => {
  const { cli, shortcut } = fixture();
  for (const file of [shortcut, cli]) {
    vi.stubEnv("PATH", dirname(file) + ":/usr/bin:/bin");
    expect(cliUsage(cli)).toEqual({ command: "tenon" });
    expect(readlinkSync(shortcut)).toBe(cli);
  }
});

it.each([".local/bin", "other"])("保留 %s 中的同名程序，不执行它，也不抢占命令优先级", folder => {
  const { cli, home, shortcut } = fixture();
  const program = join(home, folder, "tenon");
  mkdirSync(dirname(program), { recursive: true });
  const other = '#!/bin/sh\ntouch "$HOME/called"\n';
  writeFileSync(program, other, { mode: 0o755 });
  vi.stubEnv("PATH", [dirname(shortcut), dirname(program), dirname(cli), "/usr/bin", "/bin"].join(":"));
  const { command, hint } = cliUsage(cli);
  expect(command).toBe('"' + cli + '"');
  expect(hint).not.toContain("export PATH=");
  expect(readFileSync(program, "utf8")).toBe(other);
  expect(existsSync(shortcut)).toBe(program === shortcut);
  expect(existsSync(join(home, "called"))).toBe(false);
});
