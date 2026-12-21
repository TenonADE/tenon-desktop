// CLI 更新失败后交给 agent 的处理目标。
import type { Runtime } from "@tenonade/protocol";
import { t } from "../i18n";

/** 用 Markdown 代码块原样包住外部文本，围栏比文本里最长的反引号串更长。 */
function fenced(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
}

/** 更新失败交给 agent 的处理目标。报错原文只作为数据附上，不拼进命令。 */
export function updateFailureTask(runtime: Runtime, message: string): string {
  return [
    t("updateTask.line1", { harness: runtime.harness, id: runtime.id }),
    t("updateTask.line2"),
    "",
    t("updateTask.line3"),
    "",
    fenced(message),
  ].join("\n");
}
