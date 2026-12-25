import type { PluginInfo } from "@tenonade/protocol";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { pluginStatusLabel } from "@/lib/plugins";

export const STATUS_TONE: Record<PluginInfo["status"], string> = {
  disabled: "",
  idle: "",
  starting: "text-status-running",
  running: "text-status-success",
  failed: "text-status-error",
};

export function PluginStatus({ status, className }: { status: PluginInfo["status"]; className?: string }) {
  return (
    <Pill className={cn(STATUS_TONE[status], className)}>
      {status === "starting" && <Spinner />}{pluginStatusLabel(status)}
    </Pill>
  );
}
