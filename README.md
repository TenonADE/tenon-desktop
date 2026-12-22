# desktop

Tenon 的桌面客户端（`tenon-desktop`）：Electron + React。同时连接本机和所有已配对电脑上的 daemon，显示任务、消息流、工具调用和审批。体验对标 Kettu，见根仓库 tenon 的 `docs/references.md`；决策见根仓库的 `docs/decisions.md`。

## 在本机运行

使用 macOS、Node 24 和 pnpm 12，先确认有三个仓库的 GitHub SSH 读权限。在终端里安装并登录要用的 Claude Code 和 Codex CLI，确认 `claude --version` 和 `codex --version` 能运行。daemon 启动时从 PATH 发现助手。

1. 将三个仓库并排检出。下面以 `~/Developer/tenon-ci/t6b` 为例。

```sh
mkdir -p ~/Developer/tenon-ci/t6b
cd ~/Developer/tenon-ci/t6b
git clone git@github.com:TenonADE/tenon-protocol.git protocol
git clone git@github.com:TenonADE/tenon-daemon.git daemon
git clone git@github.com:TenonADE/tenon-desktop.git desktop
```

2. 先构建协议包，再安装和构建 daemon、desktop。desktop 安装时会下载 Electron。

```sh
(cd protocol && pnpm install && pnpm build)
(cd daemon && pnpm install && pnpm build)
(cd desktop && pnpm install && pnpm build)
```

如需使用内置插件，在上述目录下同时检出 `plugins/memory` 与 `plugins/super-agent`，各运行一次 `pnpm install`，然后在 daemon 中执行 `pnpm build:bundled`。这一步也会构建两个插件，桌面端连接该 daemon 后即可看到入口。

3. 用 `tenon project add <path>` 登记可信目录。源码检出后直接调用 CLI 入口，无需全局安装。下面登记的是三个仓库的父目录。

```sh
node daemon/dist/cli.js project add "$PWD"
node daemon/dist/cli.js project list
cd desktop
pnpm dev
```

启动时同时连接本机和已配对电脑，本机 daemon 未运行时自动拉起。项目保存在 `$TENON_HOME/config.json`（默认 `~/.tenon/config.json`）。再次启动只需在 desktop 目录运行 `pnpm dev`。如需隔离数据，先在同一终端设置 `export TENON_HOME="$PWD/.tenon"`，再登记项目和启动桌面端。已打开的窗口可按 ⌘R 刷新项目。退出桌面端后 daemon 仍在运行，可在 desktop 目录用 `node ../daemon/dist/cli.js daemon stop` 停止。

## 同时连接多台电脑

每台电脑保存自己的项目、会话和设置。B 发出邀请，A 连接 B。两台电脑需要能通过可信网络或 VPN 到达对方的监听地址。源码运行时，在三个仓库的父目录执行 `node daemon/dist/cli.js` 代替 `tenon`。

1. 在 B 上开启内网监听。CLI 用 `tenon lan enable`，默认端口 43127，可用 `--port N` 更改。支持 `lanControl` 的 daemon 可通过本机 `setLanEnabled(true)` 热开启。旧服务变更 CLI 配置后需重启生效。
2. 在 B 执行 `tenon pair`，复制 JSON 的 `link`，或在桌面端的电脑菜单点“生成配对链接”。链接限用一次，5 分钟内有效，重新生成会使旧链接失效。只通过可信途径分享。接受邀请后，A 可操作 B，还可能通过 B 的总管间接使用 B 能连接的电脑。
3. 在 A 的电脑菜单点“添加电脑”，粘贴链接并点“配对并连接”。也可在“设置 → 电脑与配对”里粘贴邀请。两处都用同一份邀请完成桌面端配对和 daemon 身份关联。mDNS 只补充已配对电脑的地址。

侧栏按电脑显示项目和任务。从项目旁的加号或电脑菜单选择新任务的归属。草稿、待发队列和已读位置分电脑保存。电脑断开后本次打开过的列表和内容保留并置灰，其他电脑照常使用。重新打开桌面端会再次并行连接所有已配对电脑。

