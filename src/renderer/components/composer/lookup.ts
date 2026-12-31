// 输入框里 / 命令和 @ 文件的查找，都由任务或草稿所在的电脑提供。
import { tenonCommands, type InputCommand } from "@tenonade/protocol";
import { useEffect, useMemo, useState } from "react";
import { hasMessage, t as translate, useT } from "@/i18n";
import { clientFor } from "@/state/connections";
import { canHandOff, composerHost, useApp } from "@/state/store";

export type TenonCommand = (typeof tenonCommands)[number];
export type CommandOption = InputCommand & { run?: TenonCommand };

/** 只在输入框开头、还在写命令名时算命令。再出现一个 / 就是路径。 */
export function commandAt(text: string, caret: number) {
  const token = /^\/[^\s/]*(?=\s|$)/.exec(text)?.[0];
  if (token && caret > 0 && caret <= token.length) return { start: 0, caret: token.length, query: token.slice(1, caret) };
}

/** 名字开头相符的最相关，其次名字里有，最后是说明里有。 */
export function rankCommand({ name, description }: InputCommand, query: string): number | undefined {
  const needle = query.toLowerCase();
  const text = name.toLowerCase();
  // 插件命令写作“插件:命令”，只打后半段也算开头。
  if (text.startsWith(needle) || text.includes(":" + needle)) return 0;
  if (text.includes(needle)) return 1;
  return description?.toLowerCase().includes(needle) ? 2 : undefined;
}

/** Agent 自带的常用命令换成界面语言的说明。用户自己装的技能可能重名，和不认得的一样保留原文。 */
export function describeCommand(command: InputCommand): InputCommand {
  // ACP 也可能有同名但用途不同的 /review，保留它自己的说明。
  if (command.name === "review" && command.description) return command;
  const key = `command.builtin.${command.name}`;
  return command.source === "runtime" && hasMessage(key) ? { ...command, description: translate(key) } : command;
}

const useTargetIds = () => {
  const hostId = useApp((state) => composerHost(state).id);
  const sessionId = useApp((state) => state.selectedId ?? undefined);
  // 新话题和主对话在同一个目录里工作。
  const projectId = useApp((state) => {
    const id = state.selectedId ?? state.draft.topic?.mainId;
    return id ? state.sessions[id]?.session?.projectId : state.draft.projectId ?? undefined;
  });
  const handoff = useApp((state) => sessionId ? state.handoffs[sessionId] : undefined);
  const target = useApp((state) => sessionId ? handoff ?? state.sessions[sessionId]?.session : state.draft);
  return { hostId, sessionId, projectId, runtimeId: target?.runtimeId, peerId: target?.remote?.peerId, handing: !!handoff };
};

/** 菜单打开时读取命令。没读完或读取失败时，Tenon 自己的命令仍然可用。 */
export function useCommands(open: boolean) {
  const t = useT();
  const { hostId, sessionId, projectId, runtimeId, peerId, handing } = useTargetIds();
  const running = useApp((state) => !!sessionId && state.sessions[sessionId]?.activeTurnId !== undefined);
  const switchable = useApp((state) => !!sessionId && canHandOff(state, sessionId));
  const target = useMemo(() => open ? {
    hostId, peerId, command: { ...(sessionId ? { sessionId } : { projectId }), ...((!sessionId || handing) && { runtimeId, remote: peerId ? { peerId } : undefined }) },
  } : undefined, [open, hostId, sessionId, projectId, runtimeId, peerId, handing]);
  const [result, setResult] = useState<{ target: typeof target; commands: InputCommand[]; loading?: boolean; incomplete?: boolean }>();
  useEffect(() => {
    if (!target) return;
    const abort = new AbortController();
    const client = clientFor(target.hostId);
    // 跨机读取慢时，先让项目电脑上的插件命令可选。
    if (target.peerId) void client.request({ type: "ListCommands" }, undefined, abort.signal).then(({ commands }) => {
      if (!abort.signal.aborted) setResult(current => current?.target === target ? current : { target, commands, loading: true });
    }, () => {});
    client.request({ type: "ListCommands", ...target.command }, undefined, abort.signal).then(
      ({ commands, incomplete }) => { if (!abort.signal.aborted) setResult({ target, commands, incomplete }); },
      () => { if (!abort.signal.aborted) setResult({ target, commands: [], incomplete: true }); },
    );
    return () => abort.abort();
  }, [target]);

  const ready = result?.target === target ? result : undefined;
  const available = { new: !!sessionId, handoff: switchable, stop: running };
  const own = tenonCommands.filter((name) => available[name])
    .map((name): CommandOption => ({ source: "tenon", name, run: name, description: t(`command.${name}`) }));
  const others: CommandOption[] = ready?.commands.filter((command) => command.source !== "tenon" && command.text).map(describeCommand) ?? [];
  return { commands: [...own, ...others], loading: !ready || !!ready.loading, incomplete: ready?.incomplete };
}

/** 按 @ 后面的字找文件，继续输入时取消上一次查找。已有任务查它的实际工作目录，新任务查所选项目。query 为 undefined 时不查。 */
export function useFiles(query: string | undefined) {
  const { hostId, sessionId, projectId } = useTargetIds();
  const key = JSON.stringify([hostId, sessionId, projectId]);
  const [result, setResult] = useState<{ key: string; query: string; paths: string[] }>();
  useEffect(() => {
    if (query === undefined || !projectId) return;
    const abort = new AbortController();
    const show = (paths: string[]) => { if (!abort.signal.aborted) setResult({ key, query, paths }); };
    const timer = setTimeout(() => {
      clientFor(hostId).request({ type: "SearchFiles", ...(sessionId ? { sessionId } : { projectId }), query, limit: 20 }, undefined, abort.signal)
        .then(({ paths }) => show(paths), () => show([]));
    }, 120);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, key, hostId, sessionId, projectId]);
  if (query === undefined || !projectId) return { files: [], loading: false };
  const known = result?.key === key ? result : undefined;
  if (known?.query === query) return { files: known.paths, loading: false };
  // 新结果到之前，先留下仍然相符的，菜单不闪。
  return { files: known?.paths.filter((path) => path.toLowerCase().includes(query.toLowerCase())) ?? [], loading: true };
}
