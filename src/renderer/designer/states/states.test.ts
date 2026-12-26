import { expect, test } from "vitest";
import { STATE_GROUPS } from ".";

test("状态的 id 不重复，前缀和区域对得上", () => {
  const ids = STATE_GROUPS.flatMap(({ states }) => states.map(({ id }) => id));
  expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([]);
  expect(ids.filter((id) => !/^(thread|input|side|panel|settings)-[a-z0-9-]+$/.test(id))).toEqual([]);
});