新任务的助手选择器在每项后面显示探测状态（可用、探测中、未登录、未安装、失败及原因）和 CLI 版本，状态变化由 daemon 推送。选定未安装、未登录或探测失败的助手时，输入框上方给一句提示和“刷新”按钮。未安装、未登录需要用户自行处理，桌面端不代为安装或登录。

在那台电脑执行 `tenon clients list` 查看已配对客户端，执行 `tenon clients revoke <clientId>` 可立即撤销并断开该客户端。支持热开关时可用本机动作 `setLanEnabled(false)` 停止监听，保留出站连接。

## 普通任务、总管和引用

- 最左侧图标栏有“新任务”“任务”、总管插件的入口（装上总管插件后显示，未启用时“启用总管”，启用后“新建总管”）、协商到 `plugins` 时显示的“插件”，以及底部的“电脑”和“设置”。“插件”和“设置”在主区整页显示，侧栏保留。首页就是开始新任务的地方：大标题按时段问候，下面是输入框，底部“接着做”列出等你处理、进行中和有未读回复的任务，开始打字后淡出。
- 输入框里一排是引用按钮、放行方式、助手和模型、发送按钮；输入框下沿是在哪台电脑、项目，以及已有任务的对话长度和额度。放行方式常驻显示当前档（“跟随助手”“每一步都问我”“改文件不用问”“让助手自己判断”“只看不改”“完全放手”），选项取自当前助手，沿用默认时用“跟随默认”，⇧Tab 在安全档位间轮换（跳过“完全放手”）。助手、模型和深度在同一个弹层里选，可以搜模型、切换思考深度和快速模式；协商到 `remoteRun` 时还会列出“其他电脑上的助手 · 镜像”。已有任务里只能改模型、深度和选项，改动“从下一轮开始生效”，弹层底部提示“想换助手，请在任务设置里操作。”。要换助手，在“任务设置”里找到“换助手继续”，点“选择目标”选“换到”的助手。
- 项目和插件在输入框下沿：新任务可搜索项目、选择要绑定的插件；已有任务只显示所在项目。新任务的项目选择器不包含临时工作区。
- 一轮进行中也可以在输入框里继续输入。助手支持插话时，回车“插话”进当前这一轮，带引用的消息不能插话；按 ⌘↵（Windows 和 Linux 用 Ctrl+↵）改为“排队”。“排队的内容”列在输入框上方，可以“马上说”或“现在发送”、“放回输入框修改”或“移除”。这一轮正常结束后排队内容自动发出；上一轮失败或被停止时先停住，点“继续发送”再发。
- 连续的思考和工具调用合成一行步骤摘要，点开后逐条列出步骤，每条还能再展开看命令、输出、改动或思考内容；一轮改动的文件合成改动卡，附在最后一条回复下或单独成行，先显示 3 个文件，可展开看 diff，或用“再显示 N 个文件”全部列出。消息流左侧有轮次刻度，悬停列出每次说的话，点一下跳过去；往上翻后出现“回到底部”和“回到底部，有新内容”。
- 打开任务时，对话右侧有一张“任务概览”卡片，分段列出任务信息（项目、文件夹、电脑、助手和模型、对话长度、额度）、最近一次计划、整个任务改动的文件、一起做的任务（交办和子助手）和命令，没有内容的段不显示，标题可折叠。点文件跳到最近一次改它的步骤，点命令跳到那条命令，点任务打开它，本机项目可点路径打开所在文件夹。主区放得下完整宽度的正文和卡片（1068 以上）时默认并排，放不下时收成标题栏右侧的按钮，点开是内容相同的弹层；宽窗口下这个按钮用来显示或隐藏卡片。
- 在图标栏点“启用总管”启用总管插件后，每次点“新建总管”都会创建独立的任务。总管的项目菜单支持多选，第一个项目是工作目录，其余列在“负责项目”下，任务设置中也可增减。不同总管可以负责同一个项目，它们的任务账本、注意力队列和私有记忆相互独立。
- 在任一入口输入 `@` 或在输入框里点 @ 按钮，按标题或任务 ID 在任务或草稿所属电脑上查找。上下键选择，Enter 或 Tab 确认，Esc 收起。选中后模型可按需回读，用户要求时能向原任务回复。发送后点击引用或回复来源即可跳转。引用仅对当前轮生效，独立于记忆和交办开关。
- 本机、跨电脑或镜像交办创建权限更高的任务时，即使使用同一工具，未获授权前也会在输入框上方的确认区等待用户选择“授权一次”“允许本任务”或“拒绝”。“允许本任务”会自动批准该发起任务后续的升档请求，切换项目、电脑或工具以及重启后仍有效。自动放行和上级助手不能代答。

