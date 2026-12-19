import { describe, expect, it } from "vitest";
import { SMOOTH_MAX_LAG_MS, SMOOTH_STEP_MS, SmoothStream, visibleText } from "./smooth-stream";

/** 按给定速度喂入文本并逐步推进，返回每一步的滞后（毫秒）。 */
function simulate(cps: number, durationMs: number) {
  const stream = new SmoothStream();
  const lags: number[] = [];
  for (let now = SMOOTH_STEP_MS; now <= durationMs; now += SMOOTH_STEP_MS) {
    const received = Math.floor((cps * now) / 1000);
    stream.push(received, now);
    const shown = stream.tick();
    lags.push(((received - shown) / cps) * 1000);
  }
  return { stream, lags };
}

describe("SmoothStream", () => {
  it("慢速输入时逐步露出，稳态滞后约为 SMOOTH_MAX_LAG_MS", () => {
    const { stream, lags } = simulate(120, 3000);
    expect(stream.fast).toBe(false);
    const steady = lags.slice(-20);
    expect(Math.max(...steady)).toBeLessThanOrEqual(SMOOTH_MAX_LAG_MS + SMOOTH_STEP_MS);
    expect(Math.min(...steady)).toBeGreaterThan(0);
  });

  it("每步至少露出一个字符", () => {
    const stream = new SmoothStream();
    stream.push(3, 0);
    expect(stream.tick()).toBe(1);
    expect(stream.tick()).toBe(2);
    expect(stream.tick()).toBe(3);
    expect(stream.settled).toBe(true);
  });

  it("输入超过快档阈值时每步直接追平", () => {
    const { stream, lags } = simulate(600, 1000);
    expect(stream.fast).toBe(true);
    expect(lags.at(-1)).toBe(0);
  });

  it("流结束时一次吐完", () => {
    const stream = new SmoothStream();
    stream.push(500, 0);
    stream.tick();
    expect(stream.settled).toBe(false);
    expect(stream.tick(true)).toBe(500);
  });

  it("reset 后直接显示全部", () => {
    const stream = new SmoothStream();
    stream.reset(42);
    expect(stream.shown).toBe(42);
    expect(stream.settled).toBe(true);
  });
});

describe("visibleText", () => {
  it("不把代理对截成两半", () => {
    expect(visibleText("a😀b", 2)).toBe("a");
    expect(visibleText("a😀b", 3)).toBe("a😀");
  });
});
