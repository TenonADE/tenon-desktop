// 看某个状态时底部的浮条。放在浏览器的最上层，弹窗打开时也点得到；点它不动焦点，App 收不到这些点击，不会当成“点了外面”。
import { CaretLeftIcon, CaretRightIcon, ListIcon, MinusIcon, WarningIcon, XIcon, type Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { cn } from "../../../lib/cn";
import { shortcut } from "../../../lib/shortcuts";
import { allStates, currentState, leaveState, stepState, useRun } from "./run";
import { ownStorage } from "./storage";

const KEY = "tenon:design:bar";
/** 拖动超过这么多像素才算拖。 */
const SLOP = 4;

/** 位置是占剩余空间的比例，窗口变小也不会跑到外面。默认在底部偏右，那里通常空着。small 是收成一个点。 */
interface Place { x: number; y: number; small: boolean }
const read = (): Place => ({ x: 0.7, y: 1, small: false, ...JSON.parse(ownStorage().getItem(KEY) ?? "{}") as Partial<Place> });

let box: HTMLElement | undefined;

function moveBox({ x, y }: Place): void {
  box!.style.left = `${x * (innerWidth - box!.offsetWidth)}px`;
  box!.style.top = `${y * (innerHeight - box!.offsetHeight)}px`;
}

/** 截反馈图时藏起来，等画面更新。 */
export async function showBar(shown: boolean): Promise<void> {
  if (!box) return;
  box.style.visibility = shown ? "" : "hidden";
  for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
}

const ACTIONS: Record<string, () => void> = {
  previous: () => stepState(-1),
  next: () => stepState(1),
  list: () => void leaveState(true),
  leave: () => void leaveState(),
};

function Action({ name, label, icon: Icon }: { name: string; label: string; icon: Icon }) {
  return (
    <button type="button" tabIndex={-1} data-do={name} aria-label={label} title={label} className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-white/20">
      <Icon className="size-3" />
    </button>
  );
}

function Bar({ host }: { host: HTMLElement }) {
  const [place, setPlace] = useState(read);
  const { status } = useRun();
  const [states] = useState(allStates);
  const state = currentState()!;

  // 名称的长短不同，每次重画都重新放。
  useLayoutEffect(() => {
    const move = () => moveBox(place);
    move();
    window.addEventListener("resize", move);
    return () => window.removeEventListener("resize", move);
  });

  useEffect(() => {
    ownStorage().setItem(KEY, JSON.stringify(place));
  }, [place]);

  useEffect(() => {
    let from: { x: number; y: number; left: number; top: number } | undefined;
    let moved = false;
    const onEvent = (event: MouseEvent) => {
      const { type, clientX, clientY } = event;
      const inside = event.target instanceof Element && host.contains(event.target);
      if (!inside && !from) return;
      // window 的捕获阶段最早，拦在这里 App 就收不到。不让按下时换焦点。
      event.stopImmediatePropagation();
      if (type === "mousedown") event.preventDefault();
      if (type === "pointerdown") {
        from = { x: clientX, y: clientY, left: host.offsetLeft, top: host.offsetTop };
        moved = false;
      } else if (type === "pointermove" && from) {
        moved ||= Math.hypot(clientX - from.x, clientY - from.y) > SLOP;
        const at = (start: number, by: number, room: number) => Math.min(1, Math.max(0, (start + by) / room));
        if (moved) setPlace((old) => ({
          ...old, x: at(from!.left, clientX - from!.x, innerWidth - host.offsetWidth), y: at(from!.top, clientY - from!.y, innerHeight - host.offsetHeight),
        }));
      } else if (type === "pointerup" || type === "pointercancel") from = undefined;
      else if (type === "click" && !moved) {
        const name = (event.target as Element).closest<HTMLElement>("[data-do]")?.dataset.do;
        if (name === "fold") setPlace((old) => ({ ...old, small: !old.small }));
        else if (name) ACTIONS[name]!();
      }
    };
    const types = ["pointerdown", "mousedown", "pointermove", "pointerup", "pointercancel", "mouseup", "click", "contextmenu"] as const;
    for (const name of types) window.addEventListener(name, onEvent as EventListener, true);
    return () => { for (const name of types) window.removeEventListener(name, onEvent as EventListener, true); };
  }, [host]);

  const failed = status === "failed";
  if (place.small) {
    return (
      <button type="button" tabIndex={-1} data-do="fold" aria-label="展开状态浮条" title={state.title} className="grid size-5 place-items-center">
        <span className={cn("size-2 rounded-full", failed ? "bg-status-error" : "bg-fg-tooltip")} />
      </button>
    );
  }
  return (
    <div className="flex h-6 items-center gap-0.5 px-1 text-meta whitespace-nowrap">
      <Action name="previous" label={`上一个 ${shortcut("⌥←")}`} icon={CaretLeftIcon} />
      <span title={[state.title, state.look].filter(Boolean).join("\n")} className="max-w-44 truncate px-1">{state.title}</span>
      <span className="opacity-60">{states.indexOf(state) + 1}/{states.length}</span>
      {failed && <span role="status" className="flex items-center gap-1 px-1 font-medium"><WarningIcon weight="fill" className="size-3" />没能打开这个画面</span>}
      <Action name="next" label={`下一个 ${shortcut("⌥→")}`} icon={CaretRightIcon} />
      <Action name="list" label="状态列表" icon={ListIcon} />
      <Action name="fold" label="收起" icon={MinusIcon} />
      <Action name="leave" label="退出" icon={XIcon} />
    </div>
  );
}

export function mountBar(): void {
  box = document.createElement("div");
  box.dataset.designBar = "";
  box.popover = "manual";
  box.className = "no-drag m-0 cursor-default rounded-full font-sans antialiased border-0 bg-tooltip p-0 text-fg-tooltip shadow-2 select-none";
  // 浏览器给 popover 的默认位置是四边贴齐。
  box.style.inset = "auto";
  // 不放进 body，等界面文字时才不会把浮条上的标题当成画面里的。
  document.documentElement.append(box);
  box.showPopover();
  createRoot(box).render(<Bar host={box} />);
}
