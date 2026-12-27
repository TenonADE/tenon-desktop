// 全部状态。加新区域时建一个文件，在这里排进去。
import cards from "./cards";
import computers from "./computers";
import domo from "./domo";
import input from "./input";
import panels from "./panels";
import settings from "./settings";
import shell from "./shell";
import sidebar from "./sidebar";
import thread from "./thread";
import type { StateGroup } from "./kit/types";

export const STATE_GROUPS: StateGroup[] = [...input, ...thread, ...cards, ...sidebar, ...shell, ...domo, ...panels, ...settings, ...computers];
