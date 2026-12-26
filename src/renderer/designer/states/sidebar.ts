import { showActivity, useShell } from "../../state/shell";
import type { StateGroup } from "./kit/types";

export default [
  {
    title: "侧栏",
    states: [
      {
        id: "side-empty", title: "没有任何对话", look: "活动视图里只有一句“还没有对话”", mode: "fresh",
        async open({ see, t }) {
          showActivity(true);
          await see(t("sidebar.empty"));
        },
      },
      {
        id: "side-task-menu", title: "对话悬停菜单", look: "鼠标移到一行上，出现归档和更多操作",
        open: ({ hover, t }) => hover("button", t("task.menu", { name: "Domo：官网改版" })),
      },
      {
        id: "side-update-failed", title: "整理操作失败", look: "改名后右上提示没改成，名字不变",
        setup: ({ on }) => on("UpdateSession", { fail: "Internal", message: "写入对话记录时出错" }),
        async open({ rightClick, click, fill, press, see, t }) {
          await rightClick("button", /^Domo：官网改版/, { nth: 0 });
          await click("menuitem", t("task.rename"));
          await fill(t("task.name"), "官网改版 2.0");
          press("Enter");
          await see(t("task.updateFailed"));
        },
      },
      {
        id: "side-archive-confirm", title: "归档前要停后台命令", look: "确认弹窗说明后台命令会被停掉",
        setup: ({ talk }) => talk("启动预览服务", (it) => {
          it.say("预览服务已经在后台启动。");
          it.end();
        }, { session: { background: true } }),
        async open({ click, hover, see, t }) {
          const name = t("task.archiveOne", { name: "启动预览服务" });
          await hover("button", name);
          await click("button", name);
          await see(t("task.stopTitle"));
        },
      },
      {
        id: "side-search-searching", title: "搜索消息中", look: "搜索弹窗里转圈等结果",
        setup: ({ on }) => on("SearchMessages", { hang: true }),
        async open({ fill, find, see, t }) {
          useShell.setState({ palette: true });
          await find("dialog");
          await fill(t("palette.title"), "登录超时");
          await see(t("palette.searching"));
        },
      },
    ],
  },
] satisfies StateGroup[];
