// 第 1 步：识别、安装和登录这台电脑上的 Agent。
import { AgentList, RecheckButton, useLocalAgents } from "@/components/agent-setup";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { LOCAL_HOST, useApp } from "@/state/store";
import { isWsl } from "../../../shared/bridge";
import { isUsable } from "@/lib/runtime-status";
import { footButton, StepFrame, type StepProps } from "./frame";

const TEXT = {
  ready: ["onboarding.agent.title", "onboarding.agent.lead"],
  install: ["onboarding.agent.installTitle", "setup.installLead"],
  login: ["onboarding.agent.loginTitle", "setup.loginLead"],
} as const;

export function AgentStep({ active, onNext }: StepProps) {
  const t = useT();
  const { main, more, stage } = useLocalAgents();
  const wslReady = useApp(state => Object.values(state.hosts).some(host => isWsl(host.id) && host.connection.status === "open" && host.runtimes.some(isUsable)));
  const ready = stage === "ready" || wslReady;
  const [title, lead] = TEXT[ready ? "ready" : stage ?? "ready"];
  return (
    <StepFrame
      active={active} title={t(title)} lead={t(lead)} width="max-w-[648px]"
      action={<>
        {!ready && <Button variant="raised" className={footButton} onClick={onNext}>{t("onboarding.skip")}</Button>}
        <Button variant="primary" className={footButton} disabled={!ready} onClick={onNext}>{t("onboarding.next")}</Button>
      </>}
    >
      <div className="rounded-lg bg-card px-4 shadow-card">
        <AgentList main={main} more={more} installing={t("onboarding.agent.installing")} />
      </div>
      <div className="mt-2 flex justify-end"><RecheckButton hostId={LOCAL_HOST} variant="ghost" /></div>
    </StepFrame>
  );
}
