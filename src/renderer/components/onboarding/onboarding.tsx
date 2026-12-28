// 新手引导的外壳：占满窗口，顶部是步骤和退出，下面是当前这一步。
import { CheckIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { ConnectionBanner } from "@/components/connection-banner";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { newDraft } from "@/state/actions";
import { closeOnboarding } from "@/state/onboarding";
import { LOCAL_HOST } from "@/state/store";
import { AgentStep } from "./agent-step";
import { FeaturesStep } from "./features-step";
import { TeamStep } from "./team-step";

const STEPS = ["agent", "features", "team"] as const;

export function Onboarding({ mode }: { mode: "first" | "again" }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const go = (next: number) => {
    setStep(next);
    setReached(Math.max(reached, next));
  };
  const enter = () => {
    closeOnboarding();
    newDraft();
  };
  const props = (index: number) => ({
    active: step === index, onBack: () => go(index - 1), onNext: index === STEPS.length - 1 ? enter : () => go(index + 1),
  });
  return (
    <div className="wall h-full">
      <div className="wall-joint flex h-full flex-col">
        {/* 左右等宽，步骤始终居中，左边空出 macOS 的窗口按钮。 */}
        <header className="drag wall-column grid h-13 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3">
          <ol aria-label={t("onboarding.steps")} className="col-start-2 flex rounded-full bg-field p-0.75">
            {STEPS.map((name, index) => (
              <li
                key={name} aria-current={index === step ? "step" : undefined}
                className="flex h-6.5 items-center gap-1.5 rounded-full px-3.5 text-ui font-medium whitespace-nowrap text-fg-muted aria-[current]:bg-raised aria-[current]:font-semibold aria-[current]:text-fg aria-[current]:shadow-1 dark:aria-[current]:bg-selected"
              >
                {index < step && <CheckIcon role="img" aria-label={t("onboarding.stepDone")} className="size-icon-sm" />}
                {t(`onboarding.step.${name}`)}
              </li>
            ))}
          </ol>
          <Button variant="ghost" className="no-drag justify-self-end" onClick={closeOnboarding}>{t("onboarding.exit")}</Button>
        </header>
        <main className="wall-page flex min-h-0 flex-1 flex-col">
          <ConnectionBanner hostId={LOCAL_HOST} />
          <AgentStep {...props(0)} />
          {reached >= 1 && <FeaturesStep {...props(1)} first={mode === "first"} />}
          {reached >= 2 && <TeamStep {...props(2)} />}
        </main>
      </div>
    </div>
  );
}
