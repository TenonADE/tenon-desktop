import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { shortcut } from "@/lib/shortcuts";
import { discoveryHint, discoveryOf } from "@/lib/runtime-status";
import { modeOf, modesOf, nextMode, withMode } from "@/lib/session-config";
import { changeConfig, inputKey, sendInput, sendModeOf, stopTurn } from "@/state/actions";
import { composerHost, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { AssistantPicker, RefreshButton } from "./composer/assistant-picker";
import { PermissionMenu } from "./composer/permission-menu";
import { Computer, PluginPicker, ProjectPicker, TaskProject } from "./composer/place";
import { QueueTray } from "./composer/queue-tray";
import { useTarget } from "./composer/target";
import { Usage } from "./composer/usage";
import { useMessageInput } from "./session-mentions";

export { Picker } from "./composer/picker";

/** 新任务选中的助手用不了时，说明原因并给刷新按钮。 */
function AssistantHint() {
  const t = useT();
  const { runtime } = useTarget();
  const remote = useApp((state) => !!state.draft.remote);
  const hint = runtime && !remote && discoveryHint(runtime);
  if (!hint) return null;
  return (
    <div role="note" className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-1.5 text-xs text-fg-muted">
      <span className="min-w-0 flex-1">{discoveryOf(runtime) === "failed" ? t("composer.probeFailed", { hint }) : hint}</span>
      <RefreshButton runtimeId={runtime.id} />
    </div>
  );
}

/** 输入框。里层写字和选助手，外层下沿显示在哪做、对话长度和额度。进行中也能输入：插话，或排到这一轮之后。 */
export function Composer() {
  const t = useT();
  const id = useApp((state) => state.selectedId);
  const key = useApp(inputKey);
  const opening = useApp((state) => !!id && !state.sessions[id]?.session);
  const connected = useApp((state) => composerHost(state).connection.status === "open");
  const running = useApp((state) => !!id && state.sessions[id]?.activeTurnId !== undefined);
  // harness 子 agent 的会话只读，由 harness 驱动。
  const readOnly = useApp((state) => !!id && state.sessions[id]?.session?.readOnly === true);
  const collaboration = useApp((state) => composerHost(state).features.sessionCollaboration);
  const [creating, setCreating] = useState(false);
  const { runtime, config } = useTarget();

  const canSend = connected && !opening && !readOnly && !creating;
  const submit = (queue = false) => {
    if (!canSend) return;
    if (id) return void sendInput(key, queue);
    setCreating(true);
    void sendInput(key).finally(() => setCreating(false));
  };
  const next = runtime && !readOnly ? nextMode(modesOf(runtime), modeOf(config, runtime)) : undefined;
  const input = useMessageInput(key, { onEnter: submit, onCycle: next && (() => changeConfig(withMode(next))) });
  const mode = useApp((state) => id ? sendModeOf(state, id, input.mentions.length) : "send");
  const hasText = !!input.text.trim();
  const stop = running && !hasText;

  const placeholder = () => {
    if (readOnly) return t("composer.placeholderReadOnly");
    if (!connected) return t("composer.placeholderOffline");
    if (key === "$agent") return t("composer.superAgentPrompt");
    if (!id) return t(collaboration ? "input.placeholderNew" : "input.placeholderNewPlain");
    if (mode === "steer") return t("input.placeholderSteer", { key: shortcut("↵") });
    return t(mode === "queue" ? "input.placeholderQueue" : "input.placeholderContinue");
  };
  const action = t(stop ? "composer.stop" : mode === "steer" ? "input.steer" : mode === "queue" ? "input.enqueue" : "composer.send");

  return (
    <div className="@container w-full shrink-0">
      {/* 任务里和正文栏 .tn-lane 同宽，左右对齐。 */}
      <div className={cn("mx-auto w-full px-8 @max-[560px]:px-4", id ? "max-w-198 pb-3.5" : "max-w-184")}>
        {!id && <AssistantHint />}
        {id && <QueueTray id={id} />}
        <div ref={input.box} className="rounded-2xl bg-sunken shadow-[0_0_0_0.5px_var(--tn-border-default)]">
          {input.popup}
          <div className="rounded-2xl bg-raised px-2.5 pt-3.5 pb-2.5 shadow-[0_0_0_0.5px_var(--tn-border-strong),0_2px_8px_-4px_rgb(0_0_0/0.25)] transition-shadow focus-within:shadow-[0_0_0_1px_var(--tn-border-strong),0_2px_8px_-4px_rgb(0_0_0/0.25)]">
            {input.links}
            <textarea
              {...input.field}
              rows={2}
              aria-label={t("composer.messageLabel")}
              disabled={opening || readOnly}
              readOnly={creating}
              placeholder={placeholder()}
              className="selectable block max-h-[min(240px,35vh)] min-h-11 w-full resize-none bg-transparent px-1.5 text-sm leading-[1.55] text-fg outline-none [field-sizing:content] placeholder:text-fg-subtle"
            />
            <div className="mt-3 flex items-center gap-0.5">
              {canSend && input.trigger}
              {!readOnly && <PermissionMenu />}
              <span className="flex-1" />
              <AssistantPicker />
              <button
                type="button" aria-label={action} title={action}
                disabled={!connected || (!stop && (!canSend || !hasText))}
                onClick={() => stop ? void stopTurn(id!) : submit()}
                className={cn(
                  "ml-1.5 flex size-7 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,transform,opacity] focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-raised active:scale-94",
                  stop ? "bg-fg text-app hover:opacity-90 disabled:opacity-45"
                    : "bg-accent text-accent-fg hover:opacity-90 disabled:bg-selected disabled:text-fg-subtle",
                )}
              >
                {creating ? <Spinner /> : stop ? <Square className="size-2.5 fill-current" /> : <ArrowUp className="size-4" />}
              </button>
            </div>
          </div>
          <div className="flex h-9 items-center gap-0.5 px-2 text-xs">
            <Computer />
            {id ? <TaskProject id={id} /> : <><ProjectPicker /><PluginPicker /></>}
            <span className="flex-1" />
            {id && <Usage id={id} />}
          </div>
        </div>
      </div>
    </div>
  );
}
