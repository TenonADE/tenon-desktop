import type { ArtifactDetail, CanvasLayout, TodoSummary, Turn, TodoCard } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

export function demoArticle(url: string) {
  const { pathname } = new URL(url);
  const startup = pathname === "/startup";
  const title = startup ? "把启动时间从 3 秒压到 400 毫秒" : "长任务怎么不跑偏";
  const summary = startup ? "六次改动，每次只动一处并重新测量。" : "一个任务跑几个小时，中间断过一次网，Agent 往往会从头再来，或者接着一个已经过期的判断往下做。";
  const text = startup ? "## 先测首屏\n\n把网络和磁盘读取分开计时，再决定先优化哪一项。" :
    "## 每一步都留一句结论\n\n只记三件事：**做完了什么、依据是什么、下一步是什么**。恢复时先读这三行，再去看代码。\n\n## 恢复之前先核对现场\n\n断开的这段时间里，仓库可能被别人改过。先看一眼有没有新的提交，再决定接着做还是重新来。";
  return { title, markdown: summary + "\n\n" + text };
}

function addCard(d: MockDaemon, sessionId: string, turnId: string, artifact: ArtifactDetail) {
  const { id, title, entry, kind, latestVersion, totalBytes, fileCount } = artifact;
  d.append(sessionId, { type: "ItemAdded", item: { type: "artifact", id: d.id("card"), turnId, status: "completed",
    artifactId: id, action: "created", title, entry, kind, version: latestVersion, totalBytes, fileCount, endedAt: Date.now() } });
}

const report = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>用量周报</title></head><body>' +
  '<h1>本周用量</h1><p>本周共完成 <strong>128 次对话</strong>，比上周多 16 次。周三的用量最高。</p>' +
  '<h2>项目明细</h2><table><thead><tr><th>项目</th><th>对话</th><th>输入</th><th>输出</th><th>缓存命中率</th><th>平均用时</th><th>较上周</th><th>总用时</th></tr></thead>' +
  '<tbody><tr><td>Tenon 桌面端</td><td>64</td><td>2.3 M</td><td>198 k</td><td>89%</td><td>4 分钟</td><td>+12</td><td>256 分钟</td></tr>' +
  '<tr><td>移动端</td><td>48</td><td>1.6 M</td><td>125 k</td><td>76%</td><td>3 分钟</td><td>+8</td><td>144 分钟</td></tr>' +
  '<tr><td>官网</td><td>16</td><td>457 k</td><td>31 k</td><td>91%</td><td>2 分钟</td><td>−4</td><td>32 分钟</td></tr></tbody></table>' +
  '<blockquote>按对话开始时间统计。输入量包含缓存。</blockquote><h2>下周计划</h2><ul><li>对比桌面和移动端的缓存用量。</li><li>为 <code>usage</code> 补上每周统计。</li></ul>' +
  '<label>项目 <select><option>所有项目</option><option>移动端</option></select></label> <input placeholder="备注"> <button>保存</button></body></html>';

