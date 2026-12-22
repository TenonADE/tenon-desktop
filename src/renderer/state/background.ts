// 本机后台服务的运行方式。由主进程保存，从源码运行时为 null，相关设置不显示。
import { create } from "zustand";
import type { BackgroundState } from "../../shared/bridge";

export const useBackground = create<{ state: BackgroundState | null }>(() => ({ state: null }));

export async function updateBackground(request: Promise<BackgroundState | null> | undefined): Promise<void> {
  useBackground.setState({ state: (await request) ?? null });
}
