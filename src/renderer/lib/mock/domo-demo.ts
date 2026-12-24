// Domo 头像和短文字的演示：四种状态，几何、木头、上传的图片和没设头像的都有。
import type { AvatarUpdate } from "@tenonade/protocol";
import photo from "./domo-photo.jpg?inline";
import type { MockDaemon } from "./mock-daemon";

const AVATARS: Record<string, AvatarUpdate> = {
  "Domo 协调（唤醒）": { type: "builtin", name: "kite" },
  "Domo：准备 1.0 发布": { type: "builtin", name: "clover" },
  "Domo：官网改版": { type: "builtin", name: "mushroom", color: "violet" },
  "Domo：跟进导出功能": { type: "image", data: photo.slice(photo.indexOf(",") + 1) },
};

export function seedDomos(d: MockDaemon): void {
  const agent = (title: string, avatar: AvatarUpdate, ask: string) => {
    const { id } = d.createAgent("rt-claude", ["p-tenon"], { title });
    d.startRun(id);
    d.setAvatar(id, avatar);
    return { id, turnId: d.startTurn(id, ask, undefined, false).turn.id };
  };
  const failed = agent("Domo：跟进用户反馈", { type: "builtin", name: "bunny", color: "mint" }, "把这周的反馈归一下类");
  d.endTurn(failed.id, failed.turnId, "failed", "Weekly limit reached", { kind: "quota_exhausted" });
  // 一直在跑。
  const running = agent("Domo：核对安装包", { type: "builtin", name: "bolt", color: "yellow" }, "核对安装包签名");
  d.append(running.id, { type: "ItemAdded", item: {
    type: "agentMessage", id: d.id("msg"), turnId: running.turnId, status: "completed", text: "我先核对安装包签名，再检查自动更新能不能装上。",
  } });
  for (const { session } of [...d.sessions.values()]) {
    const avatar = session.title && AVATARS[session.title];
    if (avatar) d.setAvatar(session.id, avatar);
  }
}