function connectionCanvas() {
  const layout: CanvasLayout = { version: 1, pages: [
    { title: "直连 · 连接质量", path: "direct.html", width: 800, height: 460, x: 0, y: 0 },
    { title: "中继 · 自动切换", path: "relay.html", width: 800, height: 460, x: 0, y: 540 },
    { title: "重连 · 诊断记录", path: "retry.html", width: 520, height: 1000, x: 880, y: 0 },
    { title: "离线 · 手机端", path: "phone.html", width: 390, height: 844, x: 1480, y: 0 },
  ] };
  const style = `
    body{max-width:52rem;padding:clamp(22px,4vw,40px)}
    header,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
    header{margin-bottom:1.25rem}h1{margin:0 0 .4em}p,header{color:var(--tenon-muted)}
    .tenon-tag{color:var(--state);border-color:currentColor}
    .row{padding:1rem 0;border-bottom:1px solid var(--tenon-border)}
    .plot{display:flex;gap:4px;align-items:end;height:90px;margin:1.5rem 0 .5rem}
    i{flex:1;background:var(--state);border-radius:var(--tenon-radius)}
    .tenon-card{margin:1.5rem 0}.tenon-card:last-child{margin-bottom:0}
    .tenon-card .row{padding:0 0 .75rem}.row+.plot{height:72px;margin-top:1rem}
    @media(min-width:760px){.diagnostics{display:grid;grid-template-columns:1fr 1fr;gap:2rem}.diagnostics h2{margin-top:0}}summary{cursor:pointer;font-weight:600}
    button{width:100%;margin:1.5rem 0}time{font-family:var(--tenon-mono);color:var(--tenon-muted)}
  `;
  const screen = (state: string, label: string, content: string) => `<!doctype html><html lang="zh"><head>
    <meta charset="utf-8"><link rel="stylesheet" href="status.css"><title>${label}</title></head>
    <body style="--state:var(--tenon-${state})"><header>Mac mini　/　工作室<span class="tenon-tag">${label}</span></header>${content}</body></html>`;
  const chart = (samples: number[]) => '<div class="plot">' + samples.map(value => `<i style="height:${value}%"></i>`).join("") + '</div>';
  const stats = (latency: number, samples: number[]) => `
    <section class="tenon-card"><div class="row"><strong>往返延迟</strong><b class="tenon-number">${latency} ms</b></div>
    ${chart(samples)}<small>最近 30 分钟 · 每分钟采样一次</small></section>`;
  const retry = `<button onclick="this.textContent='正在尝试连接…';this.disabled=true;setTimeout(()=>{this.textContent='电脑仍未上线 · 再试一次';this.disabled=false},1800)">重新连接</button>`;
  return {
    "canvas.json": JSON.stringify(layout), "status.css": style,
    "direct.html": screen("success", "局域网直连", `<h1>连接稳定</h1>当前通过工作室 Wi-Fi 连接，连续在线 6 小时 12 分钟。
      ${stats(8, [38,45,28,50,41,32,46,64,38,39,42,57,35,28,30,75,44,37,38,45,33,26,32,54,36,24,43,32,35,40])}`),
    "relay.html": screen("chart-1", "完整中继", `<h1>已切换到中继</h1>离开工作室后，消息和文件将通过台北节点传输。
      ${stats(64, [12,10,14,8,10,13,9,12,15,10,97,90,85,68,70,60,64,72,68,66,65,64,68,72,65,66,69,70,60,64])}`),
    "retry.html": screen("warning", "正在重连", `<main class="diagnostics"><div><h1>连接中断</h1><p>工作室的网络没有响应。已尝试 3 次，下一次将在 30 秒后自动重试。</p>
      <section class="tenon-card"><strong>最近 5 分钟</strong>${chart([76,68,80,77,96,58,80,70,44,25,4,4,4,4,4,4,4,4,4,4])}<small>最后一次收到回复 · 14:26:02</small></section>
      </div><div><h2>连接记录</h2>${["局域网直连超时","尝试完整中继","中继未找到目标电脑","等待电脑重新上线"].map((line,i) =>
        `<div class="row"><time>14:26:${[12,13,23,24][i]}</time>${line}</div>`).join("")}
      ${retry}<details><summary>检查网络设置</summary><p>确认两台设备都能上网，并检查工作室电脑是否休眠。</p></details></div></main>`),
    "phone.html": screen("error", "离线", `<h1>Mac mini 不在线</h1><p>你仍可以阅读手机上的历史消息。电脑上线后，对话会自动同步。</p>
      <section class="tenon-card"><small>最后在线</small><div class="tenon-number">今天 14:26</div><p>工作室 Wi-Fi · 局域网直连</p></section>
      <h2>排查连接</h2><ol><li>唤醒 Mac mini。</li><li>检查电脑是否连上网络。</li><li>打开 Tenon，查看连接状态。</li></ol>
      ${retry}<details><summary>查看设备信息</summary><p>工作室 · Mac mini · macOS</p></details>`),
  };
}

