import { expect, it } from "vitest";
import { artifactName } from "./artifact-name";

it("标题仅作文件名，去除跨平台非法字符并保留扩展名", () => {
  expect(artifactName('周报/\\:*?"<>|\0')).toBe("周报.tenon");
  expect(artifactName("..")).toBe("artifact.tenon");
  expect(artifactName("CON")).toBe("_CON.tenon");
  const long = artifactName("周".repeat(200));
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(255);
  expect(long.endsWith(".tenon")).toBe(true);
});
