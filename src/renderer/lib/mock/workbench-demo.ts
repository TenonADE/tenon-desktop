import photo from "./domo-photo.jpg?inline";
import { decodeBytes } from "../attachments";
import type { NoteDetail, NoteSummary, TodoSummary, Turn, TodoCard } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

export const notePhoto = decodeBytes(photo.slice(photo.indexOf(",") + 1));

export function noteSummary({ markdown, ...note }: NoteDetail): NoteSummary {
  const body = markdown.startsWith(note.title + "\n") ? markdown.slice(note.title.length + 1) : markdown;
  return { ...note, summary: note.summary ?? (markdown ? Array.from(body).slice(0, 300).join("") : undefined) };
}

export function demoArticle(id: string, url: string, at: number): NoteDetail {
  const { hostname, pathname } = new URL(url);
  const startup = pathname === "/startup";
  const coverPath = pathname === "/plain" ? undefined : "images/cover.jpg";
  const title = startup ? "把启动时间从 3 秒压到 400 毫秒" : "长任务怎么不跑偏";
  const summary = startup ? "六次改动，每次只动一处并重新测量。" : "一个任务跑几个小时，中间断过一次网，Agent 往往会从头再来，或者接着一个已经过期的判断往下做。";
  const text = startup ? "## 先测首屏\n\n把网络和磁盘读取分开计时，再决定先优化哪一项。" :
    "## 每一步都留一句结论\n\n只记三件事：**做完了什么、依据是什么、下一步是什么**。恢复时先读这三行，再去看代码。\n\n## 恢复之前先核对现场\n\n断开的这段时间里，仓库可能被别人改过。先看一眼有没有新的提交，再决定接着做还是重新来。";
  const markdown = summary + (coverPath ? "\n\n![示例照片](" + coverPath + ")" : "") + "\n\n" + text;
  return { id, title, kind: "article", url, site: hostname, author: "示例作者", publishedDate: "2026-12-28", summary, markdown, coverPath,
    imageCount: coverPath ? 1 : 0, totalBytes: new TextEncoder().encode(markdown).length + (coverPath ? notePhoto.length : 0),
    projects: [], sessions: [], createdAt: at, updatedAt: at };
}

