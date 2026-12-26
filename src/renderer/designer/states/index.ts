// 全部状态。加新区域时建一个文件，在这里排进去。
import input from "./input";
import panels from "./panels";
import settings from "./settings";
import sidebar from "./sidebar";
import thread from "./thread";
import type { StateGroup } from "./kit/types";

export const STATE_GROUPS: StateGroup[] = [...thread, ...input, ...sidebar, ...panels, ...settings];
