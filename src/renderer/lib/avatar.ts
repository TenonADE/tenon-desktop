// Domo 的内置头像：选哪个形象、什么底色、叠哪些图层、怎么动。数值都来自 ../design/domo 复制过来的清单，格式见 ../design/README.md。
import type { BuiltinIcon } from "@tenonade/protocol";
import manifest from "../assets/domo/manifest.json";
import type { RowStatus } from "./row-status";

export type AvatarMood = "idle" | "working" | "needs" | "error";
export type AvatarFigure = (typeof manifest.items)[number];

/** 各状态叠放的图层，从下到上。 */
export const MOOD_LAYERS: Record<AvatarMood, string[]> = {
  idle: ["body", "idle"],
  working: ["body", "working-eyes", "working-pupils"],
  needs: ["body", "needs"],
  error: ["body", "error"],
};

/** 由行尾的状态得出。看过的出错不再提醒，按闲置。 */
export function moodOf(status: RowStatus, unseenError: boolean): AvatarMood {
  if (status === "waiting") return "needs";
  if (status === "error") return unseenError ? "error" : "idle";
  return status === "running" || status === "background" ? "working" : "idle";
}

/** 没设或不认识的名字用第一个形象。 */
export const figureOf = (name?: string): AvatarFigure => manifest.items.find((item) => item.name === name) ?? manifest.items[0]!;

/** 随机一个内置形象，底色用它默认的。 */
export const randomAvatar = (): BuiltinIcon => ({ type: "builtin", name: manifest.items[Math.floor(Math.random() * manifest.items.length)]!.name });

/** 没设或不认识的底色用形象默认的。 */
export function backgroundOf({ background }: AvatarFigure, color = background): string {
  const colors: Record<string, { light: string; dark: string }> = manifest.backgrounds;
  const { light, dark } = Object.hasOwn(colors, color) ? colors[color]! : colors[background]!;
  return `light-dark(${light}, ${dark})`;
}

interface Motion {
  duration: number;
  body: Keyframe[];
  /** 眼睛在身体的动作上再加的动作，layer 是它的图层。 */
  eyes?: { layer: string; origin?: string; keyframes: Keyframe[] };
}

const { workMs, needsMs, errorMs, curve, scan, blink, shake } = manifest.motion;
const easing = `cubic-bezier(${curve.join(", ")})`;
const percent = (ratio: number) => `${ratio * 100}%`;
/** 清单里的坐标，用作变换的中心。 */
export const originOf = (at: number[]) => at.map(percent).join(" ");

const track = (frames: number[][], transform: (...values: number[]) => string): Keyframe[] =>
  frames.map(([offset, ...values]) => ({ offset, easing, transform: transform(...values) }));

/** 先缩放、再旋转、再平移。jump 只放大向上的位移。 */
const bodyTrack = (frames: number[][], jump = 1) => track(frames, (y = 0, degrees, scaleX, scaleY) =>
  `translateY(${percent(y < 0 ? y * jump : y)}) rotate(${degrees}deg) scale(${scaleX}, ${scaleY})`);

/** 闲置不动。 */
export function motionOf({ category, jumpScale, pupilRange, eyes }: AvatarFigure, mood: AvatarMood): Motion | undefined {
  const { work, needs } = manifest.motion[category as "geo" | "wood"];
  switch (mood) {
    case "idle": return;
    case "working": return {
      duration: workMs, body: bodyTrack(work),
      eyes: { layer: "working-pupils", keyframes: track(scan, (travel = 0) => `translateX(${percent(travel * pupilRange.x[0]!)})`) },
    };
    case "needs": return {
      duration: needsMs, body: bodyTrack(needs, jumpScale),
      eyes: { layer: "needs", origin: originOf(eyes.center), keyframes: track(blink, (scaleY) => `scaleY(${scaleY})`) },
    };
    case "error": return { duration: errorMs, body: bodyTrack(shake) };
  }
}

/** 0 到 1，由会话 ID 得出，错开几个头像的动作。 */
export const phaseOf = (id: string): number => [...id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 997, 0) / 997;
