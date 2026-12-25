import { useRef } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/composer/popover";
import { PlanSteps, StepIcon, usePlan } from "@/components/thread/plan-steps";
import { Pill } from "@/components/ui/pill";
import { useT } from "@/i18n";
import { headerPlan } from "@/lib/overview";
import { useSlice } from "@/state/store";

/**
 * 标题栏里名字后面的计划：做完几步、正在做哪一步，点开看全部步骤。
 * 外层容器是名字占完后剩下的宽度，放不下时先只留数字，再整个隐藏。
 * 隐藏时仍占位置，开着的弹层不会跳走。
 */
export function PlanButton({ sessionId }: { sessionId: string }) {
  const t = useT();
  const anchor = useRef<HTMLDivElement>(null);
  const plan = useSlice(sessionId, headerPlan);
  const { steps, done, end, stale } = usePlan(sessionId, plan);
  if (!plan) return null;
  const current = steps.find((step) => step.status === "running") ?? steps.find((step) => step.status !== "completed");
  const status = end ?? current?.status ?? "completed";
  const ending = stale ? t("chatLink.stale") : end ? t(end === "failed" ? "item.failed" : "status.interrupted") : !current && t("item.completed");
  const label = t("plan.progress", {
    done, total: steps.length, now: stale ? t("status.stale") : ending || `${t(`item.${status}`)} · ${current!.text}`,
  });
  return (
    <div ref={anchor} className="flex pl-2 @max-[7em]:invisible @min-[16em]:w-full @min-[34em]:w-auto @min-[34em]:flex-1 @min-[34em]:basis-[16em]">
      <Popover>
        <PopoverTrigger
          nativeButton={false} aria-label={label} title={label}
          render={<Pill className="no-drag max-w-[30em] min-w-0 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset data-[popup-open]:text-fg [&_svg]:shrink-0" />}
        >
          <StepIcon status={status} stale={stale} />
          <span className="tabular-nums">{done}/{steps.length}</span>
          <span className="truncate @max-[16em]:hidden">· {ending || current!.text}</span>
        </PopoverTrigger>
        {/* 让开副标题，从胶囊下面开始。 */}
        <PopoverPopup side="bottom" anchor={anchor} aria-label={t("plan.title")} className="mt-5 max-h-[calc(var(--available-height)-20px)] w-80 overflow-y-auto p-1.5">
          <PlanSteps sessionId={sessionId} plan={plan} />
        </PopoverPopup>
      </Popover>
    </div>
  );
}
