import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { pick, rules } from "./pick-e2e.mjs";

it("规则引用的桌面用例必须存在", () => {
  const files = rules.flatMap(([, names]) => names.split(" ").map(name => `e2e/${name}.spec.ts`));
  expect(files.filter(file => !existsSync(file))).toEqual([]);
});

it("文档和单测不带界面，直接改界面用例只选它自己", () => {
  expect(pick(["daemon/docs/a.txt", "desktop/e2e/README.md", "plugins/git/test/x.test.ts",
    "protocol/ts/test/a.ts", "desktop/src/main/a.test.ts", "root/CLAUDE.md"])).toEqual([]);
  expect(pick(["desktop/e2e/chat.spec.ts"])).toEqual(["desktop/e2e/chat.spec.ts"]);
});

it("侧栏不附加其他 P0，跨仓按主线去重", () => {
  const sidebar = pick(["desktop/src/renderer/components/sidebar/row.tsx"]);
  expect(sidebar.map(file => file.split("/").at(-1).split(".")[0])).toEqual([
    "activity", "display", "navigation", "rail", "shell", "sidebar-feedback", "sidebar", "tasks", "views",
  ]);
  const smoke = ["desktop/e2e/core.spec.ts"];
  expect(pick(["daemon/src/core/core.ts"])).toEqual(smoke);
  expect(pick(["desktop/src/shared/bridge.ts"])).toEqual(smoke);
  expect(pick(["protocol/schema/a.json"])).toEqual(smoke);
  expect(pick(["daemon/src/x.ts", "desktop/src/renderer/state/store.ts"])).toEqual(smoke);
});

it("看图和搜索框有自己的用例，不当成公共文件", () => {
  expect(pick(["desktop/src/renderer/components/lightbox.tsx"])).toContain("desktop/e2e/attachments.spec.ts");
  expect(pick(["desktop/src/renderer/components/ui/search-dialog.tsx"])).toContain("desktop/e2e/search.spec.ts");
});

const plugins = ["files", "git", "requests", "terminal", "usage"].filter(id => existsSync("../plugins/" + id));
it("各个插件只跑自己的界面", () => {
  expect(pick(["plugins/super-agent/src/main.ts"])).toEqual(["desktop/e2e/board.spec.ts"]);
  for (const id of plugins) {
    expect(pick([`plugins/${id}/src/index.ts`])).toEqual([`plugins/${id}/test/e2e/${id}.spec.ts`]);
  }
});
