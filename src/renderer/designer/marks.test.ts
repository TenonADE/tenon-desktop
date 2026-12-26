import { expect, it } from "vitest";
import { matchMarks, type SnapshotElement, type Stroke } from "./marks";

const element = (tag: string, x: number, y: number, width: number, height: number): SnapshotElement =>
  ({ tag, x, y, width, height, text: tag, sources: [`${tag}.tsx:1`] });
/** 圈住一个矩形的红线。 */
const loop = (x: number, y: number, width: number, height: number): Stroke =>
  [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }, { x, y }];
const tags = (stroke: Stroke, elements: SnapshotElement[]) => matchMarks([stroke], elements)[0]!.elements.map(({ tag }) => tag);

const page = [
  element("main", 0, 0, 1000, 800), element("section", 100, 100, 400, 300),
  element("button", 120, 120, 100, 30), element("svg", 125, 125, 20, 20), element("footer", 100, 600, 400, 40),
];

it("圈里的按面积从大到小，最后是包住整个圈的最小元素", () => {
  expect(tags(loop(110, 110, 120, 50), page)).toEqual(["button", "svg", "section"]);
});

it("圈得比元素小一点也算圈中，不重复列出包住它的那个", () => {
  expect(tags(loop(125, 122, 90, 26), page)).toEqual(["button", "svg"]);
});

it("中心在圈里但大得多的不算圈中", () => {
  expect(tags(loop(290, 240, 20, 20), page)).toEqual(["section"]);
});

it("点和短线取线下最小的元素", () => {
  expect(tags([{ x: 130, y: 130 }], page)).toEqual(["svg"]);
  expect(tags([{ x: 150, y: 140 }, { x: 210, y: 143 }], page)).toEqual(["button"]);
});

it("圈里最多列 12 个，面积相同时包住的取里层", () => {
  const cells = Array.from({ length: 20 }, (_, index) => element(`c${index}`, index * 10, 10, 10, 10 + index));
  expect(tags(loop(0, 0, 300, 60), cells)).toEqual(Array.from({ length: 12 }, (_, index) => `c${19 - index}`));
  expect(tags([{ x: 5, y: 5 }], [element("outer", 0, 0, 10, 10), element("inner", 0, 0, 10, 10)])).toEqual(["inner"]);
});

it("每条红线各有一份，带上自己的范围，画在空白处时没有元素", () => {
  expect(matchMarks([loop(110, 590, 380, 60), [{ x: 2000, y: 5 }]], page)).toEqual([
    { x: 110, y: 590, width: 380, height: 60, elements: [
      { tag: "footer", text: "footer", sources: ["footer.tsx:1"] }, { tag: "main", text: "main", sources: ["main.tsx:1"] },
    ] },
    { x: 2000, y: 5, width: 0, height: 0, elements: [] },
  ]);
});
