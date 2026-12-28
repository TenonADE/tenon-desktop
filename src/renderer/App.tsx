import { useEffect } from "react";
import { useNeeds } from "./components/sidebar/needs-you";
import { useSidebarTasks } from "./components/sidebar/use-tasks";
import { useOnboarding } from "./state/onboarding";
import { useShell } from "./state/shell";
import { AppShell } from "./components/app-shell";
import { Onboarding } from "./components/onboarding/onboarding";
import { ToastProvider } from "./components/ui/toast";
import { TooltipProvider } from "./components/ui/tooltip";

/** 与侧栏一样按行计数，Domo 自身的待办只显示在它自己那行。 */
function DockBadge() {
  const { rows } = useNeeds();
  const { agents } = useSidebarTasks();
  const count = rows.filter(row => row.native || !agents.some(agent => agent.id === row.id)).length;
  useEffect(() => {
    window.tenon?.setBadge(count);
  }, [count]);
  useEffect(() => () => window.tenon?.setBadge(null), []);
  return null;
}

export function App() {
  const notifications = useShell(state => state.notifications);
  const mode = useOnboarding(state => state.mode);
  return (
    <ToastProvider>
      <TooltipProvider delay={500}>
        {notifications && <DockBadge />}
        {/* 引导占满窗口，主界面不挂载，它的快捷键也就不生效。 */}
        {mode ? <Onboarding mode={mode} /> : <AppShell />}
      </TooltipProvider>
    </ToastProvider>
  );
}
