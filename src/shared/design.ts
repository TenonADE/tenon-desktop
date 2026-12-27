// 设计版专用：主进程、preload、渲染层共用的通道和类型。只在 feat/design-app 分支里，正式构建不引用。

import type { Channels } from "./bridge";

export const DesignChannels = {
  info: "design:info",
  capture: "design:capture",
  send: "design:feedback:send",
  pending: "design:feedback:pending",
  check: "design:update:check",
  install: "design:update:install",
  progress: "design:update:progress",
  /** 主进程菜单里的“反馈”，快捷键 ⇧⌘F。 */
  openFeedback: "design:feedback:open",
  prepare: "design:state:prepare",
  hover: "design:state:hover",
  inPanel: "design:state:in-panel",
  /** 主进程菜单里的“上一个状态”“下一个状态”，参数是 -1 或 1。 */
  step: "design:state:step",
} as const;

export interface DesignInfo {
  /** 设计版的序号，从 1 开始。从源码运行时为 0。 */
  build: number;
  /** 打包时的提交，用来按行号找回代码。 */
  commit: string;
}

export interface DesignUpdate {
  build: number;
  /** 这一版改了什么。 */
  notes: string;
}

/** 红线圈到的一个界面元素。 */
export interface MarkedElement {
  /** 从里到外的代码位置，例如 components/rail.tsx:28，相对 src/renderer。 */
  sources: string[];
  tag: string;
  text: string;
}

/** 一条红线的范围，单位是窗口里的 CSS 像素。 */
export interface Mark {
  x: number;
  y: number;
  width: number;
  height: number;
  elements: MarkedElement[];
}

export interface Feedback {
  /** 时间加随机后缀，只含小写字母、数字和连字符。 */
  id: string;
  createdAt: string;
  text: string;
  marks: Mark[];
  context: {
    page: string;
    sessionTitle?: string;
    /** 打开着的弹窗、菜单的名称。 */
    overlays: string[];
    demo: DemoSettings;
    language: string;
    appearance: "light" | "dark";
    theme: string;
    size: string;
    window: { width: number; height: number };
    /** 正在看“状态”列表里的哪一个。 */
    state?: { id: string; title: string };
  };
}

/** 图片为 PNG 或 JPEG，第一张是带红线的窗口截图，后面是用户自己加的。 */
export type FeedbackImage = { type: "image/png" | "image/jpeg"; data: Uint8Array };

export type DemoMode = "fresh" | "started" | "daily" | "many";
export interface DemoSettings {
  mode: DemoMode;
  offline: boolean;
  loggedOut: boolean;
  slow: boolean;
  failing: boolean;
}

/** 怎么回应一次调用。只写 delay 时晚一点照常返回。 */
export interface Reply<Result = unknown> {
  /** 一直不返回，停在加载中。 */
  hang?: true;
  /** 毫秒。 */
  delay?: number;
  /** 失败。命令填错误码，主进程填错误说明。 */
  fail?: string;
  /** 命令失败的说明，省略时显示错误码。 */
  message?: string;
  result?: Result;
}

/** 替主进程回应 window.tenon 的一次调用，后写的优先。 */
export interface MainReply extends Reply {
  call: keyof typeof Channels;
  /** 只管第一个参数里带这些值的调用，例如 { action: "check" }。 */
  when?: Record<string, unknown>;
  /** 先推送的下载进度，只用于 updates。 */
  progress?: number;
}

/** 载入一个状态之前要主进程准备的。 */
export interface StatePreparation {
  replies: MainReply[];
  /** 窗口内容的宽高，省略时恢复原来的大小。 */
  size?: [width: number, height: number];
  /** 临时换成深色或浅色，省略时用设计师自己的。 */
  appearance?: "light" | "dark";
}

export interface DesignBridge {
  info(): Promise<DesignInfo>;
  /** 窗口当前画面，PNG。 */
  capture(): Promise<Uint8Array>;
  /** 先存在本机再上传。uploaded 为 false 时留在本机，下次启动或下次发送时补传。 */
  send(feedback: Feedback, images: FeedbackImage[]): Promise<{ uploaded: boolean }>;
  /** 还没传上去的条数。 */
  pending(): Promise<number>;
  /** 没有新版时返回 null，查不到时抛错。 */
  check(): Promise<DesignUpdate | null>;
  /** 下载并重启到上次 check 查到的版本。失败时抛错。 */
  install(progress: (percent: number) => void): Promise<void>;
  onOpenFeedback(listener: () => void): () => void;
  /** 换上这个状态要的主进程回应和窗口大小，演示的更新、后台服务和日志恢复初始。 */
  prepare(state: StatePreparation): Promise<void>;
  /** 把鼠标移到窗口里的这个位置，悬停样式和真的一样。click 为真时在那里点一下，用于脚本进不去的网页。 */
  hover(x: number, y: number, click?: boolean): Promise<void>;
  /** 在显示着的面板网页里逐个运行一段脚本，返回第一个真值。 */
  inPanel(code: string): Promise<unknown>;
  onStep(listener: (by: number) => void): () => void;
}

declare global {
  interface Window {
    tenonDesign?: DesignBridge;
  }
}
