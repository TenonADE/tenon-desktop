import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useT } from "@/i18n";
import { setOverviewSpace, useShell } from "@/state/shell";
import { OverviewSections } from "./sections";

/** 正文栏的完整宽度，与 .tn-lane 一致。 */
const LANE = 792;
/** 卡片宽 264，加右边距 12。 */
const ASIDE = 276;

/** 对话和它右侧的概览卡片。放下卡片后正文栏仍有完整宽度才并排，显示或隐藏时正文不重新折行。 */
export function WithOverview({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const shown = useShell((state) => state.overviewSpace === "wide" && state.overview);
  useLayoutEffect(() => {
    const node = frame.current!;
    const measure = () => setOverviewSpace(node.clientWidth >= LANE + ASIDE ? "wide" : "narrow");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      setOverviewSpace(undefined);
    };
  }, []);
  return (
    <div
      ref={frame} className="relative flex min-h-0 flex-1 flex-col pr-(--tn-aside)"
      style={{ "--tn-aside": shown ? `${ASIDE}px` : "0px" } as CSSProperties}
    >
      {children}
      {shown && (
        <aside aria-label={t("overview.title")} className="quiet-scroll absolute top-0 right-3 max-h-[calc(100%-12px)] w-66 rounded-xl bg-popover text-[13px] text-fg-body shadow-popover">
          <OverviewSections key={sessionId} sessionId={sessionId} />
        </aside>
      )}
    </div>
  );
}
