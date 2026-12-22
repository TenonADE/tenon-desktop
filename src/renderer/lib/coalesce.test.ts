import { describe, expect, it } from "vitest";
import { coalesce } from "./coalesce";

describe("coalesce", () => {
  it("读取期间的多次变化合并成读完后的一次，不并发", async () => {
    const releases: (() => void)[] = [];
    const run = coalesce(() => new Promise<void>((resolve) => void releases.push(resolve)));
    const first = run();
    void run();
    void run();
    expect(releases).toHaveLength(1);
    releases[0]!();
    await new Promise((resolve) => setTimeout(resolve));
    expect(releases).toHaveLength(2);
    releases[1]!();
    await first;
    expect(releases).toHaveLength(2);
    void run();
    expect(releases).toHaveLength(3);
  });

  it("读取失败后下次照常读", async () => {
    let calls = 0;
    const run = coalesce(async () => { if (++calls === 1) throw new Error("x"); });
    await expect(run()).rejects.toThrow("x");
    await run();
    expect(calls).toBe(2);
  });
});
