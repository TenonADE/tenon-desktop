import { useEffect, useRef, type ComponentPropsWithoutRef, type UIEvent } from "react";
import { cn } from "@/lib/cn";

type ScrollTag = "div" | "pre" | "p";

function setAttr(node: HTMLElement, name: string, on: boolean) {
  if (node.hasAttribute(name) !== on) node.toggleAttribute(name, on);
}

/** 按当前滚动位置同步溢出标记与上下渐隐状态。 */
export function syncScrollFade(node: HTMLElement) {
  const overflow = node.scrollHeight - node.clientHeight > 1;
  setAttr(node, "data-overflow", overflow);
  setAttr(node, "data-fade-top", overflow && node.scrollTop > 1);
  setAttr(node, "data-fade-bottom", overflow && node.scrollTop + node.clientHeight < node.scrollHeight - 1);
}

export type ScrollBoxProps<T extends ScrollTag = "div"> = {
  as?: T;
} & ComponentPropsWithoutRef<T>;

/** 内部滚动内容块：默认限高 240px，溢出时常显细圆角滚动条并随滚动位置渐隐上下边缘。 */
export function ScrollBox<T extends ScrollTag = "div">({ as, className, onScroll, ...props }: ScrollBoxProps<T>) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    syncScrollFade(node);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncScrollFade(node));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (ref.current) syncScrollFade(ref.current);
  });

  const handleScroll = (event: UIEvent<HTMLElement>) => {
    syncScrollFade(event.currentTarget);
    (onScroll as ((event: UIEvent<HTMLElement>) => void) | undefined)?.(event);
  };

  const Tag = (as ?? "div") as "div";
  return (
    <Tag
      {...(props as ComponentPropsWithoutRef<"div">)}
      ref={ref as React.RefObject<HTMLDivElement>}
      onScroll={handleScroll}
      className={cn("tn-scroll-box max-h-[240px]", className)}
    />
  );
}
