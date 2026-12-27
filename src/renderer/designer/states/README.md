# 状态

设置里的“状态”页列出 App 的特殊画面，点一个就重新载入并走到那里。这里每个区域一个文件，`index.ts` 决定页面里的顺序，`kit/` 是公用的手段。

## 加一个状态

在对应区域的文件里加一项，`id` 用盘点清单里的，定了就不改。

```ts
{
  id: "input-toast-send", title: "发送失败", look: "右上提示发送失败，写的内容还在输入框里",
  setup: ({ on }) => on("SendTurn", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
  async open({ chat, fill, click, see, t }) {
    await chat("核对开发流程");
    await fill(t("composer.messageLabel"), "再跑一遍测试");
    await click("button", t("composer.send"));
    await see(t("error.send"));
  },
},
```

- `look`：画面上看到什么，一句话。
- `mode`：数据档位，默认 `daily`，另有 `fresh`、`started`、`many`。`switches` 是“设计版”页里的叠加情况。
- `size`：窗口内容的宽高，离开后恢复。
- `main`：替主进程回应 `window.tenon` 的调用。
- `setup`：连接之前改数据、拦命令、设连接状态。这时还没有界面。
- `open`：界面就绪后走过去。最后用 `see` 或 `find` 确认画面到了，等 8 秒还没有就算没打开。

## 手段

完整的参数看 `kit/stage.ts` 和 `kit/talk.ts` 的注释。

| 要做的事 | 写法 | 例子 |
| --- | --- | --- |
| 造对话 | `talk("标题", (it) => { it.say("…"); it.end(); })`，不 `end` 就停在进行中 | `thread-fail-classified` |
| 停在等批准、等回答 | `it.approve({ tool: { command } })`、`it.question("…", 选项)` | `thread-request-paging` |
| 附件 | `it.file("首页.png")` | `thread-attach-tiles` |
| 少见的条目 | `it.add({ type: … })`，或者直接用 `local`、`host()` 这两个 `MockDaemon` | |
| Agent 状态、额度 | `runtime("rt-claude", { … })` | `settings-runtime-quota-tones` |
| 命令不返回 | `on("Subscribe", { hang: true })` | `thread-blank-loading` |
| 命令变慢、失败、换结果 | `on(命令, { delay, fail: "错误码", message, result }, { 要对上的字段 })` | `thread-blank-failed` |
| 主进程不返回、失败、停在下载进度 | `main: [{ call: "updates", when: { action: "app" }, progress: 45, hang: true }]` | `settings-update-downloading` |
| 连接状态 | `link(host(), "connecting")`，其余取值见 `LinkState` | `input-conn-connecting` |
| 连上以后再断线 | 在 `open` 里 `link(host(), "unreachable")` | `thread-offline-dim` |
| 导航 | `chat("标题")`、`settings("updates")`、`page("plugins")`、`panel("git")` | |
| 操作 | `click("button", 名称)`、`rightClick`、`fill(名称, 文字)`、`press("Mod+k")` | `side-update-failed` |
| 悬停 | `hover("button", 名称)` | `side-task-menu` |
| 拖文件 | `drag(await find("textbox", 名称), [new File(…)])` | `input-attach-drop` |
| 面板里面 | `inPanel.click`、`inPanel.fill`、`inPanel.see` | `panel-git-discard` |

## 容易踩的坑

- 界面文案写 `t("键")`，只在 `setup` 和 `open` 里调用。面板的文案不在 `t` 里，直接写中文。
- 名称是字符串时要完全相等，只对得上一部分时用正则，例如 `/^Domo：官网改版/`。有几个同名的会报错，用 `{ in, nth }` 指明。
- 开关的角色是 `checkbox`。各种输入框都用 `fill`，要找时角色写 `textbox`。
- 弹窗打开后，后面的元素找不到。
- 悬停才出现的按钮，先 `hover` 再 `click`。真的鼠标一动，悬停就没了。
- 不要在状态里真的换主题和语言，它们存在主进程，退出后不会恢复。要看换失败，用 `main` 回应 `themeSet`。
- `localStorage` 在状态里是临时的，可以随便写。toast 不会自己消失。
- 等很久才出现的画面，在 `setup` 里改计时，不要让 `open` 干等。
- 数据里不写真实姓名、邮箱、密钥、内网地址和用户目录，只用 `/Users/demo`、`~` 和 `example.com`。
- 只能靠改正式组件才到得了的画面不做，记下原因。

## 检查

```sh
T=$(mktemp -d)
pnpm exec electron-vite build -c electron.vite.design.config.ts --outDir $T
node scripts/design-states.mjs $T /tmp/design-states/shots/light --only thread-,side-
node scripts/design-states.mjs $T /tmp/design-states/shots/dark --only thread-,side- --appearance dark
```

它逐个打开并截图，最后列出打不开和报错的。“好”只说明走到了，画面对不对要自己看图。
