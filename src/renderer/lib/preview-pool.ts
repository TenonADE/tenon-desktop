export const PREVIEW_LIMIT = 3;

/** 仅缩略图共享。离开视口仍保活，需要腾位置时优先淘汰已滚走的。 */
export class PreviewPool {
  private readonly active = new Map<(value: boolean) => void, boolean>();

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
    setActive(true);
  }

  release(setActive: (value: boolean) => void) {
    this.active.delete(setActive);
  }
}

export const previews = new PreviewPool();
