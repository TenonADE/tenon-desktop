import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";

/** 一列行，底色跟着指针滑到所在的行。行用 `data-row` 标出，位置直接写在元素上，不触发重渲染。 */
export function Glide({ children }: { children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const glide = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 用原生事件：行里的菜单对 React 来说也在这一列里面，指针移进菜单时 React 不报离开。
    const root = list.current!;
    const leave = () => { delete glide.current!.dataset.on; };
    root.addEventListener("pointerleave", leave);
    return () => root.removeEventListener("pointerleave", leave);
  }, []);
  const move = (event: PointerEvent<HTMLElement>) => {
    const row = (event.target as Element).closest("[data-row]");
    const mark = glide.current!;
    if (!row) return;
    const box = row.getBoundingClientRect();
    mark.style.transform = `translateY(${box.top - event.currentTarget.getBoundingClientRect().top}px)`;
    mark.style.height = box.height + "px";
    // 先按没有位移过渡的样式落位，再显示。
    void mark.offsetHeight;
    mark.dataset.on = "";
  };
  return (
    <div ref={list} className="relative" onPointerOver={move}>
      <div ref={glide} aria-hidden className="glide pointer-events-none absolute inset-x-0 top-0 rounded-md bg-hover" />
      {children}
    </div>
  );
}
