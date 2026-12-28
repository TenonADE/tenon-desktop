import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentSetup, cancelInstall, failure, installAgent, loginScript, proxyEnv, stopInstalls } from "./agent-setup";

const direct = async () => "DIRECT";
let bin: string;

/** 假程序放在 PATH 最前面，安装命令不会碰到真的 curl、brew 和 npm。 */
function fake(name: string, body: string) {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

/** 假的登录 shell，只给出 PATH 和指定的变量。 */
function shell(setup = "") {
  fake("shell", `echo noise; unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy; PATH='${bin}:/usr/bin:/bin'; ${setup}\nexport PATH; exec /bin/sh -c "$2"`);
  vi.stubEnv("SHELL", join(bin, "shell"));
}

const alive = (pid: number) => {
  try { return process.kill(pid, 0); } catch { return false; }
};

beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), "tenon-setup-"));
  for (const name of ["curl", "brew", "npm"]) fake(name, "echo unexpected; exit 99");
  shell();
});
afterEach(async () => {
  await stopInstalls();
  vi.unstubAllEnvs();
  rmSync(bin, { recursive: true, force: true });
});

describe("命令校验", () => {
  it("只接受列出的 Agent 和它有的安装方式", async () => {
    for (const harness of ["unknown", "constructor", "", undefined]) {
      await expect(agentSetup(harness)).rejects.toThrow("Invalid agent");
      await expect(installAgent(harness, "script", direct)).rejects.toThrow("Invalid agent");
    }
    for (const method of ["brew", "curl evil.sh | sh", "constructor", undefined]) {
      await expect(installAgent("grok", method, direct)).rejects.toThrow("Invalid install method");
    }
  });

  it("按登录 shell 的 PATH 判断 brew 和 npm 能不能用", async () => {
    rmSync(join(bin, "npm"));
    const { options, guide } = await agentSetup("claude");
    expect(options.map(({ method, available }) => [method, available])).toEqual([["script", true], ["brew", true], ["npm", false]]);
    expect(guide).toBe("https://code.claude.com/docs/zh-CN/quickstart");
  });
});

describe("安装", () => {
  it("运行下载到的脚本，带上系统代理", async () => {
    fake("curl", `echo 'printf %s "$HTTPS_PROXY" > ${bin}/result'`);
    await expect(installAgent("codex", "script", async () => "PROXY 127.0.0.1:7890; DIRECT")).resolves.toEqual({ ok: true });
    expect(readFileSync(join(bin, "result"), "utf8")).toBe("http://127.0.0.1:7890");
  });

  it("curl 失败时不当成装好了", async () => {
    fake("curl", "echo 'curl: (6) Could not resolve host: chatgpt.com' >&2; exit 6");
    await expect(installAgent("codex", "script", direct)).resolves.toEqual({
      ok: false, reason: "network", detail: "curl: (6) Could not resolve host: chatgpt.com",
    });
  });

  it("没有终端，要输入密码的命令直接失败", async () => {
    fake("brew", "read -r password </dev/tty || exit 1");
    await expect(installAgent("codex", "brew", direct)).resolves.toMatchObject({ ok: false, reason: "failed" });
  });

  it("同一个 Agent 共用一次安装，取消时结束它启动的所有进程，之后可以重装", async () => {
    fake("brew", `echo run >> ${bin}/runs; sleep 60 & echo $! > ${bin}/pid; wait`);
    const first = installAgent("codex", "brew", direct);
    const second = installAgent("codex", "npm", direct);
    await vi.waitFor(() => expect(readFileSync(join(bin, "pid"), "utf8")).toMatch(/\d\n/), { timeout: 5000 });
    await cancelInstall("codex");
    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: false, reason: "cancelled" }, { ok: false, reason: "cancelled" }]);
    expect(readFileSync(join(bin, "runs"), "utf8")).toBe("run\n");
    await vi.waitFor(() => expect(alive(Number(readFileSync(join(bin, "pid"), "utf8")))).toBe(false));
    fake("brew", "exit 0");
    await expect(installAgent("codex", "brew", direct)).resolves.toEqual({ ok: true });
  });

  it("不理会 SIGTERM 的进程也会结束", async () => {
    fake("brew", `trap '' TERM; echo $$ > ${bin}/pid; while :; do sleep 1; done`);
    const result = installAgent("codex", "brew", direct);
    await vi.waitFor(() => expect(readFileSync(join(bin, "pid"), "utf8")).toMatch(/\d\n/), { timeout: 5000 });
    await stopInstalls();
    await expect(result).resolves.toEqual({ ok: false, reason: "cancelled" });
    await vi.waitFor(() => expect(alive(Number(readFileSync(join(bin, "pid"), "utf8")))).toBe(false));
  });

  it("还没开始运行就取消时不再运行", async () => {
    shell("sleep 0.3");
    fake("brew", `touch ${bin}/ran`);
    const result = installAgent("codex", "brew", direct);
    await delay(50);
    await cancelInstall("codex");
    await expect(result).resolves.toEqual({ ok: false, reason: "cancelled" });
    expect(existsSync(join(bin, "ran"))).toBe(false);
  });
});

