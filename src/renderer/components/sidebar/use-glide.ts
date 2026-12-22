import { useRef, type PointerEvent } from "react";

/** 一块底色跟着指针滑到所在的行。行用 `data-row` 标出，位置直接写在元素上，不触发重渲染。 */
export function useGlide() {
  const glide = useRef<HTMLDivElement>(null);
  return {
    glide,
    handlers: {
      onPointerOver(event: PointerEvent<HTMLElement>) {
        const row = (event.target as Element).closest("[data-row]");
        const mark = glide.current!;
        if (!row) return;
        const box = row.getBoundingClientRect();
        mark.style.transform = `translateY(${box.top - event.currentTarget.getBoundingClientRect().top}px)`;
        mark.style.height = box.height + "px";
        // 先按没有位移过渡的样式落位，再显示。
        void mark.offsetHeight;
        mark.dataset.on = "";
      },
      onPointerLeave() {
        delete glide.current!.dataset.on;
      },
    },
  };
}