## 插件

内置记忆默认关闭。在插件页启用 Memory 即可，免逐个任务绑定。模型自行调用工具读写，普通任务共享项目记忆。总管默认使用自己的私有记忆，也可指定负责的项目。关闭后保留文件。

只有与 daemon 协商到 `plugins` 能力位时才显示插件入口（图标栏的“插件”页、新任务输入框下沿的“插件”选择、任务设置里的绑定）。桌面端只渲染清单和 daemon 返回的数据，不执行插件代码。

- 插件页两列卡片列出已安装的插件，每张有名称、版本、内置标记、一句用途（仅内置的总管、Memory、Remote hand）、状态和启用开关，点卡片进入详情。顶部“从目录安装…”选本地目录后先用 `InspectPlugin` 预览清单、逐项贡献（即权限）、目录摘要和绑定到任务时的估算附加内容，确认后才 `InstallPlugin`。装后默认停用。安装、启停、重试（失败后再次启用）、移除和跨电脑通道仅可操作本机的插件，远端插件页可查看详情、视图和调用动作；跨电脑通道默认关闭，打开前先说明含义。
- 列表订阅 `PluginUpdated`，显示启停、进程状态和失败原因。详情里可看用途、贡献、插件视图（订阅 `PluginViewChanged`，原生列表）、动作表单（文本、布尔、枚举、宿主选择器）、失败原因和重试、跨电脑通道和移除，返回按钮回到列表。
- 任务设置：绑定或解绑插件，只能在轮次之间改；附加内容明细按 `plugin:<id>` 列出来源和 token。新任务可在输入框下沿选择要绑定的插件。
- 准备工作区和轮次钩子（`pluginActivity`）显示为一行插件活动：插件名、阶段、状态和最新进度。插件唤醒的轮次显示为“由插件 <名称> 唤醒”，不画成用户气泡；插件钩子失败的轮次提示“插件出错”。

## 跨电脑交办

A 发起交办，B 执行。按 v4 的[单向配对契约](../protocol/docs/peers.md)，接受邀请后 A 向 B 的出站和 B 对 A 的授权默认开启，初始为完全档。B 要连接 A 需要另行配对。A 可关闭“向此电脑交办”，B 可在“设置 → 电脑与配对”里按来源调低到只读或协作、按项目进一步调低或停用授权。已有的限制不会被重连重置。支持旧配对流程的 daemon 需查看两端实际开关。交办由 CLI 或 MCP 发起。

桌面端从本机 `GetPeerIdentity` 取身份，经到 B 的用户连接调用 `BindDelegationPeer`，再向 A 的本机 socket 提交 `RegisterPeerTarget`。设备、信任、插件安装和密钥管理均限本机。每条连接分别协商 `peerBinding`、`remoteDelegation`、`delegationSync`、`remoteAttention` 等能力，缺少新命令所需的能力时提示升级。