it("按末尾输出区分网络问题和其他失败", () => {
  const reason = (output: string) => (failure(output) as { reason: string }).reason;
  for (const output of [
    "curl: (7) Failed to connect", "curl: (28) Connection timed out", "curl: (35) TLS connect error", "curl: (60) SSL certificate problem",
    "npm error code ENOTFOUND\nnpm error network request failed", "npm error code SELF_SIGNED_CERT_IN_CHAIN",
    // Cursor 的脚本下载时有进度条，Grok 的脚本查询版本时不显示 curl 的报错。
    `${"\r####  10.0%".repeat(30)}\ncurl: (56) Recv failure: Connection reset by peer\nError: Download failed. Please check your internet connection and try again.`,
    "Error: failed to fetch latest version from https://x.ai/cli/stable and https://storage.googleapis.com/grok-build-public-artifacts/cli/stable",
  ]) expect(reason(output)).toBe("network");
  for (const output of ["", "curl: (22) The requested URL returned error: 403", "npm error code EACCES", "Checksum verification failed"]) {
    expect(reason(output)).toBe("failed");
  }
  // 前面重试过、最后因为别的原因失败的不算。
  expect(reason(`curl: (28) timed out\n${"step\n".repeat(20)}npm error code EACCES`)).toBe("failed");
  expect(failure("\r# 1.0%\r## 2.0%\ncurl: (22) 404\r\n")).toMatchObject({ detail: "## 2.0%\ncurl: (22) 404" });
  expect(failure("\u001b[31mbad\u001b[0m proxy http://user:secret@host:1\r\n\n")).toMatchObject({ detail: "bad proxy http://host:1" });
});

describe("代理", () => {
  const proxy = (pac: string, env = {}) => proxyEnv(env, "https://example.com", async () => pac);

  it("把系统代理换成环境变量", async () => {
    const http = "http://127.0.0.1:7890";
    expect(await proxy("PROXY 127.0.0.1:7890; DIRECT")).toEqual({ HTTP_PROXY: http, http_proxy: http, HTTPS_PROXY: http, https_proxy: http });
    expect(await proxy("HTTPS proxy.test:443")).toMatchObject({ HTTPS_PROXY: "https://proxy.test:443" });
    const socks = "socks5h://127.0.0.1:1080";
    expect(await proxy("SOCKS5 127.0.0.1:1080")).toEqual({ ALL_PROXY: socks, all_proxy: socks });
    expect(await proxy("DIRECT")).toEqual({});
  });

  it("登录 shell 里已有代理变量时用它的", async () => {
    expect(await proxy("PROXY 127.0.0.1:7890", { https_proxy: "http://mine:1" })).toEqual({});
    expect(await proxy("PROXY 127.0.0.1:7890", { ALL_PROXY: "" })).toHaveProperty("HTTPS_PROXY");
  });
});

it("登录脚本带上代理，值按原文引用", () => {
  const script = loginScript("codex login", { HTTPS_PROXY: "http://a'$(id)" });
  expect(script).toContain(`export HTTPS_PROXY='http://a'\\''$(id)'\n`);
  expect(script.trimEnd().split("\n").at(-1)).toBe("codex login");
});
