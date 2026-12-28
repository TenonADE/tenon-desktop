# Tenon 桌面端

本仓库是 Tenon 的 Electron 桌面端，连接本机或已配对的远端 daemon，展示会话、消息流和工具调用，并处理审批。

## 目录与入口

- `src/main/index.ts`：主进程入口，创建窗口并管理 daemon 连接。
- `src/preload/index.ts`：通过 `contextBridge` 暴露 `window.tenon`，接口定义见 `src/shared/bridge.ts`。
- `src/renderer/index.html`：加载 `main.tsx` 挂载 React 应用；CSP 在该 HTML 的 `<meta>` 中设置。
- `e2e/`：Playwright 端到端测试，包含模拟和真实 daemon 场景。
- `src/shared/i18n/`：界面文案（中文、英文）。每个区域的两种语言写在 `messages/<区域>.ts` 同一处，键必须一一对应，缺键 typecheck 报错。

## 依赖与约定

- 将 `tenon-protocol` 仓库放在与本仓库同级的 `protocol/`，先构建协议包；`@tenonade/protocol` 通过 `link:../protocol/ts` 引用。
- 设计 token、图标和 Domo 的内置头像来自同级 `design/`（`tenon-design` 仓库），只有 `pnpm gen` 和 `pnpm gen:check` 用到它，要先在那里运行 `pnpm install`。构建只用本仓库里的生成物。
- 跨端类型只从 `protocol` 生成，不在本仓库手写重复定义。
- 窗口启用了沙箱，`electron.vite.config.ts` 将 preload 构建为单个 CommonJS 文件，主进程加载 `index.cjs`。
- 界面里显示电脑名的地方，名字旁放 `ui/place-icons.tsx` 的 `LocalMark`，标出这个 App 所在的电脑，不另写“本机”之类的文字。
- 按钮和导航的图标从 `@/components/ui/icons.gen` 引入，选中时传 `weight="fill"`。电脑和项目的彩色图标用 `ui/place-icons.tsx`，它渲染成 `<img>`，父级的 `[&_svg]:size-*` 管不到，要直接给尺寸类名。两套图标都不要另外引入或手画，缺了先补到 `../design/icons/`。

## 多语言

- 面向用户的文案一律走字典：渲染层用 `useT()` 取 `t`（组件里调用，切换语言才会重渲染），纯函数直接 `import { t } from "@/i18n"`；主进程用 `src/main/language.ts` 的 `t`。新增文案同时写中英文，占位符写 `{name}`，单复数写 `{ one, other }` 并传 `count`。
- 不翻译：daemon 或 agent 产生的内容（消息正文、工具输出、错误原文）、插件清单里插件自己写的名称和说明、日志、代码注释。
- 语言偏好（跟随系统 / 中文 / English）由主进程存在 userData 的 `settings.json`；e2e 用 `seedLanguage` 固定为中文，不随本机系统语言变化。

## 常用命令

- `pnpm dev` 启动开发环境；`pnpm dev:mock` 使用内置模拟 daemon，无需启动真实 daemon 即可调试界面。
- 修改 `../design/tokens/*.json` 后运行 `pnpm gen` 并提交生成物，不要手改 `src/renderer/styles/tokens.gen.css` 和 `src/shared/theme-tokens.gen.ts`。组件只用语义 token，不写死颜色，自定义主题才改得到。
- 修改 `../design/icons/` 后同样运行 `pnpm gen`，不要手改 `src/renderer/components/ui/icons.gen.tsx` 和 `src/renderer/assets/objects/`。
- `src/renderer/assets/domo/` 由 `pnpm gen` 从 `../design/domo/` 复制，不要手改。动画数值都读其中的 `manifest.json`，代码里不另写。
- 改完代码至少运行 `pnpm test`、`pnpm typecheck`、`pnpm build` 和 `pnpm gen:check`。
- `pnpm e2e` 先构建桌面端，再运行 Playwright 测试。

本仓库属于 Tenon，跨仓库规则和决策见上级目录的 `../AGENTS.md` 和 `../docs/decisions.md`。
