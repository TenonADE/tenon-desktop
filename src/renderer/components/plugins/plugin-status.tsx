import type { PluginInfo } from "@tenonade/protocol";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { pluginStatusLabel } from "@/lib/plugins";

export const STATUS_TONE: Record<PluginInfo["status"], string> = {
  disabled: "",
  idle: "",
  starting: "text-status-running",
  running: "text-status-success",
  failed: "text-status-error",
};

export function PluginStatus({ status }: { status: PluginInfo["status"] }) {
  return (
    <Pill className={STATUS_TONE[status]}>
      {status === "starting" && <Spinner />}{pluginStatusLabel(status)}
    </Pill>
  );
}
