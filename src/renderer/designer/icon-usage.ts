// 图标清单的空壳：设计版构建时由 scripts/icon-usage.mjs 整个换成扫描结果。
import type { Icon } from "@phosphor-icons/react";

export interface AppIcon {
  /** 交付时用的文件名。 */
  name: string;
  /** 使用处，文件:行号，相对 src/renderer。 */
  uses: string[];
  /** 选中时切换成填充。 */
  selected: boolean;
  /** 有地方固定用填充。 */
  fixed: boolean;
  Icon: Icon;
}

export interface PluginWebIcon {
  name: string;
  plugin: string;
  library: string;
  /** 画板边长和描边宽度。 */
  size: number;
  stroke: number;
  nodes: [string, Record<string, string>][];
  uses: string[];
}

export const icons: AppIcon[] = [];
export const pluginIcons: PluginWebIcon[] = [];
export const brands: string[] = [];
