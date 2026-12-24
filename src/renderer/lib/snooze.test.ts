import { describe, expect, it } from "vitest";
import { shortAgo } from "./ago";
import { inputTime, snoozeChoices, whenText } from "./snooze";

/** 2026-08-05 是周三。 */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 7, day, hour, minute).getTime();

describe("snoozeChoices", () => {
  const choices = (now: number) => snoozeChoices(now).map((choice) => [choice.label, choice.at]);

  it("1 小时后、今晚、明天早上和下周一", () => {
    expect(choices(at(5, 15, 30))).toEqual([
      ["snooze.hour", at(5, 16, 30)], ["snooze.tonight", at(5, 20)], ["snooze.tomorrow", at(6, 9)], ["snooze.monday", at(10, 9)],
    ]);
  });

  it("过了晚上八点不列今晚；周一当天指下一个周一", () => {
    expect(choices(at(5, 20)).map(([label]) => label)).not.toContain("snooze.tonight");
    expect(choices(at(10, 8)).at(-1)).toEqual(["snooze.monday", at(17, 9)]);
    expect(choices(at(9, 8)).at(-1)).toEqual(["snooze.monday", at(10, 9)]);
  });
});

describe("时间显示", () => {
  it("当天只写时间，明天和一周内写哪天，更远写日期", () => {
    const now = at(5, 15);
    expect([at(5, 20), at(6, 9), at(10, 9), at(20, 9)].map((time) => whenText(time, now))).toEqual(["20:00", "明天 09:00", "周一 09:00", "8月20日 09:00"]);
  });

  it("输入框的值按本机时区", () => {
    expect(inputTime(at(5, 9, 5))).toBe("2026-08-05T09:05");
    expect(new Date(inputTime(at(5, 9, 5))).getTime()).toBe(at(5, 9, 5));
  });

  it("行尾的相对时间取最短写法", () => {
    const ago = (minutes: number) => shortAgo(0, minutes * 60_000);
    expect([0, 5, 59, 60, 1439, 1440, 4320].map(ago)).toEqual(["1m", "5m", "59m", "1h", "23h", "1d", "3d"]);
  });
});
