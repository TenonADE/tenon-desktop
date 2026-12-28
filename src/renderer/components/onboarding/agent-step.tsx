// 第 1 步：识别、安装和登录这台电脑上的 Agent。
import { AgentList, RecheckButton, useLocalAgents } from "@/components/agent-setup";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { LOCAL_HOST } from "@/state/store";
import { footButton, StepFrame, type StepProps } from "./frame";

const TEXT = {
  ready: ["onboarding.agent.title", "onboarding.agent.lead"],
  install: ["onboarding.agent.installTitle", "setup.installLead"],
  login: ["onboarding.agent.loginTitle", "setup.loginLead"],
} as const;

export function AgentStep({ active, onNext }: StepProps) {
  const t = useT();
  const { main, more, stage } = useLocalAgents();
  const [title, lead] = TEXT[stage ?? "ready"];
  return (
    <StepFrame
      active={active} title={t(title)} lead={t(lead)} width="max-w-[648px]"
      action={<>
        {stage !== "ready" && <Button variant="raised" className={footButton} onClick={onNext}>{t("onboarding.skip")}</Button>}
        <Button variant="primary" className={footButton} disabled={stage !== "ready"} onClick={onNext}>{t("onboarding.next")}</Button>
      </>}
    >
      <div className="rounded-lg bg-raised px-4 shadow-card">
        <AgentList main={main} more={more} installing={t("onboarding.agent.installing")} />
      </div>
      <div className="mt-2 flex justify-end"><RecheckButton hostId={LOCAL_HOST} variant="ghost" /></div>
    </StepFrame>
  );
}
