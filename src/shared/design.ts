// 设计版专用：主进程、preload、渲染层共用的通道和类型。只在 feat/design-app 分支里，正式构建不引用。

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
}

declare global {
  interface Window {
    tenonDesign?: DesignBridge;
  }
}
