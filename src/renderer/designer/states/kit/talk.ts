// 造对话：一句一句往里加，不结束就停在进行中。
import type { ApprovalItem, Attachment, EndStatus, QuestionItem, Session, SessionItem, ToolItem, Turn, TurnError, UserMessageItem } from "@tenonade/protocol";
import type { MockDaemon } from "../../../lib/mock/mock-daemon";

type New<T> = T extends { id: string } ? Omit<T, "id" | "turnId" | "status"> & Partial<Pick<T, Extract<keyof T, "id" | "turnId" | "status">>> : never;
/** 省略 id、turnId 和 status 时分别取新编号、当前这一轮和 completed。 */
export type NewItem = New<SessionItem>;

export interface TalkOptions {
  /** 默认在本机。 */
  on?: MockDaemon;
  /** 默认 p-tenon。 */
  projectId?: string;
  /** 默认 rt-claude，其他电脑只有 rt-codex。 */
  runtimeId?: string;
  /** 用户的第一句话，默认和标题一样。null 表示还没说话。 */
  ask?: string | null;
  /** 会话的其他字段，例如 readOnly、archived、remote、delegatedFrom。 */
  session?: Partial<Session>;
}

export class Talk {
  turnId = "";
  constructor(readonly daemon: MockDaemon, readonly id: string) {}

  /** 用户说一句，开始新一轮。turn 补充这一轮的字段，message 补充这条消息的字段。 */
  ask(text: string, { turn, message }: { turn?: Partial<Turn>; message?: Partial<UserMessageItem> } = {}): void {
    const { daemon, id } = this;
    daemon.startRun(id);
    this.turnId = daemon.id("turn");
    daemon.append(id, { type: "TurnStarted", turn: {
      type: "Turn", id: this.turnId, runId: daemon.sessions.get(id)!.run!.id, text, config: {}, status: "running", startedAt: Date.now(), ...turn,
    } });
    this.add({ type: "userMessage", text, ...message });
  }

  /** 加任意一种条目，返回它的 id。 */
  add(item: NewItem): string {
    const id = item.id ?? this.daemon.id("item");
    this.daemon.append(this.id, { type: "ItemAdded", item: { turnId: this.turnId, status: "completed", ...item, id } as SessionItem });
    return id;
  }

  /** Agent 说一段 Markdown。 */
  say(text: string): string {
    return this.add({ type: "agentMessage", text });
  }

  /** 一个步骤，默认是跑完的命令。 */
  tool(tool: Partial<ToolItem> = {}): string {
    const { command = tool.kind && tool.kind !== "execute" ? undefined : "pnpm test" } = tool;
    return this.add({
      type: "tool", kind: "execute", title: command ?? "工具", rawInput: command ? { command } : {}, locations: [], content: [], ...(command && { command, output: "" }), ...tool,
    });
  }

  /** 停在等用户批准。tool 是要批准的步骤。 */
  approve({ tool, ...item }: Partial<ApprovalItem> & { tool?: Partial<ToolItem> } = {}): void {
    const command = tool?.command ?? (tool?.kind && tool.kind !== "execute" ? undefined : "pnpm test");
    const parentItemId = this.tool({ ...tool, ...(command && { command }), status: "pending" });
    this.wait({ type: "approval", id: this.daemon.id("ask"), turnId: this.turnId, parentItemId, status: "pending", prompt: `运行 \`${command}\``, options: ["allowOnce", "deny"], ...item });
  }

  /** 停在等用户回答，选项之外还能自己写。 */
  question(prompt: string, options: QuestionItem["options"], item: Partial<QuestionItem> = {}): void {
    const parentItemId = this.tool({ kind: "other", title: "AskUserQuestion", status: "running" });
    this.wait({ type: "question", id: this.daemon.id("ask"), turnId: this.turnId, parentItemId, status: "pending", prompt, options, multiSelect: false, allowFreeText: true, secret: false, ...item });
  }

  /** 用户处理后这一轮结束。 */
  private wait(item: ApprovalItem | QuestionItem): void {
    const { daemon, id, turnId } = this;
    void daemon.request(id, item).then(() => {
      if (daemon.sessions.get(id)?.activeTurn?.id === turnId) daemon.endTurn(id, turnId, "completed");
    });
  }

  /** 这一轮结束。失败时给原因，error 是能分类的错误。 */
  end(status: EndStatus = "completed", reason?: string, error?: TurnError): void {
    this.daemon.endTurn(this.id, this.turnId, status, reason, error);
  }

  /** 一个能打开的附件。.png 会画一张图，其余的内容是 content。content 也可以是图片的字节，见 ../../pictures.ts。 */
  file(name: string, content: string | Uint8Array<ArrayBuffer> = "演示内容\n"): Attachment {
    let bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const image = name.endsWith(".png");
    if (image && typeof content === "string") {
      const canvas = Object.assign(document.createElement("canvas"), { width: 960, height: 600 });
      const context = canvas.getContext("2d")!;
      const fill = context.createLinearGradient(0, 0, 960, 600);
      fill.addColorStop(0, "#5b8def");
      fill.addColorStop(1, "#e08f62");
      context.fillStyle = fill;
      context.fillRect(0, 0, 960, 600);
      bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]!), (char) => char.charCodeAt(0));
    }
    const attachment: Attachment = { id: crypto.randomUUID(), name, size: bytes.length, mimeType: image ? "image/png" : name.endsWith(".pdf") ? "application/pdf" : "text/plain" };
    this.daemon["files"].set(attachment.id, { bytes, received: bytes.length, attachment });
    return attachment;
  }
}

/** 建一个排在最前面的对话，返回它的 id。 */
export function talk(local: MockDaemon, title: string, fill: (talk: Talk) => void, options: TalkOptions = {}): string {
  const { on = local, projectId = "p-tenon", runtimeId = on === local ? "rt-claude" : "rt-codex", ask = title, session } = options;
  const { id } = on.createSession(projectId, runtimeId, { title, updatedAt: Date.now() });
  const it = new Talk(on, id);
  if (ask !== null) it.ask(ask);
  fill(it);
  // 只读等字段最后才加，不挡前面写内容。
  if (session) on.update(id, { ...on.sessions.get(id)!.session, ...session });
  return id;
}

