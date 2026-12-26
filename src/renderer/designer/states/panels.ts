import type { StateGroup } from "./kit/types";

export default [
  {
    title: "改动面板（git）",
    states: [
      {
        id: "panel-git-discard", title: "丢弃确认", look: "说明丢弃后找不回来",
        async open({ chat, panel, inPanel }) {
          await chat("登录改成验证码方式");
          await panel("git");
          await inPanel.click("button", /^丢弃/);
          await inPanel.see("取消");
        },
      },
    ],
  },
] satisfies StateGroup[];
