# desktop

Tenon 的桌面客户端（`tenon-desktop`）：Electron + React。连接本机 daemon，显示会话、消息流、工具调用和审批。体验对标 Kettu，见根仓库 tenon 的 `docs/references.md`；决策见根仓库的 `docs/decisions.md`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/main/` | 主进程：窗口、单实例、开发菜单；`daemon-link.ts` 连接 daemon 并透传给渲染层 |
| `src/preload/` | 只暴露 `openTransport()` 和 `platform` |
| `src/shared/bridge.ts` | 主进程、preload、渲染层共用的通道常量和桥接类型 |
| `src/renderer/lib/` | `Transport` 接口、MessagePort 版和模拟版连接、协议客户端 `client.ts`、`smoothStream`、行状态、工具分组等纯函数 |
| `src/renderer/lib/mock/` | 渲染层内的模拟 daemon 和演示数据 |
| `src/renderer/state/` | Zustand store（按会话分片）、会话事件 reducer、界面动作 |
| `src/renderer/components/` | AppShell、会话列表、消息流、条目注册表、各类卡片、Composer；`ui/` 是原子组件 |
| `tokens/` | 设计 token（DTCG JSON）：`primitive.json` 和明暗两套 `semantic.*.json` |
| `src/renderer/styles/` | `tokens.gen.css`（生成物，提交进仓库）和接入 Tailwind 的 `index.css` |

## 进程结构

- 渲染层开启 sandbox 和 contextIsolation，关闭 nodeIntegration。
- 主进程连接 `$TENON_HOME/run/daemon.sock`，按行切分后经 `MessageChannelMain` 透传给渲染层，本身不解析业务消息。页面刷新、崩溃或关闭时断开对应连接。
- 协议客户端跑在渲染层：握手、按 `requestId` 关联请求、带 cursor 订阅、用 `Credit` 控制背压、断线后按 cursor 重连补推、收到 `SnapshotRequired` 时拉快照。消息类型和解码全部来自 `@tenonade/protocol`。
- 系统能力走 `desktop:<域>:<动作>` 通道，常量在 `src/shared/bridge.ts`。

## 和 daemon 的约定

- 数据目录 `TENON_HOME`，默认 `~/.tenon`；socket 在 `$TENON_HOME/run/daemon.sock`。
- 帧格式：UTF-8 NDJSON，每行一条 protocol `Message`，单行上限 1 MiB（超出时断开连接）。连接后先握手（Hello / Welcome / Reject）。
- 连不上 socket（`ENOENT` 或 `ECONNREFUSED`）时运行 `node <entry> daemon start --detach`，等它退出（daemon 就绪后父进程才退出），再重试连接。daemon 入口依次取：
  1. 环境变量 `TENON_DAEMON_ENTRY`；
  2. desktop 仓库旁边的 `../daemon/dist/cli.js`（开发期）。
- daemon 用 PATH 里的 `node` 运行，不借 Electron 自带的 Node。关闭窗口或退出应用都不会停止 daemon。
- 渲染层断线后会按 250ms、500ms、1s、2s、5s 的间隔重连，每次重连都会走一遍上面的连接和拉起流程。daemon 返回 `Reject` 或版本不一致时停止重连。

## 模拟模式

不连真实 daemon，在渲染层内模拟一个 daemon，按协议推送会话、流式文本、工具调用和审批请求。演示数据包含等待审批、运行中、出错、中断、后台委派、未读几种状态。

- 启动时打开：`pnpm dev:mock`（即 `TENON_MOCK=1 pnpm dev`），或 `TENON_MOCK=1 pnpm start`。
- 运行中切换：菜单 Developer → Mock daemon。
- 侧栏底部的断线按钮让模拟 daemon 断开，用来检查横幅、重连和补推。
- 在普通浏览器里打开渲染层（没有 preload）时也自动使用模拟模式。

## 开发

需要 Node 24 和 pnpm。`@tenonade/protocol` 通过 `link:../protocol/ts` 引用，所以要把 protocol 仓库检出在本仓库旁边，并先构建：

```sh
# 目录布局：<dir>/protocol 与 <dir>/desktop 并排
cd ../protocol && pnpm install && pnpm build
cd ../desktop && pnpm install    # postinstall 会下载 Electron 二进制
```

`link:` 是符号链接，protocol 重新构建后无需重装。已在 pnpm 12 上实测可用。

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` / `pnpm dev:mock` | 开发模式（带热更新），后者使用模拟 daemon |
| `pnpm build` | electron-vite 构建到 `out/` |
| `pnpm start` | 运行 `out/` 中的构建结果 |
| `pnpm typecheck` | 分别检查主进程、preload、渲染层 |
| `pnpm lint` | Oxlint |
| `pnpm test` | Vitest：行状态、平滑输出、工具分组、Markdown 分块、协议客户端（cursor 补推、去重、背压、快照、版本拒绝） |
| `pnpm gen` / `pnpm gen:check` | 由 `tokens/` 生成 / 检查 `tokens.gen.css` |
| `pnpm dist` | 构建并用 electron-builder 打包（`electron-builder.yml`） |

改 token 后运行 `pnpm gen`，把生成的 `tokens.gen.css` 一起提交。

## 已知限制

- 协议解码用 Ajv，会在运行时编译校验函数，所以渲染层 CSP 放开了 `unsafe-eval`。protocol 提供预编译校验器后可以收紧。
- 打包后的应用从 Finder 启动时 PATH 可能不含 `node`，拉起 daemon 会失败；目前只覆盖从终端启动的开发场景。
