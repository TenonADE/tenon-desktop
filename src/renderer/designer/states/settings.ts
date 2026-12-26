import type { StateGroup } from "./kit/types";

export default [
  {
    title: "设置 · 通用",
    states: [
      {
        id: "settings-background-failed", title: "后台设置修改失败", look: "右下角提示失败，开关保持原样",
        main: [{ call: "backgroundSet", fail: "没有权限修改登录项" }],
        async open({ settings, click, see, t }) {
          settings("general");
          await click("checkbox", t("background.autostart"));
          await see(t("background.failed"));
        },
      },
    ],
  },
  {
    title: "设置 · 助手",
    states: [
      {
        id: "settings-runtime-quota-tones", title: "额度偏高与将用完", look: "额度条过七成变黄，快用完变红",
        setup({ runtime }) {
          const base = { label: "每 5 小时", durationMinutes: 300, resetsAt: Date.now() + 90 * 60_000, source: "query" as const, updatedAt: Date.now() };
          runtime("rt-claude", { quota: { windows: [{ ...base, id: "5h", usedRatio: 0.98 }, { ...base, id: "weekly", label: "每周", usedRatio: 0.8 }] } });
        },
        open: ({ settings }) => settings("assistant", { section: "assistant", kind: "runtime", runtimeId: "rt-claude" }),
      },
    ],
  },
  {
    title: "设置 · 更新",
    states: [
      {
        id: "settings-update-downloading", title: "正在下载本机更新", look: "写着下载进度，按钮不可点",
        main: [
          { call: "updates", when: { action: "check" }, result: { channel: "stable", current: "0.2.0", latest: "0.2.1", newer: true, targets: {} } },
          { call: "updates", when: { action: "app" }, progress: 45, hang: true },
        ],
        async open({ settings, click, find, see, t }) {
          settings("updates");
          await click("button", t("update.check"));
          await click("button", t("update.apply"), { in: await find("main"), nth: 0 });
          await see(t("update.progress", { percent: 45 }));
        },
      },
    ],
  },
] satisfies StateGroup[];
