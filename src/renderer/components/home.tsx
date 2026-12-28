import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/cn";
import { inputKey, openSession } from "@/state/actions";
import { chooseHost, useShownHosts } from "@/state/shell";
import { agentBehind, draftGroup, draftHost, isSuperAgent, selectNeed, selectRowStatus, useApp, type AppState } from "@/state/store";
import { useT } from "@/i18n";
import type { MessageKey } from "../../shared/i18n";
import { ConnectionBanner } from "./connection-banner";
import { Composer } from "./composer";
import { useDraftCreating } from "./composer/creating";
import { useNoAssistant } from "./composer/no-assistant";
import { moveDraft } from "./composer/place";
import { DomoAvatar } from "./domo-avatar";
import { TaskAvatar } from "./project-avatar";
import { TaskLines } from "./sidebar/tall-task";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { openSuperAgent, superAgentLabel, useSuperAgent } from "./use-super-agent";

function greeting(hour: number): MessageKey {
  if (hour < 5) return "greeting.night";
  if (hour < 12) return "greeting.morning";
  return hour < 18 ? "greeting.afternoon" : "greeting.evening";
}

/** 最值得接着做的几个对话：先等你处理的，再进行中的，最后有新回复的。Domo 派出的和左侧栏一样，要你处理时才列。 */
export function continueIds(state: AppState, shown: string[]): string[] {
  const ids = state.sessionOrder.filter((id) => state.sessions[id]?.session?.readOnly === false && shown.includes(state.sessions[id].hostId)
    && (!agentBehind(state, id) || selectNeed(state, id)));
  const status = new Map(ids.map((id) => [id, selectRowStatus(state, id)]));
  return (["waiting", "running", "background", "unread"] as const).flatMap((wanted) => ids.filter((id) => status.get(id) === wanted)).slice(0, 3);
}

function ContinueRow({ id }: { id: string }) {
  const status = useApp((state) => selectRowStatus(state, id));
  return (
    <button
      type="button" onClick={() => openSession(id)}
      className="flex h-row-tall w-full items-center gap-2.5 rounded-md px-3 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
    >
      <TaskAvatar id={id} /><TaskLines id={id} status={status} />
    </button>
  );
}

const cardClass = "mx-auto mt-5 w-[min(660px,calc(100%-56px))] rounded-lg bg-raised p-1 shadow-card transition-[opacity,transform] @max-[560px]:w-[calc(100%-2rem)]";
const fadedClass = "-translate-y-1.5 opacity-0";

/** 接着做。开始打字就淡出，位置留着，免得页面跳动。 */
function Continue({ hidden }: { hidden: boolean }) {
  const t = useT();
  const shown = useShownHosts();
  const ids = useApp(useShallow((state) => continueIds(state, shown)));
  if (ids.length === 0) return null;
  return (
    <section
      aria-label={t("home.continue")} inert={hidden}
      className={cn(cardClass, "pb-1.5", hidden && fadedClass)}
    >
      <h3 className="flex h-7 items-center px-3 text-meta font-semibold text-link">{t("home.continue")}</h3>
      {ids.map((id) => <ContinueRow key={id} id={id} />)}
    </section>
  );
}

/** 显示的电脑上还没有 Domo 时，说明它做什么，可以直接启用或新建。有了就不再出现。 */
function MeetDomo({ hidden }: { hidden: boolean }) {
  const t = useT();
  const shown = useShownHosts();
  const agent = useSuperAgent();
  const has = useApp((state) => state.sessionOrder.some((id) => shown.includes(state.sessions[id]!.hostId) && isSuperAgent(state, id)));
  const [busy, setBusy] = useState(false);
  if (!agent || has) return null;
  const open = async () => {
    setBusy(true);
    await openSuperAgent(agent);
    setBusy(false);
  };
  return (
    <section aria-label={t("app.superAgent")} inert={hidden} className={cn(cardClass, "flex items-center gap-3 px-3 py-2.5", hidden && fadedClass)}>
      <DomoAvatar id="meet" mood="idle" size="var(--tn-size-avatar)" />
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{t("app.meetAgent")}</h3>
        <p className="text-meta text-fg-muted">{t("app.agentHint")}</p>
      </div>
      <Button size="sm" disabled={busy || agent.status === "starting"} onClick={() => void open()}>{busy && <Spinner />}{superAgentLabel(agent)}</Button>
    </section>
  );
}

/** 首页：没有打开任务时显示，用来开始一个新任务。 */
export function Home() {
  const t = useT();
  const key = useApp(inputKey);
  const typing = useApp((state) => {
    const input = draftHost(state).inputs[key];
    return !!(input?.text.trim() || input?.attachments?.length);
  });
  const topic = useApp((state) => !!state.draft.topic);
  const group = useApp((state) => draftGroup(state)?.name);
  // 草稿所在的电脑没勾选显示时，搬到勾选了的电脑上。正在创建的不搬。
  const shown = useShownHosts();
  const [creating] = useDraftCreating();
  const target = useApp((state) => creating || shown.includes(state.draft.hostId) ? undefined : chooseHost(state.hosts, shown, undefined));
  useEffect(() => { if (target) moveDraft(target); }, [target]);
  const missing = useNoAssistant();
  const [hello] = useState(() => greeting(new Date().getHours()));
  return (
    <>
      <ConnectionBanner />
      <div className="@container min-h-0 flex-1 overflow-y-auto pt-[max(56px,calc(24vh-34px))] pb-8">
        <div className="mb-5 px-8 text-center">
          <h2 className="on-wall text-page">{t(topic ? "topic.heading" : hello)}</h2>
          {topic && <p className="on-wall mx-auto mt-2 max-w-md text-fg-muted">{t("topic.hint")}</p>}
          {group && <p className="on-wall mx-auto mt-2 max-w-md truncate text-fg-muted">{t("group.draft", { name: group })}</p>}
        </div>
        <Composer key={key} />
        {!topic && <Continue hidden={typing} />}
        {!topic && !missing && <MeetDomo hidden={typing} />}
      </div>
    </>
  );
}
