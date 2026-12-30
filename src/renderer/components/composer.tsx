import { ArrowUpIcon, InfoIcon, StopIcon } from "@/components/ui/icons.gen";
import { useCallback, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { isImage } from "@/components/attachment";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { toastManager } from "@/components/ui/toast";
import { MAX_ATTACHMENTS } from "@/lib/attachments";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { isLongText } from "@/lib/text";
import { discoveryHint, discoveryLabel, discoveryOf } from "@/lib/runtime-status";
import { modeOf, modesOf, nextMode, withMode } from "@/lib/session-config";
import { changeConfig, inputKey, nativeQuestionToSkip, newDraft, canUseReferences, sendHandoff, sendInput, sendModeOf, stopTurn } from "@/state/actions";
import { attachInput, attachText } from "@/state/attachments";
import { LocalMark } from "./ui/place-icons";
import { askedBatch, hasInput, inputHost } from "@/state/outbox";
import { capitalize, composerHost, isSuperAgent, remotePlace, sessionLive, useApp } from "@/state/store";
import { isBlank } from "@/state/session-reducer";
import { acceptSuggestion, useSuggestion } from "@/state/suggestions";
import { useT } from "@/i18n";
import { AssistantPicker, RefreshButton } from "./composer/assistant-picker";
import { AttachButton, AttachmentList, pastedFiles, useAttach, type UploadStatus } from "./composer/attachments";
import { useDraftCreating } from "./composer/creating";
import { PermissionMenu } from "./composer/permission-menu";
import { Computer, ProjectPicker, TaskProject } from "./composer/place";
import { WorktreePicker } from "./composer/worktree";
import { BackgroundBar } from "./composer/background-bar";
import { QueueTray } from "./composer/queue-tray";
import { UnstartedBar } from "./panels/board-button";
import { NoAssistant, useNoAssistant } from "./composer/no-assistant";
import { useTarget } from "./composer/target";
import { ContextHint, TopicHint } from "./composer/context-hint";
import { HandoffHint } from "./composer/handoff-hint";
import { Usage } from "./composer/usage-button";
import { useMessageInput } from "./session-mentions";


const NOTHING = { text: "", mentions: [] };

/** 新任务还不能发送的原因：选中的 Agent 用不了。 */
function AssistantHint() {
  const t = useT();
  const { runtime } = useTarget();
  const place = useApp(useShallow(({ draft, hosts }) => remotePlace(hosts[draft.hostId]!, draft.runtimeId, draft.remote?.peerId)));
  const hostId = useApp((state) => state.draft.hostId);
  const gone = useApp(({ draft, hosts }) => !!draft.remote && hosts[draft.hostId]!.remoteRuntimesLoaded) && !runtime;
  const failed = runtime && discoveryOf(runtime) === "failed";
  const hint = gone && place ? t("composer.remoteGone", { ...place })
    : failed && place ? t("composer.remoteNotReady", { ...place, status: discoveryLabel("failed") }) : runtime && discoveryHint(runtime, place);
  if (!hint) return null;
  return (
    <div role="note" className="mb-2 flex items-center gap-2 rounded-lg bg-card px-4 py-2 shadow-card text-meta text-fg-muted">
      <span className="min-w-0 flex-1">{failed && !place ? t("composer.probeFailed", { hint }) : hint}</span>
      {runtime && !place && <RefreshButton hostId={hostId} runtimeId={runtime.id} />}
    </div>
  );
}

/** 新任务的项目和 Agent 都定下来才能发。没装、没登录的 Agent 发了也会失败，上方已写明原因。 */
function useDraftReady(): boolean {
  const { runtime } = useTarget();
  const placed = useApp(({ draft: { topic, projectId } }) => !!topic || projectId !== undefined);
  return placed && !!runtime && !["not-installed", "not-logged-in"].includes(discoveryOf(runtime));
}

/** 输入框。里层写字和选 Agent，外层下沿显示在哪做、上下文占用和额度。进行中也能输入：插话，或排到这一轮之后。 */
export function Composer() {
  const t = useT();
  const id = useApp((state) => state.selectedId);
  const key = useApp(inputKey);
  const opening = useApp((state) => !!id && (!state.sessions[id]?.session || !sessionLive(state, id)));
  const connected = useApp((state) => composerHost(state).connection.status === "open");
  const running = useApp((state) => !!id && state.sessions[id]?.activeTurnId !== undefined);
  // harness 子 agent 的会话只读，由 harness 驱动。
  const readOnly = useApp((state) => !!id && state.sessions[id]?.session?.readOnly === true);
  const lookups = useApp((state) => {
    const { sessionCollaboration, inputCommands, fileSearch } = composerHost(state).features;
    return sessionCollaboration && inputCommands && fileSearch;
  });
  const topic = useApp((state) => !id && !!state.draft.topic);
  const asked = useApp((state) => !!id && !!askedBatch(state, id));
  const question = useApp((state) => !!id && !!nativeQuestionToSkip(state, id));
  const agent = useApp((state) => !!id && isSuperAgent(state, id));
  const empty = useApp((state) => {
    const slice = id ? state.sessions[id] : undefined;
    return slice?.stream === "live" && isBlank(slice);
  });
  const topicTitle = useApp((state) => {
    const session = id ? state.sessions[id]?.session : undefined;
    return session?.topicOf && session.title;
  });
  const [creating, trackCreating] = useDraftCreating();
  const { runtime, config } = useTarget();

  // 每个附件自己报告上传状态，还没传完或失败时不能发送。
  const [uploads, setUploads] = useState<Record<string, UploadStatus>>({});
  const onStatus = useCallback((item: string, status: UploadStatus) => setUploads((before) => ({ ...before, [item]: status })), []);
  const states = Object.values(uploads);
  const away = useApp(state => !id ? state.draft.awayFrom?.hostId : undefined);
  const source = useApp(state => away ? state.hosts[away]?.name : undefined);
  const draft = useApp(state => inputHost(state, key)?.inputs[key]);
  const text = draft?.text ?? "";
  const available = useApp(state => !draft || canUseReferences(state, key, draft));
  const project = useApp(state => id ? state.sessions[id]?.session?.projectId : state.draft.projectId);
  const global = useApp(state => {
    const todo = draft?.mentions.find(m => m.card && m.resource === "todo");
    return todo && inputHost(state, key)?.todos?.some(row => row.id === todo.id && !row.projectId);
  });
  const long = isLongText(text);
  const pending = long ? "long.hint" : states.includes("failed") ? "attach.failed" : states.includes("uploading") ? "attach.wait" : undefined;
  const attach = useAttach();

  // 等着交给别的 Agent 时，这一轮没结束就不能发。
  const handoff = useApp((state) => id ? state.handoffs[id] : undefined);
  const held = useApp((state) => !!handoff && sendModeOf(state, id!, NOTHING) !== "send");
  const [picking, setPicking] = useState(false);
  const locked = !!away || creating || !!handoff?.sending;
  const writable = connected && !opening && !readOnly && !locked;
  const missing = useNoAssistant();
  const ready = useDraftReady();
  const canSend = available && writable && !pending && !held && (!!id || (ready && !missing));
  const submit = (queue = false) => {
    if (!canSend || !hasContent) return;
    if (id) return void (handoff ? sendHandoff(id) : sendInput(key, queue));
    trackCreating(sendInput(key));
  };
  const next = runtime && !readOnly ? nextMode(modesOf(runtime), modeOf(config, runtime)) : undefined;
  const suggested = useSuggestion(id);
  const suggestion = writable ? suggested : undefined;
  const input = useMessageInput(key, {
    onEnter: submit, onCycle: next && (() => changeConfig(withMode(next))),
    onTab: id && suggestion ? () => acceptSuggestion(id) : undefined,
    onCommand: (name) => {
      if (name === "new") newDraft();
      else if (name === "stop") void stopTurn(id!);
      else setPicking(true);
    },
  });
  const mode = useApp((state) => id && !handoff ? sendModeOf(state, id, input) : "send");
  const attachments = input.attachments ?? [];
  // 长文字转不成附件的原因。
  const stuck = attach.reason ?? (attachments.length >= MAX_ATTACHMENTS ? t("file.count") : undefined);
  const hasContent = hasInput(input);
  // 附件没传完或失败、等着交接时草稿发不出去，仍要能停止这一轮。
  const stop = running && (!hasContent || !!pending || held || !available);
  const byPath = runtime?.capabilities.imageInput === false && attachments.some(isImage);

  const placeholder = () => {
    if (readOnly) return t("composer.placeholderReadOnly");
    if (!connected) return t(id ? "composer.placeholderOffline" : "composer.placeholderWaiting");
    if (input.card) return t(input.card.resource === "todo" ? "workbench.placeholder" : "notes.placeholder");
    if (topic) return t("topic.placeholderNew");
    if (!id) return t(lookups ? "input.placeholderNew" : "input.placeholderNewPlain");
    if (asked && !handoff) return t("batch.placeholder");
    if (mode === "steer") return t(question ? "input.placeholderQuestion" : "input.placeholderSteer", { key: shortcut("↵") });
    if (mode === "queue") return t("input.placeholderQueue");
    if (agent) return t("topic.agentPlaceholder");
    if (topicTitle) return t("topic.placeholder", { title: topicTitle });
    return t(!empty ? "input.placeholderContinue" : lookups ? "input.placeholderNew" : "input.placeholderNewPlain");
  };
  const action = t(stop ? "composer.stop" : mode === "steer" ? "input.steer" : mode === "queue" ? "input.enqueue" : "composer.send");

  return (
    <div className="tn-col @container w-full shrink-0">
      {/* 任务里和正文栏同宽，左右对齐。 */}
      <div className={cn("tn-lane", id ? "pb-3" : "max-w-179!")}>
        {!id && !missing && <AssistantHint />}
        {id && <ContextHint id={id} />}
        {id && <TopicHint key={`topic:${id}`} id={id} />}
        {id && <QueueTray id={id} />}
        {id && <HandoffHint key={`handoff:${id}`} id={id} busy={held} />}
        <div ref={input.box} className="rounded-xl bg-tray p-1 shadow-card">
          {id && <BackgroundBar key={id} id={id} />}
          {id && <UnstartedBar sessionId={id} />}
          {input.popup}
          {missing && !away && <NoAssistant />}
          <div className={cn("rounded-lg bg-raised p-3 shadow-edge", missing && !away && "hidden")}>
            {input.links}
            {!away && attachments.length > 0 && <AttachmentList inputKey={key} attachments={attachments} onStatus={onStatus} onRemoved={input.focus} />}
            {/* 一直留着这个节点，建议出现时读屏才会念出来。 */}
            <p id="input-suggestion" aria-live="polite" className="sr-only">{suggestion && t("suggest.hint", { text: suggestion })}</p>
            {/* 输入框和建议叠在同一格，建议换行时也能撑开输入区。 */}
            <div className="grid grid-cols-1 *:col-start-1 *:row-start-1">
              <textarea
                {...input.field}
                rows={id ? 1 : 2}
                aria-label={t("composer.messageLabel")}
                aria-describedby={suggestion ? "input-suggestion" : undefined}
                onPaste={(event) => {
                  const files = pastedFiles(event.clipboardData);
                  if (files.length > 0) {
                    event.preventDefault();
                    return attach.add(files);
                  }
                  const pasted = event.clipboardData.getData("text/plain");
                  if (!isLongText(pasted) || stuck || !attachText(key, pasted)) return;
                  event.preventDefault();
                  toastManager.add({ title: t("long.attached"), description: t("long.attachedHint") });
                }}
                disabled={opening || readOnly || !!away}
                readOnly={locked}
                placeholder={placeholder()}
                className={cn("selectable max-h-[min(240px,35vh)] w-full resize-none bg-transparent px-1 text-body text-fg outline-none [field-sizing:content] placeholder:text-fg-subtle", !id && "min-h-11", suggestion && "placeholder:text-transparent")}
              />
              {suggestion && (
                <div aria-hidden data-suggestion className="pointer-events-none flex items-start gap-2 px-1 text-body text-fg-subtle">
                  <span className="line-clamp-2 min-w-0 break-words">{suggestion}</span>
                  <span className="flex h-[1lh] shrink-0 items-center gap-1"><Kbd>Tab</Kbd><span className="text-meta">{t("suggest.accept")}</span></span>
                </div>
              )}
            </div>
            {input.card?.resource === "note" && !locked && <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" className="rounded-full bg-selected" onClick={() => input.fillPrompt(t("notes.summaryPrompt"))}>{t("notes.summarize")}</Button>
              {project && <Button size="sm" className="rounded-full bg-selected" onClick={() => input.fillPrompt(t("notes.applyPrompt"))}>{t("notes.apply")}</Button>}
              <Button size="sm" className="rounded-full bg-selected" onClick={() => input.fillPrompt(t("notes.extractPrompt"))}>{t("notes.extract")}</Button>
            </div>}
            {byPath && (
              <p role="note" className="mt-2 flex items-start gap-1.5 px-1 text-meta text-fg-muted">
                <InfoIcon aria-hidden className="mt-0.5 size-icon shrink-0" />{t("attach.noImages", { name: capitalize(runtime.harness) })}
              </p>
            )}
            {!away && pending && (
              <div className="mt-2 flex items-center gap-2 px-1 text-meta text-fg-muted">
                <p id="input-pending" className="min-w-0 flex-1">{long && stuck ? t("long.stuck", { reason: stuck }) : t(pending)}</p>
                {long && !stuck && <Button size="sm" onClick={() => { attachInput(key); input.focus(); }}>{t("long.convert")}</Button>}
              </div>
            )}
            <div className="mt-3 flex items-center gap-0.5">
              {!away && !readOnly && <AttachButton onAdded={input.focus} />}
              {writable && input.trigger}
              {!readOnly && <PermissionMenu />}
              <span className="flex-1" />
              <AssistantPicker open={picking} onOpenChange={setPicking} />
              <button
                type="button" aria-label={action} title={pending && !stop ? t(pending) : action} aria-describedby={pending && !stop ? "input-pending" : undefined}
                disabled={!connected || (!stop && (!canSend || !hasContent))}
                onClick={() => stop ? void stopTurn(id!) : submit()}
                className={cn(
                  "ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,transform,opacity] focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-raised active:scale-94",
                  stop ? "bg-fg text-raised hover:opacity-90 disabled:opacity-45"
                    : "bg-accent text-accent-fg hover:opacity-90 disabled:bg-field disabled:text-fg-subtle",
                )}
              >
                {locked && !away ? <Spinner /> : stop ? <StopIcon className="size-icon-sm fill-current" /> : <ArrowUpIcon className="size-icon-toolbar" />}
              </button>
            </div>
          </div>
          <div className="mt-1 flex items-center gap-0.5 px-1.5 text-meta">
            <Computer />
            {id || topic ? <TaskProject /> : <ProjectPicker />}
            {!id && !topic && <WorktreePicker />}
            <span className="flex-1" />
            {id && <Usage id={id} />}
          </div>
        </div>
        {away ? <p role="status" className="mt-2 text-center text-meta text-fg-muted">{t("workbench.away", { name: source ?? away })} <LocalMark hostId={away} /></p>
          : !available ? <p role="status" className="mt-2 text-center text-meta text-fg-muted">{t("workbench.unavailable")}</p>
          : global && !id && <p className="mt-2 text-center text-meta text-fg-muted">{t("workbench.assign")}</p>}
      </div>
    </div>
  );
}
