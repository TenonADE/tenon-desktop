// 第 1 步：识别并安装 Agent。这里先占位，只能进入下一步。
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { footButton, StepFrame, type StepProps } from "./frame";

export function AgentStep({ active, onNext }: StepProps) {
  const t = useT();
  return (
    <StepFrame
      active={active} title={t("onboarding.agent.title")} lead={t("onboarding.agent.lead")} width="max-w-[648px]"
      action={<Button variant="primary" className={footButton} onClick={onNext}>{t("onboarding.next")}</Button>}
    />
  );
}
