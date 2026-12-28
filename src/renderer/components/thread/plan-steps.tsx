// 计划的步骤和状态，标题栏、概览和消息流共用，三处显示一致。
import type { ItemStatus, PlanItem } from "@tenonade/protocol";
import { CheckCircleIcon, CircleIcon, ClockCounterClockwiseIcon, ProhibitIcon, RadioButtonIcon, XCircleIcon } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { settleSteps } from "@/lib/overview";
import { sessionLive, useApp, useSlice } from "@/state/store";

const STEP_ICON: Record<ItemStatus, ReactNode> = {
  pending: <CircleIcon className="text-fg-disabled" />,
  running: <RadioButtonIcon className="text-link" />,
  completed: <CheckCircleIcon className="text-status-success" />,
  failed: <XCircleIcon className="text-status-error" />,
  cancelled: <ProhibitIcon className="text-fg-subtle" />,
};

/** 计划的各步、做完几步和所在一轮的结果。stale 是断线时还没结束，只知道上次同步时的状态。 */
export function usePlan(sessionId: string, plan: PlanItem | undefined) {
  const end = useSlice(sessionId, (slice) => plan && slice.turnEnds[plan.turnId]?.status);
  const live = useApp((state) => sessionLive(state, sessionId));
  const steps = settleSteps(plan?.steps ?? [], end);
  return { steps, end, stale: !live && !end, done: steps.filter((step) => step.status === "completed").length };
}

export const StepIcon = ({ status, stale }: { status: ItemStatus; stale: boolean }) =>
  stale && status === "running" ? <ClockCounterClockwiseIcon className="text-fg-muted" /> : STEP_ICON[status];

/** 每步默认占一行，放不下时截断。wrap 用在消息流里，长的步骤折行。 */
export function PlanSteps({ sessionId, plan, wrap }: { sessionId: string; plan: PlanItem; wrap?: boolean }) {
  const t = useT();
  const { steps, stale } = usePlan(sessionId, plan);
  return (
    <ol className={cn("text-ui text-fg-body", wrap && "space-y-1")}>
      {steps.map((step, at) => (
        <li
          key={at} title={wrap ? undefined : step.text}
          className={cn("flex gap-2 [&>svg]:size-icon [&>svg]:shrink-0", wrap ? "[&>svg]:mt-[calc((1lh-var(--tn-size-icon))/2)]" : "h-row items-center px-2")}
        >
          <StepIcon status={step.status} stale={stale} />
          <span className="sr-only">{t(stale && step.status === "running" ? "status.stale" : `item.${step.status}`)}</span>
          <span className={cn(!wrap && "truncate", step.status === "running" ? "text-fg" : step.status !== "pending" && "text-fg-muted")}>{step.text}</span>
        </li>
      ))}
    </ol>
  );
}
