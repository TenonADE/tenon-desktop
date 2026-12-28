// 从标准输入逐行读取带仓名前缀的路径，输出 Playwright 用例路径。
import { globSync, readFileSync } from "node:fs";

const chat = "chat thread turn-details read-state fork plan header overview";
const composer = "composer attachments commands question-batch";
const approve = "approval agent-approval question-batch mock thread";
const sidebar = "sidebar sidebar-feedback activity views rail tasks display shell navigation";
const domo = "domo super-agent topics board avatar collaboration delegation onboarding";
const remote = "lan relay peers remote remote-projects computers usage-hosts links first-run";
const panels = "panels plugins usage links";
const system = "updates first-run daemon dev menu notifications logging language appearance pages partners onboarding";

export const rules = [
  [/^src\/renderer\/components\/import-dialog/, "import"],
  [/^src\/(renderer\/(components\/feedback-dialog|state\/feedback)|main\/feedback)/, "feedback"],
  [/^src\/renderer\/(components\/onboarding\/|state\/onboarding)/, "onboarding dev"],
  [/^src\/renderer\/(components\/thread\/(approval|question|elicitation|request)|lib\/(question-batch|mcp-form))/, approve],
  [/^src\/renderer\/(components\/(thread\/topic|new-agent|avatar-picker|domo-avatar|crop|use-super-agent|settings\/super-agent)|lib\/(topics|avatar)|state\/role-drafts|assets\/domo\/)/, domo],
  [/^src\/renderer\/(components\/(thread\/|overview\/|task-view|top-bar)|styles\/thread|lib\/(steps|group-timeline|smooth-stream|use-smooth-text|tenon-tools|markdown|highlight|overview|file-refs|tool-output))/, chat],
  [/^src\/renderer\/(components\/(home|composer|attachment|lightbox|session-mentions)|styles\/composer|state\/(outbox|attachments|suggestions)|lib\/(attachments|session-config))/, composer],
  [/^src\/renderer\/(components\/(sidebar\/|project-avatar|rail|app-shell|history-dialog|use-shortcuts)|styles\/shell|state\/(shell|layout|navigation|reminders)|lib\/(project-avatar|sidebar-groups|row-status|snooze))/, sidebar],
  [/^src\/renderer\/(components\/(command-palette|message-search|ui\/search-dialog)|lib\/palette)/, "search palette"],
  [/^src\/(renderer\/(components\/(computers\/|connect-host|pair-link|connection-banner|remote-pill|settings\/(computers|relay))|state\/connections|lib\/(peers|remote|client|port-transport|transport))|main\/(hosts|remote-link|daemon-link))/, remote],
  [/^src\/(renderer\/(components\/(panels|plugins)\/|lib\/(panel|plugins|usage)|state\/(panels|usage))|main\/panels)/, panels],
  [/^src\/(renderer\/(components\/settings\/|theme|state\/(updates|peer-updates|background|notifications)|lib\/(logging|update-task))|main\/(updates|release|settings|local-daemon|menu|notifications|logging|theme|language)|shared\/(theme|version|logging))/, system],
  [/^src\/shared\/i18n\//, "language"],
  [/^src\/renderer\/lib\/mock\//, "mock"],
  [/^relay\//, "relay"],
  [/^plugins\/super-agent\//, "board"],
  [/^(daemon\/|protocol\/|design\/|src\/|package\.json|pnpm-lock|electron\.vite|e2e\/)/, "core"],
];

const root = new URL("../../", import.meta.url);

export function pick(paths) {
  const files = new Set();
  for (const path of paths) {
    if (/\.mdx?$|\/(docs|__tests__|tests)\/|\/(LICENSE|NOTICE)$/.test(path)) continue;
    if (/^(desktop|plugins\/[^/]+\/test)\/e2e\/.*\.spec\.ts$/.test(path)) {
      files.add(path);
      continue;
    }
    if (/\/test\/(?!e2e\/)|\.(test|spec)\.[cm]?[jt]sx?$/.test(path)) continue;
    const plugin = path.match(/^plugins\/([\w-]+)\//)?.[1];
    if (plugin) {
      for (const file of globSync(`plugins/${plugin}/test/e2e/*.spec.ts`, { cwd: root })) files.add(file);
    }
    const local = path.replace(/^desktop\//, "");
    const names = rules.find(([pattern]) => pattern.test(local))?.[1];
    for (const name of names?.split(" ") ?? []) files.add(`desktop/e2e/${name}.spec.ts`);
  }
  return [...files].sort();
}

if (import.meta.main) {
  for (const file of pick(readFileSync(0, "utf8").split("\n").filter(Boolean))) console.log(file);
}
