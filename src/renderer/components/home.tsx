import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/cn";
import { imageUrl } from "@/lib/avatar-image";
import { inputKey, openSession, setDraft } from "@/state/actions";
import { chooseHost, useShownHosts } from "@/state/shell";
import { belongsTo, draftGroup, draftHost, sessionProject, isScratch, selectRowStatus, sessionRuntime, supportsAvatar, titleOf, useApp, type AppState } from "@/state/store";
import { useT } from "@/i18n";
import type { MessageKey } from "../../shared/i18n";
import { AvatarPicker } from "./avatar-picker";
import { Composer } from "./composer";
import { useDraftCreating } from "./composer/creating";
import { moveDraft } from "./composer/place";
import { HarnessMark } from "./harness-mark";
import { StatusMark, statusLabels } from "./sidebar/status-slot";

function greeting(hour: number): MessageKey {
  if (hour < 5) return "greeting.night";
  if (hour < 12) return "greeting.morning";
  return hour < 18 ? "greeting.afternoon" : "greeting.evening";
}

/** 最值得接着做的几个任务：先等你处理的，再进行中的，最后有新回复的。 */
function continueIds(state: AppState, shown: string[]): string[] {
  const ids = state.sessionOrder.filter((id) => state.sessions[id]?.session?.readOnly === false && shown.includes(state.sessions[id].hostId));
  const status = new Map(ids.map((id) => [id, selectRowStatus(state, id)]));
  return (["waiting", "running", "unread"] as const).flatMap((wanted) => ids.filter((id) => status.get(id) === wanted)).slice(0, 3);
}

function ContinueRow({ id }: { id: string }) {
  const t = useT();
  const status = useApp((state) => selectRowStatus(state, id));
  const [title, harness, project] = useApp(useShallow((state) => {
    const session = state.sessions[id]?.session;
    const place = sessionProject(state, id);
    return [titleOf(session), session && sessionRuntime(state, session)?.harness, isScratch(place) && !session?.topicOf ? undefined : belongsTo(state, id)];
  }));
  if (status !== "waiting" && status !== "running" && status !== "unread") return null;
  return (
    <button
      type="button" onClick={() => openSession(id)}
      className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <HarnessMark name={harness ?? ""} className="size-icon-toolbar shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="flex shrink-0 items-center gap-2 text-meta text-fg-subtle">
        <StatusMark status={status} />
        {t(statusLabels[status])}
      </span>
      <span className="w-24 shrink-0 truncate text-right text-meta text-fg-subtle @max-[560px]:hidden">{project}</span>
    </button>
  );
}

/** 接着做。开始打字就淡出，位置留着，免得页面跳动。 */
function Continue({ hidden }: { hidden: boolean }) {
  const t = useT();
  const shown = useShownHosts();
  const ids = useApp(useShallow((state) => continueIds(state, shown)));
  if (ids.length === 0) return null;
  return (
    <section
      aria-label={t("home.continue")} inert={hidden}
      className={cn("mx-auto mt-7 w-[min(640px,calc(100%-4rem))] text-fg-body transition-[opacity,transform] @max-[560px]:w-[calc(100%-2rem)]", hidden && "-translate-y-1.5 opacity-0")}
    >
      <h3 className="mb-1.5 px-2.5 text-meta text-fg-subtle">{t("home.continue")}</h3>
      {ids.map((id) => <ContinueRow key={id} id={id} />)}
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
  const agent = key === "$agent";
  const topic = useApp((state) => !!state.draft.topic);
  const showAvatar = useApp((state) => agent && supportsAvatar(draftHost(state)));
  const avatar = useApp((state) => state.draft.avatar);
  const group = useApp((state) => draftGroup(state)?.name);
  // 草稿所在的电脑没勾选显示时，搬到勾选了的电脑上。正在创建的不搬。
  const shown = useShownHosts();
  const [creating] = useDraftCreating();
  const target = useApp((state) => creating || shown.includes(state.draft.hostId) ? undefined : chooseHost(state.hosts, shown, undefined));
  useEffect(() => { if (target) moveDraft(target); }, [target]);
  const [hello] = useState(() => greeting(new Date().getHours()));
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto pt-[max(56px,calc(24vh-34px))] pb-8">
      <div className="mb-7.5 px-8 text-center">
        {showAvatar && (
          <div className="mb-5 flex justify-center">
            <AvatarPicker
              id="draft" avatar={avatar} image={avatar?.type === "image" ? imageUrl(avatar.data) : undefined} size="72px" disabled={creating}
              onPick={(next) => setDraft({ avatar: next })}
            />
          </div>
        )}
        <h2 className="text-page font-medium tracking-[-0.02em] text-fg">
          {t(topic ? "topic.heading" : agent ? "greeting.superAgent" : hello)}
        </h2>
        {(agent || topic) && <p className="mx-auto mt-2 max-w-md text-fg-muted">{t(topic ? "topic.hint" : "greeting.superAgentHint")}</p>}
        {group && <p className="mx-auto mt-2 max-w-md truncate text-fg-muted">{t("group.draft", { name: group })}</p>}
      </div>
      <Composer key={key} />
      {!agent && !topic && <Continue hidden={typing} />}
    </div>
  );
}