A 上的跨电脑交办卡片显示目标电脑、助手、实际权限、授权档、基线提交短号、状态和最近回执。待处理事项只显示数量和类型（待审批、待回答、受阻），不显示原文。`unknown`、目标电脑离线和取消待确认都有说明；进行中的交办可以点“取消交办”，正在等待授权的卡片用“授权一次”“允许本任务”“拒绝”处理。点卡片通过 B 的连接直接打开受托任务，审批、回答和续聊都在 B 上进行。B 上交办的任务顶部的来源条显示“来自 <电脑> 的交办，点击回到发起的任务”，按 `delegatedFrom.peerId` 回到 A 发起的任务。本机通过 `GetPeerIdentity` 的固定公钥识别。

桌面端还没和 B 配对时，点卡片会弹出连接引导：用 B 新生成的邀请配对桌面端，点“配对并打开”。daemon 之间的配对和授权不会替桌面端取得访问权限。B 断线时保留消息流，暂停该机任务的审批、回答、续聊和停止。

## 侧栏与快捷键

- 侧栏顶部的工具栏依次是折叠、后退、前进、搜索、切换视图、浏览记录。收起侧栏后，折叠、后退、前进仍留在窗口左上角。
- “切换视图”可选“项目”和“状态”，默认“项目”，各台电脑内再按总管、项目、“无项目”分组。当前视图的名字显示在列表上方，“添加项目”在它右侧。侧栏可拖宽（含图标栏 289–480，双击拖拽条复位为 324），拖到不足最小值的一半时收起，图标栏保留。宽度、收起状态、查看方式、折叠的项目、项目图标以及任务概览的显示和折叠存在本机 `localStorage` 的 `tenon:shell`。
- 子任务（`parentSessionId` 或本机 `delegatedFrom`）缩进在父任务下，可折叠；父任务不在当前列表里（例如在另一台电脑上）时按普通任务显示。每个分组先显示 5 条，等你处理、进行中、后台运行、刚启动和当前打开的任务不会被收起，能收起的不足 2 条时全部显示；其余用“再显示 N 个”和“收起”切换。
- “状态”把当前电脑的全部任务分成“需要你”（等你处理的在前，出错的在后）、“有新回复”、“进行中”和“已结束”（空闲、已中断），空的组不显示。“已结束”默认收起，当前打开的任务仍可见。新回复打开后先留在原处，离开这个任务才归到“已结束”。子任务归到最上层的父任务，父任务按自己和所有子孙里最靠前的状态分组；因子任务进组时，卡片下方写明是哪一个，点它直接打开。
- 后退、前进和浏览记录共用一份位置记录：去过的任务、首页、插件页和设置页，最多 50 条，只在本次运行有效。去新位置会清掉前进项，当前连接里已经不存在的任务会跳过。浏览记录按前进项、当前、后退项排列，可按标题、电脑和项目名搜索，用上下键和回车或点击跳转。它不是任务列表，已归档的任务仍从侧栏末尾进入。
- 快捷键：⌘N 新任务、⌘B 显示或隐藏侧栏、⌘[ 后退、⌘] 前进、⌘⇧H 浏览记录、⌘K 搜索任务和操作（命令面板）、⌘⇧O 任务概览、⌘, 设置，Windows 和 Linux 用 Ctrl；在输入框里 ⇧Tab 切换放行方式。对话框打开时不生效（命令面板打开时 ⌘K 关闭它）。
- 任务行悬停时出现“⋯”，右键打开同一个菜单：改名（就地编辑，回车或失焦保存，Esc 取消）、置顶（仅顶层任务）、归档。按项目查看时置顶的任务单独列在最上面。归档后可在提示里撤销，还在进行中的任务要先停下；侧栏末尾的“已归档”可搜索、查看和恢复。只读任务没有菜单。
- 任务和项目列表随 daemon 的 `ListChanged` 自动更新。侧栏列表上方和 ⌘K 可用“添加项目”选择本机文件夹。本机草稿的项目选择器也提供这个入口。任务整理和添加项目需要协商到 `sessionManagement`，远端添加还要求 `projectDirectories`。
- 等你确认的审批、授权、提问、MCP 表单和网址确认固定在输入框上方，多件待处理时一次显示一件，可用“上一件”“下一件”切换。审批和授权可用键盘处理：↵ 选主选项（审批是“本次允许”，交办授权是“授权一次”）、Esc 选“拒绝”、数字键选对应项。只有焦点在确认区、没有任何焦点，或输入框为空时才生效；空输入框里数字键照常打字，按钮上的回车交给按钮自己。输入框里有字或弹层打开时都不生效，新出现的卡片 300 毫秒内、按回车发出消息后 300 毫秒内也不响应按键。