export function seedWorkbench(local: MockDaemon, macbook: MockDaemon) {
  const now = Date.now();
  const tenon = { projectId: "p-tenon" };
  const project = { ...tenon, deviceId: "dev-local", name: "tenon" };
  const url = "https://x.com/example/status/1";
  const article = local.publishNote("long", { ...demoArticle(url), url, ...tenon }, now);
  const artifact = { id: article.id, title: article.title };
  const sessionTitle = "断线后怎么接着做";
  const session = local.createSession(tenon.projectId, "rt-codex", { title: sessionTitle });
  local.startRun(session.id);
  const { turn } = local.startTurn(session.id, "把长任务的经验存成笔记，附上用量周报和连接状态画布。", undefined, false);
  article.sessions.push({ deviceId: project.deviceId, sessionId: session.id, title: sessionTitle, usedAt: now });
  addCard(local, session.id, turn.id, article);
  const startup = "https://example.com/startup";
  local.publishNote("startup", { ...demoArticle(startup), url: startup }, now - 500_000);
  for (const [id, title, markdown, minutes] of [
    ["release", "发布前要手动确认的几件事", "- 旧版升级一次，看数据还在不在\n- 关掉网络再打开，看能不能接上\n- 手机扫码配对一次", 4],
    ["record", "小团队怎么写决策记录", "只写结论、理由和被否掉的做法。半年后回头看，最有用的是被否掉的那几条。", 17],
  ] as const) {
    const at = now - minutes * 60_000;
    local.publishNote(id, { title, markdown, ...tenon }, at);
  }
  const items: (Partial<TodoSummary> & { title: string })[] = [
    { title: "安卓返回手势会直接退出应用", status: "inProgress", quadrant: "importantUrgent", ...tenon },
    { title: "用量页想看一周的趋势，最好能按项目分开" },
    { title: "断线重连时写清楚具体原因", description: "现在只写“连接失败”。要能区分对方关机、网络不通和配对被撤销，每种给一个能点的下一步。",
      quadrant: "importantNotUrgent", artifact, ...tenon },
    { title: "研究一下别的工具断线以后怎么接着跑" },
    { title: "配对页补一句风险说明", dueDate: "2027-01-06", quadrant: "notImportantUrgent", ...tenon },
    { title: "整理上下文时保留每一步的结论", artifact, quadrant: "importantNotUrgent", ...tenon },
    { title: "照着这篇改启动速度", projectId: "p-site", description: "参考 https://example.com/startup，先测首屏。" },
    { title: "核对 https://example.com/release 里的版本号", status: "completed", completedAt: now, ...tenon },
  ];
  items.forEach((item, i) => {
    const id = "todo-" + i;
    const at = now - i * 60_000;
    local.setTodo(id, { id, createdAt: at, updatedAt: at, sessions: [], status: "pending", ...item });
  });
  macbook.setTodo("git", { id: "git", title: "Git 面板支持按作者筛选", status: "pending", ...tenon,
    quadrant: "notImportantNotUrgent", sessions: [], createdAt: now - 500_000, updatedAt: now - 500_000 });

  macbook.publishNote("mobile", { ...demoArticle(startup), url: startup }, now);
  const titles = ["用量页：按项目看一周", "连接状态的四种样子", "反馈从提交到处理的流程", "图标对照表", "新版首页", "移动端预览"];
  titles.forEach((title, i) => {
    const owner = i === 5 ? macbook : local;
    const id = "page-" + i;
    const entry = i === 1 ? "canvas.json" : "index.html";
    const versions = Array.from({ length: i ? 1 : 3 }, (_, j) => {
      const version = j + 1;
      const html = i === 0 ? report : '<meta charset="utf-8"><style>body{font:28px system-ui;margin:0;padding:7%;max-width:none;color-scheme:light dark;background:Canvas;color:CanvasText}main{height:56vh;display:flex;align-items:end;gap:3%}i{flex:1;background:Highlight;border-radius:1em 1em 0 0}</style><b>' +
        title + ' · v' + version + '</b><main>' + Array.from({ length: 7 }, (_day, k) =>
          '<i style="height:' + (20 + ((i + 3) * (k + version) * 13) % 80) + '%"></i>').join("") + '</main>';
      const files = Object.entries(i === 1 ? connectionCanvas() : { [entry]: html });
      let totalBytes = 0;
      for (const [path, content] of files) {
        const bytes = new TextEncoder().encode(content);
        owner.artifactFiles.set([id, version, path].join("/"), bytes);
        totalBytes += bytes.length;
      }
      return { version, entry, fileCount: files.length, totalBytes, createdAt: now - (i * 10 + 3 - version) * 60_000 };
    });
    const latest = versions.at(-1)!;
    owner.setArtifact(id, { id, title, kind: i === 1 ? "canvas" : "html", entry, versions, sessions: [], latestVersion: versions.length,
      fileCount: latest.fileCount, totalBytes: latest.totalBytes, projectId: i === 4 ? "p-site" : "p-tenon", createdAt: versions[0]!.createdAt, updatedAt: latest.createdAt });
    if (i < 2) addCard(local, session.id, turn.id, owner.artifacts.get(id)!);
  });
  local.endTurn(session.id, turn.id, "completed");
}

