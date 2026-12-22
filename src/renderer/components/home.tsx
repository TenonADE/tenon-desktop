import { superAgent } from "@/lib/plugins";
import { useApp } from "@/state/store";
import { useT } from "@/i18n";
import { Composer } from "./composer";

function Greeting() {
  const t = useT();
  const agent = useApp((state) => !!superAgent(state.draft.plugins));
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 text-center">
      <h2 className="text-base font-semibold">{t(agent ? "app.newSuperAgent" : "app.draftTitle")}</h2>
      <p className="text-fg-muted">{t(agent ? "app.agentHint" : "app.draftHint")}</p>
    </div>
  );
}

/** 首页：没有打开任务时显示，用来开始一个新任务。 */
export function Home() {
  return (
    <>
      <Greeting />
      <Composer />
    </>
  );
}