## 外观和主题文件

设置 → 外观可以选深浅（跟随系统、浅色、深色）、强调色和主题。偏好存在 userData 的 `settings.json`，导入的主题各存一个文件，放在 userData 的 `themes/`。

主题文件是一份 JSON，只含 token 取值，不能写 CSS 或链接：

```json
{
  "tenonTheme": 1,
  "name": "森林",
  "light": { "accent.default": "#1f6b52", "accent.text": "#ffffff" },
  "dark": { "surface.app": "#101a14", "surface.sidebar": "#0a120d", "radius.xl": "14px" }
}
```

- `light` 和 `dark` 至少写一套。只写一套时，启用后固定成那一种深浅。
- 没写的 token 用默认值。可用的名字见 `src/shared/theme-tokens.gen.ts`，或在设置里点“导出模板…”得到完整的一份。
- 颜色写 `#rrggbb` 或 `#rrggbbaa`，圆角写 `8px`，字体写字体名列表。取值不合规时拒绝导入并指出是哪一项，不认识的名字跳过并提示。
- 名字相同的主题会被替换。用户自选的强调色优先于主题里的。

新增语义 token 时改 `tokens/*.json` 并运行 `pnpm gen`，主题文件会自动支持它。组件只用语义 token，不写死颜色，否则主题改不到。

## 端到端测试

在已登录图形桌面的 macOS 上，从 desktop 目录运行。Playwright 直接启动仓库内的 Electron，无需安装浏览器。e2e 使用 `--background` 启动桌面端，不抢焦点。

```sh
(cd ../daemon && pnpm install && pnpm build)  # 先构建 daemon，缺少入口时依赖它的用例会失败
pnpm e2e                    # 自动构建 desktop，默认运行模拟、交办、局域网、跨电脑交办、界面过程等用例
pnpm exec playwright test -c e2e collaboration.spec.ts  # 需完整内置插件构建和已构建的 desktop，模拟模型并连接真实 daemon
TENON_E2E_REAL=1 pnpm e2e   # 再加真实 Claude 和 Codex，需登录两个 CLI
```

每个用例使用独立的临时 `TENON_HOME` 和 Electron 用户目录，`TENON_DAEMON_ENTRY` 指向 `../daemon/dist/cli.js`。截图保存在 `e2e/artifacts/`，生成的配对链接会遮挡。交办用例先起一个带两个模拟助手的 daemon，用 CLI 发起交办和换助手，检查交办卡片、交办任务的来源条和换助手条目。局域网用例要求测试机有私网 IPv4 网卡地址（10.x、172.16–31.x、192.168.x），运行两个隔离的 daemon，用模拟助手验证加密聊天、审批、断线补推、重新打开和撤销。测试进程会先查一次 `_tenon._tcp` 判断 mDNS 是否可用；可用时还会在远端重启时更换端口，验证地址更新。跨电脑交办用例在同一台电脑上用不同的 `TENON_HOME` 和端口运行 A、B 两个带模拟助手的 daemon，并为 B 另开一个桌面端完成授权。用例覆盖配对、授权、派发、父子切换、B 上的审批与密文提问、两轮回执、B 断线时 A 显示 `unknown` 与取消待确认、B 重启后核对，以及桌面端重启。它还检查密文没有写入 A 的数据目录。

