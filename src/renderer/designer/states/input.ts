import { newDraft } from "../../state/actions";
import type { StateGroup } from "./kit/types";

export default [
  {
    title: "输入框",
    states: [
      {
        id: "input-menu-commands", title: "斜杠命令菜单", look: "输入 / 后按来源分组列出命令",
        async open({ chat, fill, find, t }) {
          await chat("核对开发流程");
          await fill(t("composer.messageLabel"), "/");
          await find("option", /^\/compact/);
        },
      },
      {
        id: "input-attach-drop", title: "拖放中", look: "整块覆盖层提示松开即可添加",
        async open({ chat, drag, find, see, t }) {
          await chat("核对开发流程");
          drag(await find("textbox", t("composer.messageLabel")), [new File(["演示"], "说明.txt")]);
          await see(t("attach.drop"));
        },
      },
      {
        id: "input-mode-confirm", title: "完全放手确认框", look: "第一次选完全放手时列出风险",
        async open({ chat, click, find, t }) {
          await chat("核对开发流程");
          await click("button", t("mode.plan"));
          await click("menuitemradio", new RegExp("^" + t("mode.full-access")));
          await find("dialog", t("mode.confirmTitle"));
        },
      },
    ],
  },
  {
    title: "通知 Toast",
    states: [
      {
        id: "input-toast-send", title: "发送失败", look: "右上提示发送失败，写的内容还在输入框里",
        setup: ({ on }) => on("SendTurn", { delay: 300, fail: "RuntimeFailed", message: "助手没有响应" }),
        async open({ chat, fill, click, see, t }) {
          await chat("核对开发流程");
          await fill(t("composer.messageLabel"), "再跑一遍测试");
          await click("button", t("composer.send"));
          await see(t("error.send"));
        },
      },
    ],
  },
  {
    title: "连接状态",
    states: [
      {
        id: "input-conn-connecting", title: "正在连接电脑", look: "顶部条带转圈",
        setup: ({ link, host }) => link(host(), "connecting"),
        async open({ hostId, host, see, t }) {
          newDraft({ hostId: hostId(host()) });
          await see(t("connection.connecting", { name: "MacBook" }));
        },
      },
      {
        id: "input-conn-rejected", title: "版本不兼容", look: "红条说明后台服务和 App 的版本对不上",
        setup: ({ link, local }) => link(local, "incompatible"),
        open: ({ see, t }) => see(t("client.versionMismatch")),
      },
    ],
  },
] satisfies StateGroup[];
