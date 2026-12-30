// 总管话题的演示：一个总管带着三项还没开始的提议，和几个进度各不相同的话题。
import type { QuestionBatchItem, SessionItem } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

const question = (text: string, title: string, ...options: [label: string, description: string][]) =>
  ({ question: text, title, options: options.map(([label, description]) => ({ label, description })) }) as QuestionBatchItem["questions"][number];

/** 话题里分两批提的问题，每题第一个选项是推荐。 */
export const exportQuestions: QuestionBatchItem["questions"] = [
  question("首版支持哪种格式？", "格式", ["CSV", "Excel 能直接打开，改动最小"], ["JSON", "方便程序读取，普通用户打不开"], ["两种都做", "都能照顾到，测试多一倍"]),
  question("数据很多时怎么导出？", "数据多时", ["后台生成，好了通知", "页面不会卡住，要多做一个通知"], ["当场下载", "做起来简单，超过 5 万行会超时"]),
  question("谁可以导出？", "谁能导出", ["只限管理员", "先收紧，以后容易放开"], ["所有成员", "不用申请，客户手机号也会被带出去"]),
];
export const fileQuestions: QuestionBatchItem["questions"] = [
  question("导出的文件保留多久？", "保留多久", ["7 天", "够补下载，也不会一直占空间"], ["30 天", "方便月底对账，占用约多 4 倍"]),
  question("手机号要不要遮住中间几位？", "手机号", ["遮住", "文件外传时风险小"], ["完整显示", "方便直接联系客户"]),
];

export function seedTopics(d: MockDaemon, deviceId: string): void {
  const main = d.createAgent("rt-claude", ["p-tenon", "p-site"], { title: "Domo：官网改版", config: { modelId: "opus", permissionMode: "auto" } }).id;
  d.startRun(main);
  const turn = (sessionId: string, text: string, reply: string, extra: (turnId: string) => void = () => {}) => {
    const { id } = d.startTurn(sessionId, text, undefined, false).turn;
    d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: id, status: "completed", text: reply } });
    extra(id);
    d.endTurn(sessionId, id, "completed");
  };
  const topic = (title: string) => d.openTopic({ sessionId: main, title }).id;

  turn(main, "官网这个月要改版，先把要做的事理一遍", "改版分三块：内容、视觉和上线。内容和视觉已经可以派活，上线方式要先聊清楚。");
  const naming = topic("栏目命名");
  turn(naming, "栏目名用中文还是英文？", "建议用中文，和正文一致。");
  d.update(naming, { ...d.sessions.get(naming)!.session, archived: true });
  for (const [title, ask, reply] of [
    ["埋点口径", "下载量怎么算才准？", "按安装包首次启动计，下载次数只作参考。"],
    ["图标风格", "图标用线性还是面性？", "小尺寸用线性更清楚，首屏的大图标用面性。"],
  ] as const) turn(topic(title), ask, reply);

  const shots = topic("截图放哪些");
  turn(shots, "首页放几张截图？", "三张：对话、改动和手机端。");
  // 话题里 @ 搭档派出的两件活，都做完了。
  const lookup = d.partners.find(({ name }) => name === "查资料")!;
  const partner = { id: lookup.id, name: lookup.name };
  const asked = d.startTurn(shots, "让 @查资料 看看同类产品的首页放了哪些截图，再决定", undefined, false, undefined, undefined, undefined, undefined, undefined, [partner]).turn.id;
  for (const [id, title, task, result] of [
    ["dl-shots", "同类产品的首页截图", "看五个同类产品的首页，各放了几张截图，分别是什么。", "多数放三到四张，第一张都是主界面。"],
    ["dl-size", "首页截图的加载速度", "查首屏图片多大时加载会明显变慢，给出建议上限。", "单张 300 KB 以内没有感觉，超过 1 MB 明显变慢。"],
  ] as const) {
    const child = d.createSession("p-site", lookup.runtimeId, { title, config: lookup.config, canDelegate: false, partner, delegatedFrom: { sessionId: shots, delegationId: id } }).id;
    turn(child, task, result);
    d.append(shots, { type: "ItemAdded", item: {
      type: "delegation", id: d.id("work"), turnId: asked, status: "completed", task, notification: "steer",
      delegation: {
        type: "Delegation", id, rootSessionId: shots, parentSessionId: shots, childSessionId: child, depth: 1, deviceId,
        runtimeId: lookup.runtimeId, projectId: "p-site", state: "completed", revision: 1, partner,
      },
      receipt: { turnId: asked, revision: 1, status: "completed", text: result, deliveredToTurnId: asked },
    } });
  }
  d.append(shots, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: asked, status: "completed", text: "建议放三张，第一张用主界面，每张压到 300 KB 以内。" } });
  d.endTurn(shots, asked, "completed");

  const flow = topic("发版流程");
  turn(flow, "官网和安装包要不要一起发？", "建议分开发，官网可以随时撤回，安装包不行。");
  turn(flow, "那就分开发，先交回", "已经交给主对话。", (id) => {
    d.submitTopic(flow, id, { conclusion: "官网和安装包分开发，官网先上线。", evidence: ["官网支持一键回滚，安装包发出后不能撤回。"], tasks: [{ title: "灰度比例还没定", request: "灰度比例还没定" }] });
  });
  turn(flow, "灰度先放 5%，再交回一次", "补上了灰度比例，重新交给主对话。", (id) => {
    d.submitTopic(flow, id, { conclusion: "官网和安装包分开发，官网先上线，观察一天。\n安装包先放 5% 用户，没有新增崩溃再全量。", evidence: ["过去三次发布的崩溃都在首日出现。"], tasks: [{ title: "回滚由谁拍板", request: "回滚由谁拍板" }] });
  });

  const structure = topic("官网首页要不要保留现在的长页面结构，还是拆成几个独立页面");
  turn(structure, "首页现在太长了，怎么拆？", "可以拆成产品、下载和文档三页，首页只留一屏介绍。");
  const { run } = d.sessions.get(structure)!;
  d.append(structure, { type: "UsageUpdated", runId: run!.id, inputTokens: 168_000, outputTokens: 9_000, contextUsedTokens: 168_000, contextLimitTokens: 200_000 });

  d.topicFailures.set("旧内容去留", "Claude 没有启动成功");
  turn(main, "还有哪些要我先定？", "有三件事需要你先想清楚，每件单独聊会更快。聊完结论会回到这里，我再派活。", (turnId) => {
    d.append(main, { type: "ItemAdded", item: {
      type: "topicProposal", id: "proposal-site", turnId, status: "completed", topics: [
        { id: "pricing", title: "定价页怎么写", message: "定价页要不要写团队版？先说说现有用户怎么分。", toDecide: "写不写团队版，价格放在哪一屏。" },
        { id: "legacy", title: "旧内容去留", message: "旧博客有 40 篇，哪些要迁移？", toDecide: "迁移哪些旧文章，其余是否跳转。" },
        { id: "launch", title: "上线当天怎么切换", message: "上线当天怎么切换域名和流量？", toDecide: "几点切换，出问题时退回哪个版本。" },
      ],
    } satisfies SessionItem });
  });
}