真实测试每个助手发三条短消息，会消耗额度并留下原生记录。测试只在核对操作与临时路径后点击“本次允许”，Claude 写入 `proof.txt`，Codex 执行 `touch tenon-e2e-ok`。为稳定触发人工审批，测试仅给本次进程指定需要审批的模式：Claude 用 `--permission-mode default`，Codex app-server 用只读沙箱和按需审批，不写外部配置。测试会强制结束自己的 daemon，检查重连补推，重新打开桌面端验证历史和原生续接。

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/main/` | 主进程：窗口、单实例、开发菜单；`daemon-link.ts` 连接 daemon 并透传给渲染层 |
| `src/preload/` | 暴露平台、电脑列表及变更通知、配对、移除和按电脑打开 MessagePort 的接口 |
| `src/shared/bridge.ts` | 主进程、preload、渲染层共用的通道常量和桥接类型 |
| `src/renderer/lib/` | `Transport` 接口、MessagePort 版和模拟版连接、协议客户端 `client.ts`、`smooth-stream`、行状态、工具分组、步骤摘要等纯函数 |
| `src/renderer/lib/mock/` | 渲染层内的模拟 daemon 和演示数据 |
| `src/renderer/state/` | Zustand store（按电脑和任务分片）、任务事件 reducer、界面动作、草稿和待发队列、后退前进的位置记录 |
| `src/renderer/components/` | AppShell、图标栏、侧栏任务列表、首页、任务视图、消息流、条目注册表、各类卡片和确认区、`composer/` 输入框组件、`overview/` 任务概览；`ui/` 是原子组件 |
| `tokens/` | 设计 token（DTCG JSON）：`primitive.json` 和明暗两套 `semantic.*.json` |
| `src/renderer/styles/` | `tokens.gen.css`（生成物，提交进仓库）和接入 Tailwind 的 `index.css` |
| `src/shared/theme-tokens.gen.ts` | 生成物：主题文件可以覆盖的 token 清单（`pnpm gen` 生成，提交进仓库） |

## 进程结构

- 渲染层开启 sandbox 和 contextIsolation，关闭 nodeIntegration。
- 主进程为本机 Unix socket 和每条远端安全通道各开一个 `MessageChannelMain`。页面刷新、崩溃或关闭时释放全部连接。移除电脑只取消那台电脑的拨号和连接。
- 只有主进程访问 Electron `userData` 下的 `client.key` 和 `paired-hosts.json`，文件权限均为 0600。配对后保存电脑 ID、名称、公钥和地址。私钥留在主进程，配对链接和 PSK 不写入信任库。
- 协议客户端跑在渲染层：握手、按 `requestId` 关联请求、带 cursor 订阅、用 `Credit` 控制背压、断线后按 cursor 重连补推、收到 `SnapshotRequired` 时拉快照。消息类型和解码全部来自 `@tenonade/protocol`。
- 系统能力走 `desktop:<域>:<动作>` 通道，常量在 `src/shared/bridge.ts`。

## 和 daemon 的约定

- 数据目录 `TENON_HOME`，默认 `~/.tenon`；socket 在 `$TENON_HOME/run/daemon.sock`。
- 本机使用 UTF-8 NDJSON；远端使用 WebSocket 二进制消息和 Noise 加密通道。每帧一条 protocol `Message`，明文上限 1 MiB。连接后先握手（Hello / Welcome / Reject）。
- 连不上 socket（`ENOENT` 或 `ECONNREFUSED`）时运行 `node <entry> daemon start --detach`，等它退出（daemon 就绪后父进程才退出），再重试连接。daemon 入口依次取：
  1. 环境变量 `TENON_DAEMON_ENTRY`；
  2. desktop 仓库旁边的 `../daemon/dist/cli.js`（开发期）。
- daemon 用 PATH 里的 `node` 运行，不借 Electron 自带的 Node。关闭窗口或退出应用都不会停止 daemon。
- 断线后按 250ms、500ms、1s、2s、5s 的间隔重连。远端只尝试配对时保存的地址和 mDNS 补充的地址，并核对原公钥。每台电脑独立重试。daemon 返回 `Reject` 或版本不一致时停止重连。

## 渲染层多机接口

- `state/store.ts` 的 `hosts[hostId]` 记录连接、能力、目录、插件、授权、设置和已读位置。本机键为 `LOCAL_HOST`（`"local"`），远端键为核验过的公钥。各机的项目、仓库、Runtime 和插件 ID 只能在自己的目录内查找。
- `sessions[id].hostId` 是保存会话的电脑。普通、分叉和委派等会话由 daemon 分配 UUID，`sessionOrder` 汇总各机列表。镜像 Run 的 `Session.remote.peerId` 只决定执行位置。用 `sessionHost`、`sessionProject`、`sessionBranch` 按 `(state, id)` 查询。会话有 workspace 时只看其分支，游离 HEAD 不显示项目分支。
- `state/actions.ts` 的 `newDraft({ hostId, projectId })` 打开草稿，`openSession(id)` 打开已知任务。草稿换电脑时清掉旧电脑的 Runtime、镜像目标和插件选择。设置和插件页使用所看任务或草稿的电脑，设备管理始终走本机。
- `pairHost(link)`、`removeHost(hostId)` 管理桌面端直连。移除直连与 daemon 的 `forgetPeer`、入站 `revokeTrustedClient` 分开。内网动作有 `getLanStatus()`、`setLanEnabled(enabled)`、`createPairingOffer()`、`listTrustedClients()` 和 `revokeTrustedClient(clientId)`。
- `listDirectory(hostId, path?)` 返回当前路径、上级路径和可选子目录，省略路径从目标机主目录开始。`addProject(hostId, path)` 登记目标机绝对路径并打开对应草稿。`getAssistSettings(hostId)` 和 `setAssistSettings(hostId, { title })` 操作那台电脑的自动命名设置。命名模式为 `auto`、`model` 或 `off`，指定模型时带上 `runtimeId` 与 `model`。

## 模拟模式

不连真实 daemon，在渲染层内模拟本机和 MacBook 两个 daemon，按协议 v4（会话事件 v2 条目模型）推送任务条目。演示数据直接装入并排检出的 protocol 仓库 `fixtures/events/` 样例（流式回复、命令、diff、计划、压缩、子助手、中断、交办与交办的任务、换助手、额度用完），其中审批、提问和密文提问停在待答状态，回答后接着播放；另有中断、后台交办、运行中几种状态。新发的消息会播放一轮带审批和自由回答提问的回复。

协议 v4 的场景：

- 设置（图标栏底部齿轮或 ⌘,）：主区左右两栏整页。左侧分类：通用（语言）、外观（深浅、强调色、主题）、助手、电脑与配对（模拟模式不显示）、交办与审批、快捷键（只读，取自实际快捷键）。交办与审批里有“允许助手交办任务”总开关和上级助手审批的两个开关“普通任务的助手审批”（默认关）和“总管审批”（默认开），协商到 `agentApproval` 才显示，无权限时只读，提示“当前连接没有权限修改，只能查看。”；提问、密文、表单和网址始终交给人。助手页有五种探测状态（可用、探测中、未登录、未安装、失败）与刷新；claude 有额度窗口和“刷新额度”，codex 只报告额度；claude 点“检查更新”后有新版，点“更新”会失败，可把报错原文“交给助手处理”，codex 只显示手动更新说明。Esc 或返回回到刚才的任务或首页。
- 任务设置（标题栏右侧齿轮）：自动放行开关（首次开启弹出“开启自动放行？”说明，看过的记录存在 `localStorage`）、能否继续交办、“允许助手交办任务”和当前附加内容约多少 tokens。“查看测试配置”里开启自动放行，待处理的审批会自动通过。任务的 remote、插件绑定、自动放行和配置只取自 `Session`（快照和 `SessionUpdated`），不从 Run 或 Turn 推断。
- “登录改成验证码方式”演示步骤摘要、失败命令、宽表格、长代码块、改动文件卡、轮次刻度和任务概览的各段；“整理依赖版本（长任务）”有 80 轮，用来检查长任务滚动。
- 审批卡：上级任务判断时显示“上级任务正在判断，你仍可直接作答”；上级批准后摘要显示“由 <任务> 批准”（可点击跳转）和理由；上级交还（escalate）后照常等人处理。
- “导出报告（MCP 表单与网址）”：自动放行已开，审批显示“已自动放行”；MCP 表单校验后提交，网址确认后才打开。
- “继续核对（额度用完）”：失败轮次按错误分类提示恢复时间，原生重试的通知照常显示。
- “总结这个项目（分叉）”：顶部的来源条显示“从「总结这个项目」分出”，可回到原任务。已完成的回复悬停时可“从这里分出新任务”。
- 侧栏“无项目”分组放临时工作区里的任务，新任务的项目选择器不显示它们。
- “跨机委派（卡片状态）”：四张跨电脑交办卡片，分别处于等待输入（有待办计数）、状态未知、取消待确认和已完成。
- 插件：图标栏“插件”页里有已装的 Super agent（运行中，有视图和动作）、Memory（内置，默认停用）和 Remote hand（失败待重试，可开“跨电脑通道”）；“从目录安装…”任选一个目录都预览为 Probe。“Super agent 协调（唤醒）”是插件唤醒的轮次，“受托：运行迁移（上级判断中）”的审批卡显示上级判断中，“受托：读取配置（上级已批准）”显示上级批准记录；“镜像：修复登录页暗色样式”里有插件活动行。“Super agent 协调（唤醒 token）”显示本轮 token。
- 接入 `remoteRun` 时还有“其他电脑上的助手 · 镜像”、镜像任务和换助手历史（例如 Claude 换到 Codex 的原生续接）。

- 启动时打开：`pnpm dev:mock`（即 `TENON_MOCK=1 pnpm dev`），或 `TENON_MOCK=1 pnpm start`。
- 运行中切换：菜单 Developer → Mock daemon。
- 侧栏底部“模拟断线”让本机短暂断开。MacBook 栏可点“模拟离线”和“恢复在线”，代码里用 `setMockOnline(hostId, online)`。本机 tenon 和 MacBook 的 mobile 使用相同项目 ID，后者的“检查移动端构建”另有工作区分支 `ci/mobile`。
- 在普通浏览器里打开渲染层（没有 preload）时也自动使用模拟模式。

## 开发

`@tenonade/protocol` 通过符号链接 `link:../protocol/ts` 引用，protocol 重新构建后无需重装。

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` / `pnpm dev:mock` | 开发模式（带热更新），后者使用模拟 daemon |
| `pnpm build` | electron-vite 构建到 `out/` |
| `pnpm start` | 运行 `out/` 中的构建结果 |
| `pnpm typecheck` | 分别检查主进程、preload、渲染层和端到端测试 |
| `pnpm lint` | Oxlint |
| `pnpm test` | Vitest：任务条目 reducer（按 protocol 样例逐条折叠并与快照比对）、行状态、步骤分组与摘要、任务概览的汇总、平滑输出、工具输出、Markdown 分块、代码高亮、协议客户端（cursor 补推、去重、背压、快照、版本拒绝、幂等重发）、v4 的助手推送、自动放行、分出新任务、无项目任务、交办开关、额度和错误分类文案、MCP 表单校验、命令面板搜索、后退前进和浏览记录、侧栏分组、放行方式和模型选项、草稿与待发队列、主题校验、界面文案字典等 |
| `pnpm gen` / `pnpm gen:check` | 由 `tokens/` 生成 / 检查 `tokens.gen.css` 和 `theme-tokens.gen.ts` |
| `pnpm dist` | 构建并用 electron-builder 打包（`electron-builder.yml`） |

改 token 后运行 `pnpm gen`，把生成的 `tokens.gen.css` 和 `src/shared/theme-tokens.gen.ts` 一起提交。

## 已知限制

- 协议解码用 Ajv，会在运行时编译校验函数，所以渲染层 CSP 放开了 `unsafe-eval`。protocol 提供预编译校验器后可以收紧。
- 打包后的应用从 Finder 启动时 PATH 可能不含 `node`，拉起 daemon 会失败；目前只覆盖从终端启动的开发场景。
