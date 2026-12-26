// 设计师的反馈：先存在 userData/feedback/<id>/，再上传。没传上去的下次启动或下次发送后补传。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import type { Feedback, FeedbackImage } from "../../shared/design";

const validId = /^[a-z0-9-]{8,64}$/;
const root = () => join(app.getPath("userData"), "feedback");

function unsent(): string[] {
  if (!existsSync(root())) return [];
  return readdirSync(root()).filter((id) =>
    validId.test(id) && existsSync(join(root(), id, "feedback.json")) && !existsSync(join(root(), id, "sent")));
}

export const pendingFeedback = () => unsent().length;

/** feedback.json 最后传，云端有它就说明图片已经齐了。连不上时抛错。 */
async function upload(id: string): Promise<boolean> {
  const dir = join(root(), id);
  const { images } = JSON.parse(readFileSync(join(dir, "feedback.json"), "utf8")) as { images: string[] };
  for (const file of [...images, "feedback.json"]) {
    const { status } = await fetch(`${__DESIGN_URL__}/feedback/${id}/${file}`, {
      method: "PUT", headers: { Authorization: `Bearer ${__DESIGN_KEY__}` },
      body: readFileSync(join(dir, file)), signal: AbortSignal.timeout(60_000),
    });
    // 409 表示上次已经传过。
    if (status !== 201 && status !== 409) return false;
  }
  writeFileSync(join(dir, "sent"), "");
  return true;
}

/** 补传还没传上去的。 */
export async function flushFeedback(): Promise<void> {
  if (!__DESIGN_URL__) return;
  for (const id of unsent()) {
    try {
      await upload(id);
    } catch {
      return; // 连不上，其余的也不用试。
    }
  }
}

export async function sendFeedback(feedback: Feedback, images: FeedbackImage[]): Promise<{ uploaded: boolean }> {
  if (!validId.test(feedback.id)) throw new Error("Invalid feedback id");
  const dir = join(root(), feedback.id);
  mkdirSync(dir, { recursive: true });
  const names = images.map(({ type, data }, index) => {
    const name = `${index + 1}.${type === "image/png" ? "png" : "jpg"}`;
    writeFileSync(join(dir, name), data);
    return name;
  });
  writeFileSync(join(dir, "feedback.json"),
    JSON.stringify({ ...feedback, build: __DESIGN_BUILD__, commit: __DESIGN_COMMIT__, images: names }, null, 2));
  const uploaded = !!__DESIGN_URL__ && await upload(feedback.id).catch(() => false);
  if (uploaded) void flushFeedback();
  return { uploaded };
}
