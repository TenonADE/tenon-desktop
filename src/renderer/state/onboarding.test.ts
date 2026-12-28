// 启动时要不要显示新手引导。
import { beforeEach, expect, it } from "vitest";
import { loadOnboarding, useOnboarding } from "./onboarding";

beforeEach(() => useOnboarding.setState({ mode: undefined }));

async function start(saved: boolean | undefined, usedBefore: boolean) {
  let onboarded = saved;
  await loadOnboarding({
    getOnboarded: async () => onboarded,
    setOnboarded: async (value) => { onboarded = value; },
  }, usedBefore);
  return { onboarded, shown: useOnboarding.getState().mode === "first" };
}

it("新用户显示引导，记为没走过", async () => {
  expect(await start(undefined, false)).toEqual({ onboarded: false, shown: true });
});

it("从旧版本升级的不显示，记为走过", async () => {
  expect(await start(undefined, true)).toEqual({ onboarded: true, shown: false });
});

it("中途退出过的下次还显示，走完的不再显示，都不看是否用过", async () => {
  expect(await start(false, true)).toEqual({ onboarded: false, shown: true });
  useOnboarding.setState({ mode: undefined });
  expect(await start(true, false)).toEqual({ onboarded: true, shown: false });
});