export function seedWorkbench(local: MockDaemon, macbook: MockDaemon) {
  const now = Date.now();
  const tenon = { projectId: "p-tenon" };
  const project = { ...tenon, deviceId: "dev-local", name: "tenon" };
  const article = demoArticle("long", "https://x.com/example/status/1", now);
  const note = { id: article.id, title: article.title };
  const sessionTitle = "断线后怎么接着做";
  const session = local.createSession(tenon.projectId, "rt-codex", { title: sessionTitle });
  local.startRun(session.id);
  const { turn } = local.startTurn(session.id, "把这篇存成笔记", undefined, false);
  local.append(session.id, { type: "ItemAdded", item: { type: "noteSaved", id: "saved-long", turnId: turn.id, status: "completed",
    noteId: note.id, title: note.title, projects: [project] } });
  local.endTurn(session.id, turn.id, "completed");
  local.setNote(note.id, { ...article, projects: [project], sessions: [{ deviceId: project.deviceId, sessionId: session.id, title: sessionTitle, usedAt: now }] });
  local.setNote("startup", demoArticle("startup", "https://example.com/startup", now - 500_000));
  for (const [id, title, markdown, minutes] of [
    ["release", "发布前要手动确认的几件事", "- 旧版升级一次，看数据还在不在\n- 关掉网络再打开，看能不能接上\n- 手机扫码配对一次", 4],
    ["record", "小团队怎么写决策记录", "只写结论、理由和被否掉的做法。半年后回头看，最有用的是被否掉的那几条。", 17],
  ] as const) {
    const at = now - minutes * 60_000;
    local.setNote(id, { id, title, kind: "markdown", markdown, imageCount: 0, totalBytes: new TextEncoder().encode(markdown).length,
      projects: [project], sessions: [], createdAt: at, updatedAt: at });
  }
  const items: (Partial<TodoSummary> & { title: string })[] = [
    { title: "安卓返回手势会直接退出应用", status: "inProgress", quadrant: "importantUrgent", ...tenon },
    { title: "用量页想看一周的趋势，最好能按项目分开" },
    { title: "断线重连时写清楚具体原因", description: "现在只写“连接失败”。要能区分对方关机、网络不通和配对被撤销，每种给一个能点的下一步。",
      quadrant: "importantNotUrgent", note, ...tenon },
    { title: "研究一下别的工具断线以后怎么接着跑" },
    { title: "配对页补一句风险说明", dueDate: "2027-01-06", quadrant: "notImportantUrgent", ...tenon },
    { title: "整理上下文时保留每一步的结论", note, quadrant: "importantNotUrgent", ...tenon },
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

  macbook.setNote("mobile", demoArticle("mobile", "https://example.com/startup", now));
  const titles = ["用量页：按项目看一周", "连接状态的四种样子", "反馈从提交到处理的流程", "图标对照表", "新版首页", "移动端预览"];
  titles.forEach((title, i) => {
    const owner = i === 5 ? macbook : local;
    const id = "page-" + i;
    const entry = "index.html";
    const versions = Array.from({ length: i ? 1 : 3 }, (_, j) => {
      const version = j + 1;
      const html = '<meta charset="utf-8"><style>body{font:32px system-ui;margin:7%;color-scheme:light dark;background:Canvas;color:CanvasText}main{height:56vh;display:flex;align-items:end;gap:3%}i{flex:1;background:Highlight;border-radius:1em 1em 0 0}</style><b>' +
        title + ' · v' + version + '</b><main>' + Array.from({ length: 7 }, (_day, k) =>
          '<i style="height:' + (20 + ((i + 3) * (k + version) * 13) % 80) + '%"></i>').join("") + '</main>';
      const bytes = new TextEncoder().encode(html);
      owner.artifactFiles.set([id, version, entry].join("/"), bytes);
      return { version, entry, fileCount: 1, totalBytes: bytes.length, createdAt: now - (i * 10 + 3 - version) * 60_000 };
    });
    const latest = versions.at(-1)!;
    owner.setArtifact(id, { id, title, kind: i === 1 ? "canvas" : "html", entry, versions, latestVersion: versions.length,
      fileCount: 1, totalBytes: latest.totalBytes, projectId: i === 4 ? "p-site" : "p-tenon", createdAt: versions[0]!.createdAt, updatedAt: latest.createdAt });
  });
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
  const noteRef = refs.find(r => r.kind === "note");
  const note = noteRef ? d.resourceOwner(noteRef).notes.get(noteRef.id) : [...d.notes.values()].find(n => n.sessions.some(s => s.sessionId === sessionId));
  let reply = "";
  if (enabled && /整理成待办|记成待办|记一条待办|turn .*into to-dos/i.test(turn.text)) {
    const create = (title: string): TodoCard => {
      const todoId = d.id("todo");
      const quadrant = "importantNotUrgent";
      d.setTodo(todoId, { id: todoId, title, status: "pending", projectId: project?.projectId, quadrant,
        note: note && { id: note.id, title: note.title, deviceId: noteRef?.source?.deviceId }, sessions: [], createdAt: at, updatedAt: at });
      return { todoId, title, project, quadrant };
    };
    const todos: [TodoCard, ...TodoCard[]] = note ? [create("整理上下文时保留每一步的结论"), create("恢复任务前先核对仓库有没有变")]
      : [create(turn.text.replace(/^记一条待办[：: ]*/, "") || "核对断线重连")];
    d.append(sessionId, { type: "ItemAdded", item: { ...base, id: d.id("created"), type: "todosCreated", todos } });
    reply = "已记下待办。";
  }
  if (enabled && /存成笔记|保存笔记/.test(turn.text)) {
    const noteId = d.id("note");
    const article = demoArticle(noteId, "https://example.com/startup", at);
    const projects = project ? [project] : [];
    d.setNote(noteId, { ...article, projects });
    d.append(sessionId, { type: "ItemAdded", item: { ...base, id: d.id("saved"), type: "noteSaved", noteId, title: article.title, projects } });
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
