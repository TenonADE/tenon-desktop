import type { ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { absoluteImagePath, linkedFile, mentionedFile, projectPath, resolveMention, usedFiles } from "./file-refs";

const root = "/work/app";

describe("Markdown 链接", () => {
  it.each([
    ["src/a.ts", { path: "src/a.ts" }],
    ["./README.md", { path: "README.md" }],
    ["/work/app/src/a.ts:12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12:5", { path: "src/a.ts", line: 12 }],
    ["src/a.ts#L3-L9", { path: "src/a.ts", line: 3 }],
    ["file:///work/app/docs/%E8%AF%B4%E6%98%8E%20a.md", { path: "docs/说明 a.md" }],
    ["build.sh", { path: "build.sh" }],
    ["Makefile", { path: "Makefile" }],
  ])("%s 是文件", (href, file) => expect(linkedFile(href, root)).toEqual(file));

  it.each([
    "https://example.com/a.ts", "example.com", "github.com/a/b.ts", "localhost:3000", "localhost:3000/a.js", "//cdn.com/a.js", "mailto:a@b.md",
    "#usage", "a.ts?raw", "src/", "src", "../other/a.ts", "/work/app", "/work/app-2/a.ts", "/etc/hosts.conf", "~/a.md", "%E0%A4%A.ts", "",
  ])("%s 不是", (href) => expect(linkedFile(href, root)).toBeUndefined());

  it("目录外图片只能按完整路径匹配读图记录，不能当项目文件打开", () => {
    const src = "file:///private/tmp/%E5%9B%BE%201.png";
    expect(absoluteImagePath(src)).toBe("/private/tmp/图 1.png");
    expect(absoluteImagePath("/tmp/result.png")).toBe("/tmp/result.png");
    expect(linkedFile(src, root)).toBeUndefined();
    for (const invalid of ["//server/a.png", "file://remote/tmp/x.png", "../outside.png", "/x/../tmp/a.png", "https://example.org/a.png", "%zz.png"]) {
      expect(absoluteImagePath(invalid)).toBeUndefined();
    }
  });

  it("不知道项目目录时不认", () => expect(linkedFile("src/a.ts", undefined)).toBeUndefined());
});

describe("行内代码", () => {
  it.each([
    ["src/a.ts:12", { path: "src/a.ts", line: 12, sure: true }],
    ["/work/app/a.ts", { path: "a.ts", sure: true }],
    ["app/[id]/page.tsx", { path: "app/[id]/page.tsx", sure: true }],
    ["package.json", { path: "package.json", sure: false }],
    ["Node.js", { path: "Node.js", sure: false }],
  ])("%s 可能是文件", (text, file) => expect(mentionedFile(text, root)).toEqual(file));

  it.each([
    "pnpm test src/a.ts", "cat a.ts", "src/**/*.ts", "@/lib/cn.ts", "@scope/pkg", "--config=a.json", "origin/main", "text/plain", "/api/users.json",
    "panel.open", "process.env", "a/b", "foo(a.ts)", "https://a.dev/b.ts", "~/.zshrc", "$HOME/a.sh", "1/2", ".ts",
  ])("%s 不是", (text) => expect(mentionedFile(text, root)).toBeUndefined());

  it("只有文件名时，要在任务用过的文件里唯一对上", () => {
    const tool = (path: string): ToolItem => ({
      type: "tool", id: path, turnId: "t", status: "completed", kind: "read", title: "Read", rawInput: null, locations: [{ path }], content: [],
    });
    const used = usedFiles(["/work/app/src/a.ts", "/work/app/src/index.ts", "/work/app/test/index.ts", "/etc/hosts"].map(tool), root);
    expect(used).toEqual(["src/a.ts", "src/index.ts", "test/index.ts"]);
    expect(resolveMention({ path: "a.ts", sure: false }, used)).toBe("src/a.ts");
    expect(resolveMention({ path: "index.ts", sure: false }, used)).toBeUndefined();
    expect(resolveMention({ path: "Node.js", sure: false }, used)).toBeUndefined();
  });

  it("带目录时按原样打开，不换成别处结尾相同的文件", () => {
    expect(resolveMention({ path: "src/index.ts", sure: true }, ["packages/web/src/index.ts"])).toBe("src/index.ts");
    expect(resolveMention({ path: "lib/b.ts", sure: true }, [])).toBe("lib/b.ts");
  });
});

it("项目外的路径不当作项目文件", () => {
  expect(projectPath("/work/app/src/a.ts", root)).toBe("src/a.ts");
  for (const path of ["/work/other.ts", "../a.ts", "/work/app/../a.ts", "/work/app"]) expect(projectPath(path, root)).toBeUndefined();
});
