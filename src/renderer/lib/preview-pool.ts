import { create } from "zustand";

// 隐藏唤醒的窗口也可能获得 DOM 焦点。等主进程确认可见后，才算用户正在阅读。
export const useWindowVisible = create<boolean>(() => !globalThis.window?.tenon);
export const PREVIEW_LIMIT = 3;

/** 仅缩略图共享。离开视口仍保活，需要腾位置时优先淘汰已滚走的。 */
export class PreviewPool {
  private readonly active = new Map<(value: boolean) => void, boolean>();
  private pauses = 0;

  /** 弹窗可嵌套，关窗也可与弹窗重叠。恢复时不重建已经滚走的网页。 */
  pause() {
    if (++this.pauses === 1) {
      for (const setActive of this.active.keys()) setActive(false);
    }
    return () => {
      if (--this.pauses) return;
      for (const [setActive, visible] of this.active) {
        if (visible) setActive(true);
        else this.active.delete(setActive);
      }
    };
  }

  visible(setActive: (value: boolean) => void, visible: boolean) {
    if (!visible && !this.active.has(setActive)) return;
    this.active.delete(setActive);
    this.active.set(setActive, visible);
    if (!visible) return;
    if (this.active.size > PREVIEW_LIMIT) {
      const oldest = [...this.active].find(([, shown]) => !shown)?.[0] ?? this.active.keys().next().value!;
      this.active.delete(oldest);
      oldest(false);
    }
    if (!this.pauses) setActive(true);
  }

  release(setActive: (value: boolean) => void) {
    this.active.delete(setActive);
  }
}

export const previews = new PreviewPool();
