import { describe, expect, it } from "vitest";
import { mainCommand, unwrapShell } from "./shell";

describe("去掉 shell 外壳", () => {
  it("单引号、双引号和拼接的引号都还原成原来的命令", () => {
    expect(unwrapShell("/opt/homebrew/bin/zsh -lc 'pnpm test && pnpm build'")).toBe("pnpm test && pnpm build");
    expect(unwrapShell(`/bin/zsh -lc "sed -n '1p;23p' sample.txt"`)).toBe("sed -n '1p;23p' sample.txt");
    expect(unwrapShell(String.raw`bash -lc "echo \"\$HOME\" 'a\\n'"`)).toBe(String.raw`echo "$HOME" 'a\n'`);
    expect(unwrapShell(`bash -c 'echo '"'"'hi'"'"' $HOME'`)).toBe("echo 'hi' $HOME");
    expect(unwrapShell('sh -c "a \\\n b \\\\\nc"')).toBe("a  b \\\nc");
    expect(unwrapShell("sh -l -c ls")).toBe("ls");
    expect(unwrapShell("zsh -lc 'set -e\npnpm test'")).toBe("set -e\npnpm test");
  });

  it("解析不了时原样返回", () => {
    for (const command of [
      "pnpm test", "bash build.sh -c 'x'", "zsh -lc 'pnpm test", "zsh -lc 'echo $0' name", "zsh -lc 'a' && b",
      'bash -c "echo $HOME"', 'bash -c "echo `date`"', "bash -c ''", "bash -c $CMD",
      "bash -n -c 'pnpm test'", "bash -ec 'pnpm test'", "bash -x -c 'pnpm test'",
    ]) expect(unwrapShell(command)).toBe(command);
  });
});

describe("标题跳过准备语句", () => {
  it("跳过 set、export、赋值和注释，显示第一条真正执行的命令", () => {
    expect(mainCommand('set -e -o pipefail\nexport PATH="$HOME/bin:$PATH"\nV=$HOME/skills\n"$V/task.sh" new')).toBe('"$V/task.sh" new');
    expect(mainCommand("set -e; A=1 B='x; y' && pnpm test; pnpm build")).toBe("pnpm test; pnpm build");
    expect(mainCommand(`ROOT=$(cd "$(dirname "$0")"; pwd) # don't move\nLIST=(a b)\nls "$ROOT"`)).toBe('ls "$ROOT"');
    expect(mainCommand("# 先看状态\ngit status")).toBe("git status");
  });

  it("命令前的赋值、名字相近的命令和管道里的语句不跳过", () => {
    for (const command of ["CI=1 pnpm test", "setup.sh && a", "exports", "export -p | grep PATH", "cdk deploy && a"]) {
      expect(mainCommand(command)).toBe(command);
    }
    expect(mainCommand("set -e\nCI=1 pnpm test")).toBe("CI=1 pnpm test");
  });

  it("跳过 cd，整条命令只有 cd 时照常显示", () => {
    expect(mainCommand("cd a && make")).toBe("make");
    expect(mainCommand("cd a; b")).toBe("b");
    expect(mainCommand('set -e\ncd "/Users/me/a b" && cd c\npnpm test && cd ..')).toBe("pnpm test && cd ..");
    for (const command of ["cd a", "cd", "cd a && cd b"]) expect(mainCommand(command)).toBe(command);
  });

  it("只有准备语句或解析不了时原样返回", () => {
    for (const command of ["export A=1", "cd `pwd; x` && ls", "A=`date; pwd`\nls", "A=$(cat <<EOF\nx\nEOF\n)\nls", "A='x\nls", "A=$(date\nls", "A=$'it\\'s; x'\nls"]) {
      expect(mainCommand(command)).toBe(command);
    }
  });
});
