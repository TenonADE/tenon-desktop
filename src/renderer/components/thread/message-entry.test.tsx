import type { Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { MessageEntry, ReturnToMessage } from "./message-entry";
import { ThreadRow } from "./registry";
import { expandForMatch } from "./thread";

vi.mock("@/theme", () => ({}));

// 静态渲染没有浏览器事件，保存按钮收到的动作，重建消息时仍按 ID 读展开状态。
const opened = new Map<string, boolean>();
let toggle: () => void;
let copy: string;
vi.mock("./scope", async load => ({
  ...await load<typeof import("./scope")>(),
  useExpanded: (id: string) => [opened.get(`s/${id}`) ?? false, (open: boolean) => opened.set(`s/${id}`, open)],
  setExpanded: (sessionId: string, id: string, open: boolean) => {
    opened.set(`${sessionId}/${id}`, open);
  },
}));
vi.mock("./brief", async load => {
  const brief = await load<typeof import("./brief")>();
  return { ...brief, TextToggle: (props: React.ComponentProps<typeof brief.TextToggle>) => {
    toggle = props.onClick;
    return <brief.TextToggle {...props} />;
  } };
});
vi.mock("./sections", async load => {
  const sections = await load<typeof import("./sections")>();
  return { ...sections, CopyButton: (props: React.ComponentProps<typeof sections.CopyButton>) => {
    copy = props.text;
    return <sections.CopyButton {...props} />;
  } };
});

const initial = useApp.getInitialState().sessions;
const parent: Session = { type: "Session", id: "p", title: "准备发布", projectId: "project", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} };
const item: UserMessageItem = { type: "userMessage", id: "u", turnId: "t", status: "completed", text: "第一行 @编辑\n" + "内容\n".repeat(50) + "末尾 @校对" };
const back = vi.fn<(id: string) => void>();
const render = (patch: Partial<UserMessageItem>) => renderToStaticMarkup(
  <ReturnToMessage value={back}><MessageEntry sessionId="s" item={{ ...item, ...patch }} /></ReturnToMessage>,
);

beforeEach(() => {
  useApp.getInitialState().sessions = { s: emptySlice("s"), p: { ...emptySlice("p"), session: parent } };
  copy = "";
});
afterEach(() => {
  useApp.getInitialState().sessions = initial;
  opened.clear();
  back.mockClear();
});

it("本机和跨机对话只在原文中出现一次，按发送时的标题跳转，保留搭档和复制原文", () => {
  const text = "让 @编辑 对照 @准备发布 和 @Tenon 产品功能展示，@其他 不处理";
  const html = render({
    text, references: ["p"], referenceTitles: { p: "准备发布" },
    remoteReferences: [{ peerId: "peer", sessionId: "r", title: "Tenon 产品功能展示" }],
    partners: [{ id: "edit", name: "编辑" }],
  });
  expect(html.replace(/<[^>]*>/g, "")).toBe(text);
  expect(html).toMatch(/data-message-text.*data-partner.*@编辑.*text-link[^>]*>@准备发布<.*text-link[^>]*>@Tenon 产品功能展示</);
  expect(copy).toBe(text);
});

it("改名后仍高亮发送时的标题，手打的新标题保持原文", () => {
  const text = "把 @标题 A 改成 @准备发布";
  const html = render({ text, references: ["p"], referenceTitles: { p: "标题 A" } });
  expect(html).toMatch(/把 <span data-reference="2"[^>]*>@标题 A<\/span> 改成 @准备发布<\/span>/);
  expect(html.replace(/<[^>]*>/g, "")).toBe(text);
  expect(copy).toBe(text);
});

it("找不到唯一位置的引用留在正文后，不能给同名或手打的词绑定错误的对话", () => {
  const text = "参考 @准备发布 和 @准备发布，邮件 test@发布";
  const html = render({
    text, references: ["p"], referenceTitles: { p: "准备发布" },
    remoteReferences: [{ peerId: "peer", sessionId: "r", title: "发布" }],
  });
  expect(html).toContain(text + "</span>");
  expect(html).toMatch(/邮件 test@发布.*@准备发布.*@发布 · 另一台电脑/);
});

