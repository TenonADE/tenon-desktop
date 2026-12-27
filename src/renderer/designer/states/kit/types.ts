import type { DemoMode, DemoSettings, MainReply } from "../../../../shared/design";
import type { Stage } from "./stage";

/** 一个能直达的画面。打开时整个界面重新载入，数据从 mode 那一档的初始样子开始。 */
export interface DesignState {
  /** 和盘点清单一致，定了就不改，反馈里会带上。 */
  id: string;
  title: string;
  /** 画面上看到什么，一句话。 */
  look?: string;
  /** 演示数据的档位，默认“日常使用”。 */
  mode?: DemoMode;
  /** “设计版”页里的叠加情况。 */
  switches?: Partial<Omit<DemoSettings, "mode">>;
  /** 窗口内容的宽高，只在窄窗口等情况下才出现的状态用。 */
  size?: [width: number, height: number];
  /** 只在深色或浅色下才成立的状态用，离开后恢复。 */
  appearance?: "light" | "dark";
  /** 替主进程回应 window.tenon 的调用。 */
  main?: MainReply[];
  /** 连接前改数据。界面还没有，不能找元素。 */
  setup?(stage: Stage): void;
  /** 界面就绪后走到那个画面。抛错或等不到时算没打开。 */
  open?(stage: Stage): unknown;
}

/** 状态页里的一组，通常是一个页面。 */
export interface StateGroup {
  title: string;
  states: DesignState[];
}
