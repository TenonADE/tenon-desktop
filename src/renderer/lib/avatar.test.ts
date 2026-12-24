import { describe, expect, it } from "vitest";
import manifest from "../assets/domo/manifest.json";
import { backgroundOf, figureOf, moodOf, motionOf, phaseOf } from "./avatar";

describe("moodOf", () => {
  it("需要处理、出错、工作中、闲置，和行尾的状态一致", () => {
    expect(moodOf("waiting", true)).toBe("needs");
    expect(moodOf("error", true)).toBe("error");
    expect((["running", "background"] as const).map((status) => moodOf(status, false))).toEqual(["working", "working"]);
    expect((["idle", "unread", "interrupted"] as const).map((status) => moodOf(status, false))).toEqual(["idle", "idle", "idle"]);
  });

  it("看过的出错按闲置", () => {
    expect(moodOf("error", false)).toBe("idle");
  });
});

describe("形象和底色", () => {
  it("没设或不认识的名字用第一个形象", () => {
    expect(figureOf("mushroom").name).toBe("mushroom");
    expect([undefined, "", "没有这个"].map((name) => figureOf(name).name)).toEqual(["peak", "peak", "peak"]);
  });

  it("没设或不认识的底色用形象默认的，浅深各一个值", () => {
    const { violet, indigo } = manifest.backgrounds;
    expect(backgroundOf(figureOf("mushroom"), "violet")).toBe(`light-dark(${violet.light}, ${violet.dark})`);
    for (const color of [undefined, "没有这个", "constructor"]) {
      expect(backgroundOf(figureOf("mushroom"), color)).toBe(`light-dark(${indigo.light}, ${indigo.dark})`);
    }
  });
});

describe("motionOf", () => {
  const offsets = (frames: Keyframe[]) => frames.map(({ offset }) => offset);

  it("闲置不动，其余按清单的时长和关键帧", () => {
    const { geo, wood, scan, blink, shake, workMs, needsMs, errorMs } = manifest.motion;
    const starts = (frames: number[][]) => frames.map(([offset]) => offset);
    expect(motionOf(figureOf("peak"), "idle")).toBeUndefined();
    for (const [name, tracks] of [["peak", geo], ["mushroom", wood]] as const) {
      const working = motionOf(figureOf(name), "working")!;
      expect(working.duration).toBe(workMs);
      expect(offsets(working.body)).toEqual(starts(tracks.work));
      expect(offsets(working.eyes!.keyframes)).toEqual(starts(scan));
      const needs = motionOf(figureOf(name), "needs")!;
      expect(needs.duration).toBe(needsMs);
      expect(offsets(needs.body)).toEqual(starts(tracks.needs));
      expect(offsets(needs.eyes!.keyframes)).toEqual(starts(blink));
    }
    const error = motionOf(figureOf("peak"), "error")!;
    expect(error.duration).toBe(errorMs);
    expect(offsets(error.body)).toEqual(starts(shake));
    expect(error.eyes).toBeUndefined();
  });

  it("位移按边长的比例，每一段都用清单的曲线", () => {
    const { body } = motionOf(figureOf("peak"), "working")!;
    expect(body[1]).toEqual({ offset: 0.095, easing: "cubic-bezier(0.37, 0, 0.25, 1)", transform: "translateY(2.6%) rotate(2.6deg) scale(1.021, 0.95)" });
  });

  it("眼珠移到各形象自己的范围，眨眼以眼睛中点为中心", () => {
    const at = (name: string) => motionOf(figureOf(name), "working")!.eyes!.keyframes[2]!.transform;
    expect([at("peak"), at("mushroom")]).toEqual(["translateX(-5.078125%)", "translateX(-2.734375%)"]);
    expect(motionOf(figureOf("peak"), "needs")!.eyes!.origin).toBe("50.68359375% 49.8046875%");
  });

  it("jumpScale 只缩小向上的位移", () => {
    const y = (name: string) => motionOf(figureOf(name), "needs")!.body.map(({ transform }) => parseFloat(String(transform).slice("translateY(".length)));
    const [full, low] = [y("peak"), y("kite")];
    expect(low[2]).toBeCloseTo(full[2]! * 0.78);
    expect(low[3]).toBe(full[3]);
  });
});

it("相位由会话 ID 得出，同一个会话不变，不同的会话错开", () => {
  const ids = ["a1", "a2", "b7", "0196f0c2-aaaa"];
  const phases = ids.map(phaseOf);
  expect(ids.map(phaseOf)).toEqual(phases);
  expect(new Set(phases).size).toBe(ids.length);
  expect(phases.every((phase) => phase >= 0 && phase < 1)).toBe(true);
});
