import type { Runtime } from "@tenonade/protocol";
import { ArrowSquareOutIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { AgentList, RecheckButton, useLocalAgents } from "@/components/agent-setup";
import { HarnessMark } from "@/components/harness-mark";
import { buttonVariants } from "@/components/ui/button";
import { intlLocale, useT } from "@/i18n";
import { cursorGuide, discoveryHint, discoveryLabel, discoveryOf, isUsable } from "@/lib/runtime-status";
import { capitalize, draftHost, LOCAL_HOST, useApp } from "@/state/store";
import { AssistantPicker } from "./assistant-picker";
import { WslAgents } from "../wsl-setup";
import { isWsl } from "../../../shared/bridge";

/** 各 Agent 官方的安装说明，以及在终端里登录要运行的命令。then 是运行后还要输入的。 */
const GUIDES: Record<string, { install: string; login: string; then?: string }> = {
  claude: { install: "https://code.claude.com/docs/{lang}/quickstart", login: "claude" },
  codex: { install: "https://developers.openai.com/codex/cli/", login: "codex login" },
  agy: { install: "https://antigravity.google/docs/cli/install", login: "agy" },
  grok: { install: "https://docs.x.ai/build/overview", login: "grok" },
  cursor: cursorGuide,
  pi: { install: "https://pi.dev/docs/latest/quickstart", login: "pi", then: "/login" },
};

/** 新对话所在的电脑上一个能用的 Agent 都没有。探测期间沿用上一次的结论，重新检查时界面不来回跳。 */
export function useNoAssistant(): boolean {
  const usable = useApp((state) => {
    const host = draftHost(state);
    if (state.selectedId || state.draft.remote || host.connection.status !== "open" || !host.runtimesLoaded || host.runtimes.some(isUsable)) return true;
    return host.runtimes.some((runtime) => discoveryOf(runtime) === "discovering") ? undefined : false;
  });
  const [last, setLast] = useState(true);
  if (usable !== undefined && usable !== last) setLast(usable);
  return !(usable ?? last);
}

/** 不能替其他电脑安装和登录，逐个说明缺什么、去哪里装或怎么登录。 */
function RemoteGuide({ runtimes }: { runtimes: Runtime[] }) {
  const t = useT();
  return (
    <ul className="mt-3 divide-y divide-line-subtle border-t border-line-subtle">
      {runtimes.map((runtime) => {
        const guide = GUIDES[runtime.harness];
        const status = discoveryOf(runtime);
        // 同一个 Agent 有几个账号时写上账号，否则几行一模一样。
        const twins = runtimes.some((other) => other !== runtime && other.harness === runtime.harness);
        const name = capitalize(runtime.harness) + (twins ? ` · ${runtime.accountId}` : "");
        return (
          <li key={runtime.id} className="flex min-h-row items-center gap-3 py-2">
            <HarnessMark name={runtime.harness} className="shrink-0" />
            <span className="w-36 shrink-0 truncate font-medium" title={name}>{name}</span>
            <span className="selectable min-w-0 flex-1 text-meta break-words text-fg-muted">
              {status === "not-logged-in" && guide ? t(guide.then ? "setup.loginThen" : "setup.login", { command: guide.login, then: guide.then ?? "" })
                : status === "failed" ? discoveryHint(runtime) ?? discoveryLabel(status) : discoveryLabel(status)}
            </span>
            {status === "not-installed" && guide && (
              <a
                href={guide.install.replace("{lang}", intlLocale() === "zh-CN" ? "zh-CN" : "en")} target="_blank" rel="noreferrer"
                aria-label={t("setup.installOf", { name })} className={buttonVariants({ size: "sm" })}
              >
                {t("setup.install")}<ArrowSquareOutIcon />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function LocalSetup() {
  const t = useT();
  const { main, more, stage } = useLocalAgents();
  return (
    <>
      <p className="mt-1 text-fg-muted">{t(stage === "install" ? "setup.installLead" : stage === "login" ? "setup.loginLead" : "setup.hint")}</p>
      <div className="mt-3 border-t border-line-subtle"><AgentList main={main} more={more} installing={t("setup.installing")} /></div>
    </>
  );
}

/** 没有能用的 Agent 时占着输入框的位置。 */
export function NoAssistant() {
  const t = useT();
  const host = useApp(draftHost);
  const local = host.id === LOCAL_HOST;
  return (
    <section aria-label={t("setup.title")} className="rounded-lg bg-raised p-4 shadow-edge">
      <div className="flex items-center gap-4">
        <h3 className="min-w-0 flex-1 text-title font-semibold">{local ? t("setup.title") : t("setup.titleOn", { name: host.name })}</h3>
        {/* 放在上面，窗口矮、列表长时也看得见。 */}
        <RecheckButton hostId={host.id} variant="primary" />
      </div>
      {local ? <LocalSetup /> : isWsl(host.id) ? <WslAgents id={host.id} /> : (
        <>
          <p className="mt-1 text-fg-muted">{t("setup.hint")}</p>
          <RemoteGuide runtimes={host.runtimes} />
        </>
      )}
      {host.remoteRuntimes.length > 0 && (
        <div className="flex items-center gap-2 border-t border-line-subtle pt-3">
          <span className="min-w-0 flex-1 text-fg-muted">{t("setup.elsewhere")}</span><AssistantPicker />
        </div>
      )}
    </section>
  );
}
