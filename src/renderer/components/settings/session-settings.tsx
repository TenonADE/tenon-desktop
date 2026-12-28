// 任务设置弹窗：自动放行、委派授权（只读）、交办工具、话题换 Agent、插件绑定和附加内容明细。总管改用它自己的设置页。
import { SlidersIcon } from "@/components/ui/icons.gen";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { openSuperAgentSettings } from "@/state/actions";
import { useShell } from "@/state/shell";
import { isSuperAgent, sessionHost, useApp } from "@/state/store";
import { DelegationTools, Injections, SessionHandoff, SessionPlugins, useInjections, usePluginBindings, useUnattended } from "./session-controls";

export function SessionSettings({ sessionId }: { sessionId: string }) {
  const t = useT();
  const session = useApp((state) => state.sessions[sessionId]?.session);
  const agent = useApp((state) => isSuperAgent(state, sessionId));
  // 话题和总管在输入框用 /handoff 也会打开它。
  const wanted = useShell((state) => state.taskSettings);
  const setOpen = (taskSettings: boolean) => useShell.setState({ taskSettings });
  const open = wanted && !agent;
  const plugins = useApp((state) => sessionHost(state, sessionId)?.features.plugins);
  const [injections, setInjections] = useInjections(sessionId, open);
  const bindings = usePluginBindings(sessionId, setInjections);
  const unattended = useUnattended(sessionId);

  useEffect(() => () => { useShell.setState({ taskSettings: false }); }, []);
  // 总管转到设置页。
  useEffect(() => {
    if (!wanted || !agent) return;
    useShell.setState({ taskSettings: false });
    openSuperAgentSettings(sessionId);
  }, [wanted, agent, sessionId]);

  if (!session) return null;
  const label = t(agent ? "agent.title" : "session.title");
  return (
    <>
      <Tooltip content={label} side="bottom">
        <Button variant="ghost" size="icon" aria-label={label} onClick={() => setOpen(true)}>
          <SlidersIcon />
        </Button>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup title={t("session.title")} description={session.title || t("common.unnamedSession")}>
          <div className="flex flex-col gap-3">
            {unattended.toggle}
            <div className="flex items-center gap-2 text-ui">
              <span>{t("session.canDelegate")}</span>
              <span className="text-fg-muted">{t(session.canDelegate ? "session.canDelegateYes" : "session.canDelegateNo")}</span>
            </div>
            <DelegationTools sessionId={sessionId} injections={injections} onChanged={setInjections} />
            {session.topicOf && <SessionHandoff sessionId={sessionId} />}
            {plugins && (
              <div>
                <div className="text-ui">{t("session.plugins")}</div>
                <SessionPlugins sessionId={sessionId} bindings={bindings} />
              </div>
            )}
            <Injections value={injections} />
          </div>
        </DialogPopup>
      </Dialog>
      {unattended.intro}
    </>
  );
}
