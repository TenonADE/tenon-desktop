import type { TodoSummary } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

export function seedWorkbench(local: MockDaemon, macbook: MockDaemon) {
  const now = Date.now();
  const tenon = { projectId: "p-tenon" };
  const note = { id: "long", title: "长任务怎么不跑偏" };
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

  const titles = ["用量页：按项目看一周", "连接状态的四种样子", "反馈从提交到处理的流程", "图标对照表", "新版首页"];
  titles.forEach((title, i) => {
    const id = "page-" + i;
    const entry = "index.html";
    const versions = Array.from({ length: i ? 1 : 3 }, (_, j) => {
      const version = j + 1;
      const html = '<meta charset="utf-8"><style>body{font:32px system-ui;margin:7%;color-scheme:light dark;background:Canvas;color:CanvasText}main{height:56vh;display:flex;align-items:end;gap:3%}i{flex:1;background:Highlight;border-radius:1em 1em 0 0}</style><b>' +
        title + ' · v' + version + '</b><main>' + Array.from({ length: 7 }, (_day, k) =>
          '<i style="height:' + (20 + ((i + 3) * (k + version) * 13) % 80) + '%"></i>').join("") + '</main>';
      const bytes = new TextEncoder().encode(html);
      local.artifactFiles.set([id, version, entry].join("/"), bytes);
      return { version, entry, fileCount: 1, totalBytes: bytes.length, createdAt: now - (i * 10 + 3 - version) * 60_000 };
    });
    const latest = versions.at(-1)!;
    local.setArtifact(id, { id, title, kind: i === 1 ? "canvas" : "html", entry, versions, latestVersion: versions.length,
      fileCount: 1, totalBytes: latest.totalBytes, projectId: i === 4 ? "p-site" : "p-tenon", createdAt: versions[0]!.createdAt, updatedAt: latest.createdAt });
  });
}
