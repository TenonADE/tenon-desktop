import { AppShell } from "./components/app-shell";
import { ToastProvider } from "./components/ui/toast";
import { TooltipProvider } from "./components/ui/tooltip";

export function App() {
  return (
    <ToastProvider>
      <TooltipProvider delay={400}>
        <AppShell />
      </TooltipProvider>
    </ToastProvider>
  );
}
