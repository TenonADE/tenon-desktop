// 设置页里只有设计版才有的导航项。放在 designer/ 里，它们自己的图标不进图标清单。
import { PaintBrushIcon, ShapesIcon, SquaresFourIcon } from "@phosphor-icons/react";

export const DESIGN_SECTIONS = [
  { id: "designer", icon: PaintBrushIcon, label: "pages.settings.designer" },
  { id: "states", icon: SquaresFourIcon, label: "pages.settings.states" },
  { id: "icons", icon: ShapesIcon, label: "pages.settings.icons" },
] as const;
