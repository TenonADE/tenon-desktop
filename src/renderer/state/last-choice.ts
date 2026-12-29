// 上次发消息时用的 Agent，以及每个 Agent 上次用的模型、深度、速度和权限。只记在这台设备上，发出消息才记。
import type { RemoteTarget, Runtime, SessionConfig } from "@tenonade/protocol";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { accessProblem } from "../lib/remote";
import { isUsable } from "../lib/runtime-status";
import { completeConfig, startConfig } from "../lib/session-config";
import type { HostState } from "./store";

interface Assistant { runtimeId: string; remote?: RemoteTarget }

export const useLastChoices = create<{
  /** 每台电脑上次用的 Agent。 */
  assistants: Record<string, Assistant>;
  /** 键是 Runtime ID，里面带着所在的电脑，同一个 Agent 在不同电脑上分开记。 */
  configs: Record<string, SessionConfig>;
}>()(persist(() => ({ assistants: {}, configs: {} }), { name: "tenon:last-choices" }));

export const rememberChoice = (hostId: string, { runtimeId, remote }: { runtimeId: string; remote?: RemoteTarget | undefined }, config: SessionConfig): void => {
  useLastChoices.setState(({ assistants, configs }) => ({
    assistants: { ...assistants, [hostId]: { runtimeId, ...(remote && { remote }) } }, configs: { ...configs, [runtimeId]: config },
  }));
};

/** 上次用的 Agent 现在用不了时，用第一个可用的。 */
export function lastAssistant(host: HostState, remotes = host.features.remoteRun): Partial<Assistant> {
  const last = useLastChoices.getState().assistants[host.id];
  const usable = last?.remote
    ? remotes && host.remoteRuntimes.some(({ peerId, runtime, access, remoteExecutionEnabled }) => peerId === last.remote!.peerId &&
      runtime.id === last.runtimeId && remoteExecutionEnabled && !accessProblem(access) && isUsable(runtime))
    : host.runtimes.some((runtime) => runtime.id === last?.runtimeId && isUsable(runtime));
  if (last && usable) return last;
  const runtimeId = (host.runtimes.find(isUsable) ?? host.runtimes[0])?.id;
  return runtimeId === undefined ? {} : { runtimeId };
}

/** 这个 Agent 上次用的整套配置。没记过的项用 fallback，再没有就用它的默认模型和默认档。 */
export const lastConfig = (runtime: Runtime, fallback?: SessionConfig): SessionConfig =>
  startConfig(runtime, { ...fallback, ...useLastChoices.getState().configs[runtime.id] });

/** 只取上次的模型和选项。权限另有规则的地方用。 */
export function lastModel(runtime: Runtime): SessionConfig {
  const { permissionMode: _, planMode: _plan, ...model } = lastConfig(runtime);
  return model;
}

/** 还没选过模型的，填好上次用的。 */
export const withLastModel = (runtime: Runtime | undefined, config: SessionConfig): SessionConfig =>
  !runtime ? config : config.modelId ? completeConfig(runtime, config) : { ...config, ...lastModel(runtime) };
