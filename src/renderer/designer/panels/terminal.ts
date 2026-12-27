// 终端面板的假 shell。只认识几个命令，够看清输出、忙碌和退出的样子。
import type { FromPage, State } from "../../../../../plugins/terminal/src/messages";
import { relativeTo, type Folder } from "./folder";
import type { OpenProcess, Push } from "./host";
import type { Repo } from "./repo";

/** 断开后留多少输出，接回时补发。 */
const KEEP = 200_000;
const CHUNK = 32 * 1024;
const ESC = "\x1b";
const paint = (code: string, text: string) => `${ESC}[${code}m${text}${ESC}[0m`;
const green = (text: string) => paint("32", text);
const red = (text: string) => paint("31", text);
const dim = (text: string) => paint("2", text);
const bold = (text: string) => paint("1", text);

const COLOR = new RegExp(`${ESC}\\[[\\d;]*m`, "g");
/** 一次按键：控制序列或一个字符。 */
const KEY = new RegExp(`${ESC}(?:\\[[\\d;]*|O)[A-Za-z~]|[\\s\\S]`, "gu");
/** 中文等宽字符占两格。 */
const widthOf = (text: string) => [...text.replaceAll(COLOR, "")].reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e7f ? 2 : 1), 0);
const pad = (text: string, width: number) => text + " ".repeat(Math.max(0, width - widthOf(text)));

/** 过一会儿输出一段。forever 的一直运行，直到按 Ctrl-C。 */
interface Program { name: string; steps: [ms: number, text: string][]; forever?: boolean; code?: number }

const HELP: [string, string][] = [
  ["ls、cd、pwd、cat", "浏览项目里的文件"], ["echo", "输出一行文字"], ["git status、git log、git branch", "查看仓库"], ["pnpm test", "跑一遍测试，要几秒"],
  ["pnpm dev", "一直运行，按 Ctrl-C 停止"], ["clear、exit", "清屏、退出"],
];

class Shell {
  readonly id = crypto.randomUUID();
  push?: Push;
  private buffer = "";
  private cwd = "";
  private line = "";
  private readonly history = ["git status", "pnpm test"];
  /** 正在看第几条历史，等于长度时是新的一行。 */
  private at = 2;
  private running?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private exit: State["exit"];

  constructor(readonly folder: Folder, private cols: number, notice?: string) {
    if (notice) this.write(dim(notice) + "\r\n");
    this.prompt();
  }

  // —— 输出 ——

  private write(text: string): void {
    const data = text.replaceAll(/\r?\n/g, "\r\n");
    this.buffer = (this.buffer + data).slice(-KEEP);
    this.send(data);
  }

  private send(data: string): void {
    for (let at = 0; at < data.length; at += CHUNK) void this.push?.({ type: "data", data: data.slice(at, at + CHUNK) });
  }

  private state(): void {
    void this.push?.({ type: "state", terminalId: this.id, title: this.running ?? "", busy: !!this.running, exit: this.exit } satisfies State);
  }

  private get repo(): Repo | undefined {
    return this.folder.repos.filter(({ prefix }) => `${this.cwd}/`.startsWith(prefix)).toSorted((a, b) => b.prefix.length - a.prefix.length)[0];
  }

