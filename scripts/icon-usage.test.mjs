import { expect, it } from "vitest";
import { scanPhosphor } from "./icon-usage.mjs";

const scan = (code, file = "components/a.tsx") => scanPhosphor(file, code).map(({ name, line, fills }) => [name, line, fills.join()]);
const from = 'from "@phosphor-icons/react";\n';

it("别名记原名，类型引入、typeof 和没用到的不算", () => {
  expect(scan(`import { XIcon as CloseIcon, CheckIcon, type Icon as IconType, type EyeIcon } ${from}const a = <CloseIcon></CloseIcon>;\nconst f = (icon: typeof CheckIcon, other: IconType) => null;`))
    .toEqual([["XIcon", 2, ""]]);
});

it("直接写在图标上的 fill 区分固定和选中态", () => {
  expect(scan(`import { StopIcon, PushPinIcon } ${from}const a = <StopIcon weight="fill" />;\nconst b = <PushPinIcon weight={on ? "fill" : "regular"} />;`))
    .toEqual([["StopIcon", 2, "fixed"], ["PushPinIcon", 3, "selected"]]);
});

it("放进配置表的图标，跟着本文件里通用元素的粗细", () => {
  expect(scan(`import { GearSixIcon, XIcon } ${from}const ITEMS = [{ icon: GearSixIcon }];\nconst Nav = ({ item: { icon: Icon }, on }) => <><Icon weight={on ? "fill" : "regular"} /><XIcon /></>;`))
    .toEqual([["GearSixIcon", 2, "selected"], ["XIcon", 3, ""]]);
});

it("写在对象和属性里的 JSX 图标也算", () => {
  expect(scan(`import { CircleIcon, XIcon } ${from}const ICONS = { pending: <CircleIcon /> };\nconst a = <Row icon={<XIcon />} />;`))
    .toEqual([["CircleIcon", 2, ""], ["XIcon", 3, ""]]);
});
