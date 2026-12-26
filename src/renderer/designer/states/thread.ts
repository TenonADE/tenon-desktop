import type { StateGroup } from "./kit/types";

export default [
  {
    title: "对话 · 消息流",
    states: [
      {
        id: "thread-blank-loading", title: "对话正在加载", look: "消息流正中转圈，写着正在加载",
        setup: ({ on }) => on("Subscribe", { hang: true }),
        async open({ chat, see, t }) {
          await chat("核对开发流程");
          await see(t("blank.loading"));
        },
      },
      {
        id: "thread-blank-failed", title: "对话加载失败", look: "居中卡片写明原因，可以重试",
        setup: ({ on }) => on("Subscribe", { fail: "Internal", message: "读取对话记录时出错" }),
        async open({ chat, see, t }) {
          await chat("核对开发流程");
          await see(t("blank.failed"));
        },
      },
      {
        id: "thread-offline-dim", title: "断线时消息流置灰", look: "消息流变淡，仍可翻看，顶部提示正在重连",
        async open({ chat, host, link, see, sleep }) {
          await chat("受托：真机安装测试");
          await see("在真机上安装并跑一遍冒烟测试");
          link(host(), "unreachable");
          await sleep(300);
        },
      },
      {
        id: "thread-fail-classified", title: "失败：限流", look: "红底块写明限流和恢复时间",
        setup: ({ talk }) => talk("整理接口文档", (it) => {
          it.say("我先读一下现有的接口定义。");
          it.end("failed", "Too many requests", { kind: "rate_limited", retryAt: Date.now() + 25 * 60_000 });
        }),
        async open({ chat, see, t }) {
          await chat("整理接口文档");
          await see(t("turnError.rate_limited"));
        },
      },
      {
        id: "thread-attach-tiles", title: "消息带图片或文件", look: "用户消息上方有缩略图和文件条",
        setup: ({ talk }) => talk("按截图调整首页", (it) => {
          it.ask("照这两张图改，说明在文件里", { message: { attachments: [it.file("首页.png"), it.file("细节.png"), it.file("说明.txt")] } });
          it.say("好，我对照截图逐项改。");
          it.end();
        }, { ask: null }),
        open: ({ chat }) => chat("按截图调整首页"),
      },
    ],
  },
  {
    title: "对话 · 确认区",
    states: [
      {
        id: "thread-request-paging", title: "同时多件待处理", look: "标题右侧写第几件，可以前后翻",
        setup: ({ talk }) => talk("发布前检查", (it) => {
          it.approve({ tool: { command: "pnpm test" } });
          it.approve({ tool: { command: "pnpm build" } });
          it.question("发到哪个环境？", [{ id: "staging", label: "预发" }, { id: "production", label: "正式" }]);
        }),
        async open({ chat, find, t }) {
          await chat("发布前检查");
          await find("button", t("steps.nextRequest"));
        },
      },
    ],
  },
  {
    title: "对话 · 概览卡片",
    states: [
      {
        id: "thread-overview-narrow", title: "窄窗口概览收成按钮", look: "右侧卡片消失，点标题栏按钮弹出来", size: [900, 640],
        async open({ chat, click, t }) {
          await chat("登录改成验证码方式");
          await click("button", t("overview.title"));
        },
      },
    ],
  },
] satisfies StateGroup[];
