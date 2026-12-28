// 命令的显示形式：去掉 `zsh -lc '…'` 外壳，标题跳过准备语句。只认 -l、-i、-c，其他参数会改变执行方式；认不全的写法原样返回，不猜。

const SHELL = /^(?:\S*\/)?(?:zsh|bash|sh)\s+(?:-[li]+\s+)*-[li]*c\s+/;

/** 还原整段只有一个词的 shell 参数。会展开变量，或后面还有别的内容时返回 undefined。 */
function unquote(word: string): string | undefined {
  let out = "";
  for (let at = 0; at < word.length; at++) {
    const char = word[at]!;
    if (char === "'") {
      const end = word.indexOf("'", at + 1);
      if (end < 0) return;
      out += word.slice(at + 1, end);
      at = end;
    } else if (char === '"') {
      for (at++; word[at] !== '"'; at++) {
        if (at >= word.length || word[at] === "$" || word[at] === "`") return;
        const escaped = word[at] === "\\" && /[$`"\\\n]/.test(word[at + 1] ?? "");
        if (escaped) at++;
        // 反斜杠加换行是续行，两个都不留。
        if (!escaped || word[at] !== "\n") out += word[at];
      }
    } else if (char === "\\" && at + 1 < word.length) {
      at++;
      if (word[at] !== "\n") out += word[at];
    } else if (/[\w@%+=:,./-]/.test(char)) out += char;
    else return;
  }
  return out;
}

/** 去掉 shell 外壳后的完整命令。 */
export function unwrapShell(command: string): string {
  const shell = SHELL.exec(command);
  return shell && unquote(command.slice(shell[0].length).trimEnd()) || command;
}

/** 跳过 at 处的一个字符，引号、转义、括号和注释各算一个整体。没有闭合或认不出时返回 Infinity。 */
function skip(text: string, at: number): number {
  const char = text[at];
  const pair = text.slice(at, at + 2);
  if (char === "\\") return at + 2;
  if (char === "`" || pair === "$'" || pair === "<<") return Infinity;
  if (char === "'") return text.indexOf("'", at + 1) + 1 || Infinity;
  if (char === "#" && /\s/.test(text[at - 1] ?? " ")) {
    const end = text.indexOf("\n", at);
    return end < 0 ? text.length : end;
  }
  const close = char === '"' ? '"' : char === "(" || pair === "$(" ? ")" : pair === "${" ? "}" : undefined;
  if (!close) return at + 1;
  for (at += char === "$" ? 2 : 1; at < text.length && text[at] !== close;) {
    // 双引号里只有转义和展开有特殊含义。
    at = close !== '"' || /[\\$`]/.test(text[at]!) ? skip(text, at) : at + 1;
  }
  return at < text.length ? at + 1 : Infinity;
}

const ENDS = /[\n;&|]/;
const ASSIGNMENT = /[A-Za-z_]\w*\+?=/y;

/** 从第一条真正执行的命令开始，跳过开头的 set、export、cd、变量赋值和注释。只有这些时原样返回。 */
export function mainCommand(command: string): string {
  const until = (from: number, stop: RegExp) => {
    while (from < command.length && !stop.test(command[from]!)) from = skip(command, from);
    return from;
  };
  const assigns = (at: number) => {
    ASSIGNMENT.lastIndex = at;
    return ASSIGNMENT.test(command);
  };
  for (let at = 0; ;) {
    while (/[\s;]/.test(command[at] ?? "")) at++;
    if (at >= command.length) return command;
    let end = at;
    if (/^(?:set|export|cd)(?![^\s;&|])/.test(command.slice(at, at + 7))) end = until(at, ENDS);
    else {
      while (assigns(end)) {
        end = until(end, /[\s;&|]/);
        while (/[ \t]/.test(command[end] ?? "")) end++;
      }
      if (command[end] === "#") end = skip(command, end);
    }
    if (end > command.length) return command;
    const next = command.slice(end, end + 2);
    // 后面还有词的赋值是命令的一部分，接管道或放到后台的也不算准备语句。
    if (end === at || (end < command.length && !/^(?:[\n;]|&&)/.test(next))) return command.slice(at);
    at = end + (next === "&&" ? 2 : 1);
  }
}