it.each([false, true])("只收正文，展开后重建仍展开，收起时回到原消息（来源卡 %s）", card => {
  const show = () => render({
    replyFrom: card ? "p" : undefined,
    references: ["p"], referenceTitles: { p: "准备发布" }, remoteReferences: [{ peerId: "peer", sessionId: "remote", title: "远端引用" }],
    attachments: [{ id: "a", name: "说明.txt", mimeType: "text/plain", size: 6 }],
    startedAt: 1000, partners: [{ id: "edit", name: "编辑" }, { id: "review", name: "校对" }],
  });
  const html = show();
  expect(html.includes("bg-mine")).toBe(!card);
  expect(html).toMatch(/说明.txt.*data-folded="u\/text".*tn-clamp.*@准备发布.*@远端引用/s);
  expect(html).toMatch(/展开全部.*@编辑.*@校对.*<time/s);
  expect(copy).toBe(item.text);
  toggle();
  expect(back).not.toHaveBeenCalled();
  const expanded = show();
  expect(expanded).not.toContain("tn-clamp");
  expect(expanded).toMatch(/aria-expanded="true".*收起/);
  expect(expanded.match(/data-partner/g)).toHaveLength(2);
  expect(copy).toBe(item.text);
  toggle();
  expect(back).toHaveBeenCalledWith("u");
  expect(show()).toContain("tn-clamp");
});

it("气泡和来源卡按各自宽度估行，16 行不折叠，保留空行", () => {
  const text = "字".repeat(600);
  expect(render({ text })).toContain("展开全部");
  expect(render({ text, replyFrom: "p" })).not.toContain("展开全部");
  for (const origin of [undefined, { kind: "plugin", pluginId: "test" }] as const) {
    expect(render({ text: "行\n".repeat(16), origin })).not.toMatch(/展开全部|tn-clamp/);
    expect(render({ text: "首行" + "\n".repeat(16) + "末行", origin })).toContain("展开全部");
  }
});

it.each([{ replyFrom: "p" }, { origin: { kind: "session" as const, sessionId: "p" } }])("来源图标、标题和箭头同属一个按钮，正文在外面", source => {
  expect(render({ ...source, text: "正文" })).toMatch(/<button type="button"[^>]*>.*<svg.*来自“准备发布”.*<svg.*<\/button>.*正文/);
});

it("跨机委派还没连上来源电脑时仍可点整行去连接", () => {
  useApp.getInitialState().sessions.s = {
    ...emptySlice("s"), items: [item],
    session: { ...parent, id: "s", delegatedFrom: { sessionId: "remote", delegationId: "d", peerId: "peer", deviceId: "MacBook" } },
  };
  expect(render({ text: "正文" })).toMatch(/<button type="button"[^>]*>.*<svg.*来自 MacBook 的委派，点击回到发起的对话.*<svg.*<\/button>.*正文/);
});

it("插入消息找不到发送对话时，来源行没有打开按钮和箭头，卡外仍保留复制按钮", () => {
  const missing = renderToStaticMarkup(
    <ThreadRow sessionId="s" item={{ ...item, text: "正文", origin: { kind: "session", sessionId: "unknown" } }} last />,
  );
  const [card, meta] = missing.split('<div class="tn-message-meta');
  expect(card).toContain("来自其他对话");
  expect(card).not.toContain("<button");
  expect(card!.match(/<svg/g)).toHaveLength(1);
  expect(meta).toContain('aria-label="复制"');
});

