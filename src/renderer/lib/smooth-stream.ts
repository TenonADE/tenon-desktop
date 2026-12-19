// 流式文本的平滑输出：按固定步长逐步露出已收到的文本，让滞后稳定在 SMOOTH_MAX_LAG_MS 左右；
// 输入速度超过 SMOOTH_FAST_CPS 时进入快档，每步直接追平；流结束时一次吐完。

export const SMOOTH_STEP_MS = 32;
export const SMOOTH_MAX_LAG_MS = 115;
export const SMOOTH_FAST_CPS = 240;

export class SmoothStream {
  /** 当前可见的字符数（UTF-16 码元）。 */
  shown = 0;
  private target = 0;
  /** 输入速度的指数平均（字/秒）。 */
  private rate = 0;
  private lastInputAt?: number;

  /** 直接显示到 length，用于历史消息。 */
  reset(length: number): void {
    this.shown = length;
    this.target = length;
    this.rate = 0;
    this.lastInputAt = undefined;
  }

  /** 收到的文本长度变化。 */
  push(length: number, now: number): void {
    if (length < this.target) {
      this.target = length;
      this.shown = Math.min(this.shown, length);
      return;
    }
    if (length === this.target) return;
    if (this.lastInputAt !== undefined) {
      const sample = ((length - this.target) * 1000) / Math.max(now - this.lastInputAt, 1);
      this.rate = this.rate === 0 ? sample : this.rate * 0.7 + sample * 0.3;
    }
    this.lastInputAt = now;
    this.target = length;
  }

  get fast(): boolean {
    return this.rate > SMOOTH_FAST_CPS;
  }

  get settled(): boolean {
    return this.shown >= this.target;
  }

  /** 推进一步，每 SMOOTH_STEP_MS 调用一次。done 表示流已结束。返回新的可见长度。 */
  tick(done = false): number {
    const backlog = this.target - this.shown;
    if (backlog <= 0) return this.shown;
    if (done || this.fast) {
      this.shown = this.target;
    } else {
      // 每步露出积压的 step/maxLag，稳态下滞后约为 maxLag。
      this.shown += Math.max(1, Math.ceil((backlog * SMOOTH_STEP_MS) / SMOOTH_MAX_LAG_MS));
    }
    return this.shown;
  }
}

/** 截取可见部分，不把代理对截成两半。 */
export function visibleText(text: string, shown: number): string {
  if (shown >= text.length) return text;
  const code = text.charCodeAt(shown - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? shown - 1 : shown);
}