/** 演示工作台工具的结果。只响应明确的记下、完成和保存请求。 */
export function playWorkbench(d: MockDaemon, sessionId: string, turn: Turn) {
  const { session, log } = d.sessions.get(sessionId)!;
  const enabled = d.plugins.get("workbench")?.enabled;
  const previous = log.flatMap(e => e.type === "ItemAdded" && e.item.type === "userMessage" ? e.item.resourceReferences ?? [] : []);
  if (!enabled && !previous.some(ref => ref.source)) return false;
  const p = d.projects.find(item => item.id === session.projectId && item.kind !== "scratch");
  const project = p && { deviceId: p.deviceId, name: p.name, projectId: p.id };
  const refs = turn.resourceReferences ?? [];
  const at = Date.now();
  const base = { turnId: turn.id, status: "completed" as const, endedAt: at };
  const todoRef = refs.find(r => r.kind === "todo") ?? previous.findLast(r => r.kind === "todo" && r.start);
  const noteRef = refs.find(r => r.kind === "artifact");
  const note = noteRef ? d.resourceOwner(noteRef).artifacts.get(noteRef.id) : [...d.artifacts.values()].find(n => n.sessions.some(s => s.sessionId === sessionId));
  let reply = "";
  if (enabled && /整理成待办|记成待办|记一条待办|turn .*into to-dos/i.test(turn.text)) {
    const create = (title: string): TodoCard => {
      const todoId = d.id("todo");
      const quadrant = "importantNotUrgent";
      d.setTodo(todoId, { id: todoId, title, status: "pending", projectId: project?.projectId, quadrant,
        artifact: note && { id: note.id, title: note.title, deviceId: noteRef?.source?.deviceId }, sessions: [], createdAt: at, updatedAt: at });
      return { todoId, title, project, quadrant };
    };
    const todos: [TodoCard, ...TodoCard[]] = note ? [create("整理上下文时保留每一步的结论"), create("恢复任务前先核对仓库有没有变")]
      : [create(turn.text.replace(/^记一条待办[：: ]*/, "") || "核对断线重连")];
    d.append(sessionId, { type: "ItemAdded", item: { ...base, id: d.id("created"), type: "todosCreated", todos } });
    reply = "已记下待办。";
  }
  if (enabled && /做成一个新页面|into a new page/i.test(turn.text) && (todoRef || note)) {
    const owner = todoRef && d.resourceOwner(todoRef);
    const todo = todoRef && owner?.todos.get(todoRef.id);
    const title = (todo?.title ?? note!.title).slice(0, 190) + " · 页面";
    const id = d.id("page");
    const entry = "index.html";
    const bytes = new TextEncoder().encode(report);
    const version = { version: 1, entry, fileCount: 1, totalBytes: bytes.length, createdAt: at };
    const page: ArtifactDetail = { id, title, kind: "html", entry, latestVersion: 1, versions: [version], fileCount: 1,
      totalBytes: bytes.length, sessions: [], sourceSessionId: sessionId, projectId: project?.projectId, createdAt: at, updatedAt: at };
    d.artifactFiles.set([id, 1, entry].join("/"), bytes);
    d.setArtifact(id, page);
    if (todo && !todo.artifact && owner === d) d.setTodo(todo.id, { ...todo, artifact: { id, title }, updatedAt: at });
    addCard(d, sessionId, turn.id, page);
    reply = "已做成页面。";
  }
  if (enabled && note && /转成一篇新笔记|into a new note/i.test(turn.text)) {
    const article = d.publishNote(d.id("note"), { title: note.title, markdown: note.summary ?? note.title, projectId: project?.projectId }, at);
    addCard(d, sessionId, turn.id, article);
    reply = "已转成笔记。";
  }
  if (enabled && /存成笔记|保存笔记/.test(turn.text)) {
    const url = "https://example.com/startup";
    const article = d.publishNote(d.id("note"), { ...demoArticle(url), url, projectId: project?.projectId }, at);
    addCard(d, sessionId, turn.id, article);
    reply += "已保存笔记。";
  }
  if (/勾掉|勾完成|标记.*完成|mark .*complete/i.test(turn.text)) {
    const computer = todoRef ? d.resourceOwner(todoRef) : d;
    const todo = todoRef ? computer.todos.get(todoRef.id) : [...d.todos.values()].find(t => t.status === "inProgress" && t.sessions.some(s => s.sessionId === sessionId));
    if (todo && todo.status !== "completed") {
      const owner = computer.projects.find(item => item.id === todo.projectId);
      computer.setTodo(todo.id, { ...todo, status: "completed", completedAt: at, updatedAt: at });
      d.append(sessionId, { type: "ItemAdded", item: { ...base, id: d.id("completed"), type: "todoCompleted", previousStatus: todo.status,
        todo: { deviceId: todoRef?.source?.deviceId, todoId: todo.id, title: todo.title, quadrant: todo.quadrant,
          project: owner && { deviceId: owner.deviceId, name: owner.name, projectId: owner.id } } } });
      reply += "已完成待办。";
    }
  }
  if (!reply && refs.some(r => r.start)) reply = "开始做了。";
  if (!reply && noteRef && note) reply = note.summary ?? note.title;
  if (!reply) return false;
  d.append(sessionId, { type: "ItemAdded", item: { ...base, id: d.id("reply"), type: "agentMessage", text: reply } });
  d.endTurn(sessionId, turn.id, "completed");
  return true;
}