it("来源卡的复制按钮和时间放在 .tn-card 外部下方靠左，无正文/无时间时按需隐藏", () => {
  const at = new Date(2026, 0, 1, 14, 21).getTime();
  // 长来源卡折叠行不再重复放复制按钮，只在卡外 meta 行放一次复制按钮和时间。
  const longCard = renderToStaticMarkup(
    <ThreadRow sessionId="s" item={{ ...item, replyFrom: "p", startedAt: at }} last />,
  );
  const [cardHtml, metaHtml] = longCard.split('<div class="tn-message-meta');
  expect(cardHtml).toContain("tn-card");
  expect(cardHtml).not.toContain("<time");
  expect(cardHtml).not.toContain('aria-label="复制"');
  expect(metaHtml).toMatch(/aria-label="复制".*<time[^>]*>14:21<\/time>/s);
  expect(longCard.match(/aria-label="复制"/g)).toHaveLength(1);

  // 短来源卡也显示卡外复制与时间。
  const shortCard = renderToStaticMarkup(
    <ThreadRow sessionId="s" item={{ ...item, text: "短消息", origin: { kind: "plugin", pluginId: "domo" }, startedAt: at }} last />,
  );
  const [shortBody, shortMeta] = shortCard.split('<div class="tn-message-meta');
  expect(shortBody).not.toContain("<time");
  expect(shortBody).not.toContain('aria-label="复制"');
  expect(shortMeta).toMatch(/aria-label="复制".*14:21/s);

  // 无正文只显示时间，无时间只显示复制，都无时不渲染 meta 行。
  const timeOnly = renderToStaticMarkup(
    <ThreadRow sessionId="s" item={{ ...item, text: "", replyFrom: "p", startedAt: at }} last />,
  );
  expect(timeOnly).toContain("tn-message-meta");
  expect(timeOnly).not.toContain('aria-label="复制"');
  expect(timeOnly).toContain("14:21");

  const emptyMeta = renderToStaticMarkup(
    <ThreadRow sessionId="s" item={{ ...item, text: "", replyFrom: "p" }} last />,
  );
  expect(emptyMeta).not.toContain("tn-message-meta");
});

it("搜索命中预览以下的文字才展开，命中可见部分保留收起状态", () => {
  const folded = { dataset: { folded: "u/text" }, getBoundingClientRect: () => ({ bottom: 200 }) };
  const hit = (bottom: number) => ({
    startContainer: { parentElement: { closest: () => folded } }, getBoundingClientRect: () => ({ bottom }),
  }) as unknown as Range;
  expect(expandForMatch("s", {} as Element, hit(60))).toBe(false);
  expect(render({})).toContain("tn-clamp");
  expect(expandForMatch("s", {} as Element, hit(900))).toBe(true);
  expect(render({})).not.toContain("tn-clamp");
});

it("正文里的产物、笔记和待办各显示一次，保留原始标题和复制内容", () => {
  const text = "请 @编辑 对照 @首页、@需求 与 @验收，参考 @对话";
  const html = render({
    text, partners: [{ id: "p", name: "编辑" }], references: ["p"], referenceTitles: { p: "对话" },
    resourceReferences: [
      { pluginId: "workbench", kind: "artifact", id: "n", title: "需求" },
      { pluginId: "workbench", kind: "todo", id: "t", title: "验收" },
      { pluginId: "workbench", kind: "artifact", id: "a", title: "首页" },
    ],
  });
  expect(html.replace(/<[^>]*>/g, "")).toBe(text);
  expect(html.match(/data-reference=/g)).toHaveLength(4);
  expect(copy).toBe(text);
});

it("同名工作台入口标出类型，聊笔记的独立卡片不吸附到手打的同名文字", () => {
  const text = "对照 @首页 和 @首页";
  const html = render({ text, resourceReferences: [
    { pluginId: "workbench", kind: "artifact", id: "n", title: "首页" },
    { pluginId: "workbench", kind: "todo", id: "t", title: "首页" },
  ] });
  expect(html).toMatch(/对照 @首页 和 @首页.*产物 · @首页.*待办 · @首页/);
  const card = render({ text: "请打开 @首页", resourceReferences: [
    { pluginId: "workbench", kind: "artifact", id: "n", title: "首页", card: true },
  ] });
  expect(card).not.toContain("data-reference=");
  expect(card).toMatch(/<button[^>]*>.*首页.*产物.*<\/button>.*请打开 @首页/);
  const linked = render({ text: "参考 @首页", references: ["p"], referenceTitles: { p: "首页" },
    resourceReferences: [{ pluginId: "workbench", kind: "artifact", id: "n", title: "首页", card: true }] });
  expect(linked).toMatch(/参考 <span data-reference="3"[^>]*>@首页<\/span>/);
});

it("正文外的产物保留独立入口", () => {
  const html = render({ text: "请打开", resourceReferences: [{ pluginId: "workbench", kind: "artifact", id: "a", title: "首页" }] });
  expect(html).toMatch(/<button[^>]*>[^]*@首页<\/button>/);
});
