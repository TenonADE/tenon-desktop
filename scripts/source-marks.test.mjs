import { join } from "node:path/posix";
import { parseSync } from "vite";
import { expect, it } from "vitest";
import { sourceMarks } from "./source-marks.mjs";

const run = (code, file = "components/a.tsx") => {
  const plugin = sourceMarks();
  plugin.configResolved({ root: "/app/src/renderer" });
  const out = plugin.transform(code, join("/app/src/renderer", file))?.code;
  if (out) expect(parseSync("a.tsx", out).errors).toEqual([]);
  return out;
};

it("中文和表情后面的位置与行号都对", () => {
  expect(run('// 说明：侧栏😀\nconst a = <p title="名称">中文，😀<b>粗</b></p>;\n\nconst b = <i>斜</i>;')).toBe(
    '// 说明：侧栏😀\nconst a = <p data-src="components/a.tsx:2" title="名称">中文，😀<b data-src="components/a.tsx:2">粗</b></p>;\n\nconst b = <i data-src="components/a.tsx:4">斜</i>;');
});

it("自闭合、多行属性和 spread 都插在元素名后面，行号是元素开头那行", () => {
  expect(run("const a = <br/>;")).toBe('const a = <br data-src="components/a.tsx:1"/>;');
  expect(run('const a = (\n  <button\n    type="button"\n    {...props}\n  >\n    <img {...rest} />\n  </button>\n);')).toBe(
    'const a = (\n  <button data-src="components/a.tsx:2"\n    type="button"\n    {...props}\n  >\n    <img data-src="components/a.tsx:6" {...rest} />\n  </button>\n);');
});

it("组件和泛型组件也加，Fragment 等 React 自带的不加", () => {
  expect(run("const a = <><List<string> items={x} render={() => <li>1</li>} /><Menu.Item><hr /></Menu.Item></>;")).toBe(
    'const a = <><List<string> data-src="components/a.tsx:1" items={x} render={() => <li data-src="components/a.tsx:1">1</li>} /><Menu.Item data-src="components/a.tsx:1"><hr data-src="components/a.tsx:1" /></Menu.Item></>;');
  expect(run("const a = <Fragment key={1}><React.Suspense /></Fragment>;")).not.toContain("data-src");
  expect(run("const f = <T,>(x: T) => <p>{String(x)}</p>;")).toContain('<p data-src="components/a.tsx:1">');
});

it("跳过测试、设计版自己的界面、非 tsx 和 src/renderer 以外的文件", () => {
  for (const file of ["components/a.test.tsx", "designer/feedback.tsx", "lib/a.ts", "../shared/a.tsx"]) expect(run("<p />", file)).toBeUndefined();
});
