// 总管话题的演示：一个总管带着三项还没开始的提议，和几个进度各不相同的话题。
import type { SessionItem } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

export function seedTopics(d: MockDaemon): void {
  const main = d.createAgent("rt-claude", ["p-tenon", "p-site"], { title: "总管：官网改版", config: { modelId: "opus", permissionMode: "auto" } }).id;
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
    ["截图放哪些", "首页放几张截图？", "三张：对话、改动和手机端。"],
  ] as const) turn(topic(title), ask, reply);

  const flow = topic("发版流程");
  turn(flow, "官网和安装包要不要一起发？", "建议分开发，官网可以随时撤回，安装包不行。");
  turn(flow, "那就分开发，先交回", "已经交给主对话。", (id) => {
    d.submitTopic(flow, id, { conclusion: "官网和安装包分开发，官网先上线。", evidence: ["官网支持一键回滚，安装包发出后不能撤回。"], openIssues: ["灰度比例还没定"] });
  });
  turn(flow, "灰度先放 5%，再交回一次", "补上了灰度比例，重新交给主对话。", (id) => {
    d.submitTopic(flow, id, { conclusion: "官网和安装包分开发，官网先上线，观察一天。\n安装包先放 5% 用户，没有新增崩溃再全量。", evidence: ["过去三次发布的崩溃都在首日出现。"], openIssues: ["回滚由谁拍板"] });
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
