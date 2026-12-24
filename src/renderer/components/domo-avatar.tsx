// Domo 的头像。内置形象按状态有动画，上传的图片不动，用角上的点表示状态。
import type { Avatar, AvatarUpdate } from "@tenonade/protocol";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import manifest from "@/assets/domo/manifest.json";
import { backgroundOf, figureOf, MOOD_LAYERS, motionOf, originOf, phaseOf, type AvatarFigure, type AvatarMood } from "@/lib/avatar";
import { cn } from "@/lib/cn";

const files = import.meta.glob<string>("../assets/domo/*/*/*.webp", { query: "?no-inline", import: "default", eager: true });
const layerUrl = ({ category, name }: AvatarFigure, layer: string) => files[`../assets/domo/${category}/${name}/${layer}.webp`];

/** 圆角是边长的比例。 */
export const RADIUS = "26%";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)");
function watchReducedMotion(change: () => void) {
  const query = reducedMotion();
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

/** 内置形象。底色和圆角不动，身体带着眼睛动，眼睛再叠加自己的动作。 */
function Figure({ figure, color, id, mood, size }: { figure: AvatarFigure; color?: string; id: string; mood: AvatarMood; size: number }) {
  const root = useRef<HTMLSpanElement>(null);
  const shown = useRef(mood);
  const still = useSyncExternalStore(watchReducedMotion, () => reducedMotion().matches, () => true);
  const eyes = motionOf(figure, mood)?.eyes;
  useLayoutEffect(() => {
    const entered = shown.current !== mood;
    shown.current = mood;
    const motion = motionOf(figure, mood);
    if (still || !motion) return;
    const { duration } = motion;
    const body = root.current!.firstElementChild!;
    // 一出现就是出错的不晃。
    if (mood === "error") {
      const shake = entered ? body.animate(motion.body, duration) : undefined;
      return () => shake?.cancel();
    }
    const options = { duration, iterations: Infinity };
    const animations = [body.animate(motion.body, options), body.querySelector("[data-eyes]")!.animate(motion.eyes!.keyframes, options)];
    // 从页面的时间起点算，重建后接着原来的位置。
    const play = () => { for (const animation of animations) animation.startTime = -phaseOf(id) * duration; };
    play();
    // 滚出可见范围或侧栏收起时停下。窗口隐藏时浏览器自己会停。
    const observer = new IntersectionObserver((entries) => {
      if (entries.at(-1)!.isIntersecting) play();
      else for (const animation of animations) animation.pause();
    });
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      for (const animation of animations) animation.cancel();
    };
  }, [figure, id, mood, still]);
  return (
    <span
      ref={root} aria-hidden data-avatar={figure.name} data-mood={mood} className="relative block shrink-0 overflow-hidden"
      style={{ width: size, height: size, borderRadius: RADIUS, background: backgroundOf(figure, color) }}
    >
      <span className="absolute inset-0" style={{ transformOrigin: originOf(figure.pivot) }}>
        {/* 各状态的图层都先备好，换状态时不会闪一下。 */}
        {manifest.layers.map((layer) => (
          <img
            key={layer} src={layerUrl(figure, layer)} alt="" draggable={false} decoding="sync" data-eyes={eyes?.layer === layer || undefined}
            className={cn("absolute inset-0 size-full", !MOOD_LAYERS[mood].includes(layer) && "invisible")}
            style={eyes?.layer === layer ? { transformOrigin: eyes.origin } : undefined}
          />
        ))}
      </span>
    </span>
  );
}

const dots = { working: "bg-status-running", needs: "bg-status-waiting-dot", error: "bg-status-error" };

/** 上传的图片。点压在右下角，图片在点的周围空出一圈。 */
function Photo({ src, mood, size, onError }: { src: string; mood: AvatarMood; size: number; onError(): void }) {
  const dot = size * 0.25;
  const center = size - dot * 0.3;
  const hole = dot / 2 + size * 0.055;
  return (
    <span aria-hidden data-avatar="image" data-mood={mood} className="relative block shrink-0" style={{ width: size, height: size }}>
      <img
        src={src} alt="" draggable={false} decoding="sync" onError={onError} className="size-full object-cover"
        style={{ borderRadius: RADIUS, maskImage: mood === "idle" ? undefined : `radial-gradient(circle at ${center}px ${center}px, transparent ${hole}px, black ${hole + 0.5}px)` }}
      />
      {mood !== "idle" && <span className={cn("absolute rounded-full", dots[mood])} style={{ width: dot, height: dot, left: center - dot / 2, top: center - dot / 2 }} />}
    </span>
  );
}

/** 状态对读屏不可见，旁边要另外写明。 */
export function DomoAvatar({ avatar, image, id, mood, size }: {
  /** 没设时用默认形象。 */
  avatar?: Avatar | AvatarUpdate | null;
  /** 上传的图片的 data URL。没读到时显示默认形象。 */
  image?: string;
  /** 会话 ID，用来错开几个头像的动作。 */
  id: string;
  mood: AvatarMood;
  /** 边长，像素。 */
  size: number;
}) {
  const [broken, setBroken] = useState<string>();
  if (image && image !== broken) return <Photo src={image} mood={mood} size={size} onError={() => setBroken(image)} />;
  const { name, color } = avatar?.type === "builtin" ? avatar : {};
  return <Figure figure={figureOf(name)} color={color} id={id} mood={mood} size={size} />;
}