  private get promptText(): string {
    const { repo } = this;
    const name = this.cwd.slice(this.cwd.lastIndexOf("/") + 1) || this.folder.name;
    const branch = repo && (repo.branch ?? repo.commits[0]!.hash.slice(0, 7));
    return `${paint("1;32", "➜")}  ${paint("1;36", name)} ${branch ? `${ESC}[1;34mgit:(${ESC}[31m${branch}${ESC}[34m)${ESC}[0m ${repo!.count() ? paint("33", "✗") + " " : ""}` : ""}`;
  }

  private prompt(): void {
    this.line = "";
    this.at = this.history.length;
    this.write(this.promptText);
  }

  /** 换掉正在输入的这一行，太长时会占几行。 */
  private replace(line: string): void {
    const up = Math.floor((widthOf(this.promptText + this.line) - 1) / this.cols);
    this.line = line;
    this.write(`${up ? `${ESC}[${up}A` : ""}\r${ESC}[J${this.promptText}${line}`);
  }

  // —— 面板 ——

  attach(push: Push, cols: number): void {
    this.push = push;
    this.cols = cols;
    this.send(this.buffer);
    this.state();
  }

  resize(cols: number): void { this.cols = cols; }

  clear(): void {
    this.buffer = this.running ? "" : this.promptText + this.line;
  }

  restart(): void {
    if (!this.exit) return;
    this.exit = undefined;
    this.buffer = this.cwd = "";
    this.write(`${ESC}c`);
    this.prompt();
    this.state();
  }

  close(): void {
    clearTimeout(this.timer);
    this.push = undefined;
  }

  input(data: string): void {
    for (const key of data.match(KEY) ?? []) {
      if (this.exit) return;
      if (key === "\x03") this.interrupt();
      else if (this.running) {
        if (key === "\r") this.write("\n");
      } else if (key === "\r") this.enter();
      else if (key === "\x7f") this.replace([...this.line].slice(0, -1).join(""));
      else if (key === "\x0c") this.write(`${ESC}[H${ESC}[2J${this.promptText}${this.line}`);
      else if (key === "\x15") this.replace("");
      else if (key === "\x04") { if (!this.line) this.leave(0); }
      else if (key.startsWith(ESC)) { if (/^.[[O][AB]$/.test(key)) this.recall(key.endsWith("A") ? -1 : 1); }
      else if (key >= " ") {
        this.line += key;
        this.write(key);
      }
    }
  }

  private recall(step: number): void {
    const at = this.at + step;
    if (at < 0 || at > this.history.length) return;
    this.at = at;
    this.replace(this.history[at] ?? "");
  }

  private interrupt(): void {
    clearTimeout(this.timer);
    this.write("^C\n");
    this.finish();
  }

  private finish(): void {
    const { running } = this;
    this.running = undefined;
    this.prompt();
    if (running) this.state();
  }

  private leave(code: number): void {
    this.write("\n");
    this.exit = { code };
    this.state();
  }

  // —— 命令 ——

  private enter(): void {
    const line = this.line.trim();
    this.write("\n");
    if (line && line !== this.history.at(-1)) this.history.push(line);
    const [name = "", ...args] = line.split(/\s+/);
    if (name === "exit") {
      this.exit = { code: Number(args[0] ?? 0) };
      return this.state();
    }
    // 演示“被信号结束”。
    if (name === "kill") {
      this.exit = { code: 137, signal: 9 };
      return this.state();
    }
    const result = this.run(name, args);
    if (typeof result === "object") return this.start(result);
    if (result) this.write(result.endsWith("\n") || result.endsWith("J") ? result : result + "\n");
    this.prompt();
  }

  private start({ name, steps, forever }: Program): void {
    this.running = name;
    this.state();
    const next = (at: number) => {
      const step = steps[at];
      if (!step) return forever ? undefined : this.finish();
      this.timer = setTimeout(() => {
        this.write(step[1]);
        next(at + 1);
      }, step[0]);
    };
    next(0);
  }

  private run(name: string, args: string[]): string | Program {
    switch (name) {
      case "": return "";
      case "help": return `演示终端，认识这些命令：\n${HELP.map(([command, text]) => `  ${pad(green(command), 34)}${text}\n`).join("")}`;
      case "clear": return `${ESC}[H${ESC}[3J${ESC}[2J`;
      case "pwd": return this.folder.path + (this.cwd && "/" + this.cwd);
      case "echo": return args.join(" ").replaceAll(/["']/g, "") + "\n";
      case "whoami": return "demo";
      case "ls": return this.ls(args);
      case "cd": return this.cd(args[0]);
      case "cat": return args.map((path) => this.cat(path)).join("");
      case "git": return this.git(args);
      case "pnpm": case "npm": return this.script(args[0] === "run" ? args[1] : args[0]);
      default: return `zsh: command not found: ${name}`;
    }
  }

  /** 相对项目文件夹的位置，在外面时是 undefined。 */
  private resolve(path: string): string | undefined {
    return relativeTo(this.folder.path, /^[~/]/.test(path) ? path : `${this.cwd && this.cwd + "/"}${path}`);
  }

  private ls(args: string[]): string {
    const all = args.some((arg) => /^-.*a/.test(arg));
    const target = args.find((arg) => !arg.startsWith("-"));
    const path = target ? this.resolve(target) : this.cwd;
    if (path !== undefined && this.folder.denied.includes(path)) return `ls: ${target}: Permission denied`;
    const entries = path === undefined ? undefined : this.folder.list(path);
    if (!entries) return path !== undefined && this.folder.work.has(path) ? target! : `ls: ${target}: No such file or directory`;
    const names = entries.filter(({ name }) => all || !name.startsWith(".")).map(({ name, kind }) => kind === "dir" ? paint("1;34", name) : kind === "outside" ? paint("35", name) : name);
    if (!names.length) return "";
    if (args.some((arg) => /^-.*l/.test(arg))) return names.join("\n");
    const width = Math.max(...names.map(widthOf)) + 2;
    const rows = Math.ceil(names.length / Math.max(1, Math.floor(this.cols / width)));
    return Array.from({ length: rows }, (_, row) => names.filter((_name, at) => at % rows === row).map((text) => pad(text, width)).join("")).join("\n");
  }

  private cd(target = "~"): string {
    const path = target === "~" ? "" : this.resolve(target);
    if (path === undefined) return "cd: 演示终端只能在项目文件夹里切换";
    if (this.folder.work.has(path)) return `cd: not a directory: ${target}`;
    if (this.folder.denied.includes(path)) return `cd: permission denied: ${target}`;
    if (!this.folder.list(path)) return `cd: no such file or directory: ${target}`;
    this.cwd = path;
    return "";
  }

  private cat(target: string): string {
    const path = this.resolve(target);
    const content = path === undefined ? undefined : this.folder.work.get(path);
    if (typeof content === "string") return content;
    if (content) return content.kind === "denied" ? `cat: ${target}: Permission denied\n` : `cat: ${target}: 不是文本文件\n`;
    return `cat: ${target}: ${path !== undefined && this.folder.list(path) ? "Is a directory" : "No such file or directory"}\n`;
  }

  private git([command]: string[]): string {
    const { repo } = this;
    if (!repo) return "fatal: not a git repository (or any of the parent directories): .git";
    if (repo.error) return repo.error;
    switch (command) {
      case "status": return this.status(repo);
      case "log": return repo.log(0).commits.slice(0, 15).map(({ short, subject, refs }) => `${paint("33", short)} ${refs.length ? paint("33", `(${refs.join(", ")})`) + " " : ""}${subject}`).join("\n");
      case "branch": return repo.branchList().local.map(({ name, current }) => current ? `* ${green(name)}` : `  ${name}`).join("\n");
      default: return "演示终端只支持 git status、git log 和 git branch";
    }
  }

  private status(repo: Repo): string {
    const { conflicts, staged, unstaged, untracked } = repo.groups();
    const { ahead, behind } = repo.distance;
    const names: Record<string, string> = { added: "new file:   ", modified: "modified:   ", deleted: "deleted:    ", renamed: "renamed:    ", conflict: "both modified:   " };
    const list = (title: string, hint: string, files: typeof staged, color: typeof green) => files.length
      ? `${title}\n  (use "git ${hint})\n${files.map(({ path, from, status }) => `\t${color(`${names[status] ?? ""}${from ? `${from} -> ` : ""}${path}`)}\n`).join("")}\n` : "";
    return [
      repo.branch ? `On branch ${repo.branch}\n` : `${red("HEAD detached at ")}${repo.commits[0]!.hash.slice(0, 7)}\n`,
      ahead ? `Your branch is ahead of '${repo.upstream}' by ${ahead} commit${ahead > 1 ? "s" : ""}.\n` : "",
      behind ? `Your branch is behind '${repo.upstream}' by ${behind} commit${behind > 1 ? "s" : ""}.\n` : "", "\n",
      list("Changes to be committed:", `restore --staged <file>..." to unstage`, staged, green),
      list("Unmerged paths:", `add <file>..." to mark resolution`, conflicts, red),
      list("Changes not staged for commit:", `add <file>..." to update what will be committed`, unstaged, red),
      list("Untracked files:", `add <file>..." to include in what will be committed`, untracked, red),
      conflicts.length + staged.length + unstaged.length + untracked.length ? "" : "nothing to commit, working tree clean\n",
    ].join("");
  }

  private script(script = ""): string | Program {
    const { folder } = this;
    const source = folder.work.get("package.json");
    if (typeof source !== "string") return red(" ERR_PNPM_NO_PKG_MANIFEST ") + ` No package.json found in ${folder.path}`;
    const { name, version = "0.0.0", scripts = {} } = JSON.parse(source) as { name: string; version?: string; scripts?: Record<string, string> };
    if (!scripts[script]) return red(" ERR_PNPM_NO_SCRIPT ") + ` Missing script: ${script}`;
    const head = `\n> ${name}@${version} ${script} ${folder.path}\n> ${scripts[script]}\n\n`;
    if (script === "dev") {
      return { name: "node", forever: true, steps: [
        [500, head], [900, `  ${bold(green("VITE v8.4.4"))}  ${dim("ready in")} ${bold("412")} ms\n\n  ${green("➜")}  ${bold("Local")}:   ${paint("36", "http://localhost:5173/")}\n  ${green("➜")}  ${dim("Network: use")} ${bold("--host")} ${dim("to expose")}\n`],
      ] };
    }
    if (script !== "test") return { name: "node", steps: [[400, head], [1200, `${green("✓")} 完成\n`]] };
    const files = [...folder.work.keys()].filter((path) => /\.test\.tsx?$/.test(path) && !folder.isIgnored(path));
    if (!files.length) return { name: "node", steps: [[600, head + red("No test files found, exiting with code 1") + "\n"]] };
    const counts = files.map((_, at) => at < 22 ? 7 : 6);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const wait = Math.min(180, 4000 / files.length);
    return { name: "node", steps: [
      [500, head], [500, `${paint("1;36;7", " RUN ")} ${paint("36", "v5.1.2")} ${dim(folder.path)}\n\n`],
      ...files.map((path, at): [number, string] => [wait, ` ${green("✓")} ${path} ${dim(`(${counts[at]} tests)`)} ${green(`${3 + (at * 7) % 40}`)}${dim("ms")}\n`]),
      [400, `\n${dim(" Test Files ")} ${bold(green(`${files.length} passed`))} ${dim(`(${files.length})`)}\n${dim("      Tests ")} ${bold(green(`${total} passed`))} ${dim(`(${total})`)}\n${dim("   Start at ")} ${new Date().toTimeString().slice(0, 8)}\n${dim("   Duration ")} ${((wait * files.length + 900) / 1000).toFixed(2)}s\n\n`],
    ] };
  }
}

const shells = new Map<string, Shell>();

export const openTerminal: OpenProcess = ({ folder, state }, push) => {
  const id = (state as { terminalId?: string } | undefined)?.terminalId;
  let shell = id ? shells.get(id) : undefined;
  if (shell?.folder !== folder) shell = undefined;
  return {
    receive(payload) {
      const message = payload as unknown as FromPage;
      switch (message.type) {
        case "start":
          shell ??= new Shell(folder!, message.cols, id && "之前的终端已经结束，这是新开的。");
          shells.set(shell.id, shell);
          return shell.attach(push, message.cols);
        case "resize": return shell?.resize(message.cols);
        case "restart": return shell?.restart();
        case "input": return shell?.input(message.data);
        case "clear": return shell?.clear();
      }
    },
    close(reason) {
      if (!shell) return;
      // 断开时程序照常运行，之后可以接回。
      if (reason === "detached") { if (shell.push === push) shell.push = undefined; }
      else {
        shell.close();
        shells.delete(shell.id);
      }
    },
  };
};
