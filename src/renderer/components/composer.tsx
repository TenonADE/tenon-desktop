import type { Runtime } from "@tenonade/protocol";
import { ArrowUp, ChevronDown, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Menu, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { Pill } from "@/components/ui/pill";
import { sendMessage, setDraft, stopTurn } from "@/state/actions";
import { runtimeLabel, useApp } from "@/state/store";

function discoveryLabel(runtime?: Runtime) {
  if (runtime?.discoveryStatus === "discovering") return " · 探测中";
  if (runtime?.discoveryStatus === "failed") return " · 探测失败";
  return "";
}

function Picker({
  label,
  title,
  value,
  options,
  onChange,
}: {
  label: string;
  title: string;
  value: string | undefined;
  options: { id: string; name: string; detail?: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" />}>
        {label}
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{title}</MenuLabel>
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as string)}>
          {options.map((option) => (
            <MenuRadioItem key={option.id} value={option.id} title={option.detail} closeOnClick>
              {option.name}
              {option.detail && <span className="max-w-60 truncate text-fg-muted">{option.detail}</span>}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** 输入框：草稿时选择项目和 Runtime；会话运行中时发送按钮变为停止。 */
export function Composer() {
  const [text, setText] = useState("");
  const selectedId = useApp((state) => state.selectedId);
  const connected = useApp((state) => state.connection.status === "open");
  const projects = useApp((state) => state.projects);
  const runtimes = useApp((state) => state.runtimes);
  const draft = useApp((state) => state.draft);
  const draftRuntime = runtimes.find((runtime) => runtime.id === draft.runtimeId);
  const sessionRuntime = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.runtimeId : undefined));
  const running = useApp((state) => (selectedId ? state.sessions[selectedId]?.activeTurnId !== undefined : false));
  // harness 子 agent 的会话只读，由 harness 驱动。
  const readOnly = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.readOnly === true : false));

  const canSend = connected && text.trim().length > 0 && !running && !readOnly;
  const submit = () => {
    if (!canSend) return;
    void sendMessage(text.trim());
    setText("");
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-4">
      <div className="rounded-xl border border-line bg-raised shadow-sm focus-within:border-line-strong">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1}
          aria-label="消息"
          disabled={readOnly}
          placeholder={readOnly ? "子 agent 会话只读，不能发送消息" : selectedId ? "继续对话…" : "描述要做的事，开始一个新会话…"}
          className="selectable block max-h-52 min-h-10 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 outline-none [field-sizing:content] placeholder:text-fg-subtle"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          {selectedId ? (
            <Pill>{runtimeLabel(runtimes, sessionRuntime)}</Pill>
          ) : (
            <>
              <Picker
                title="项目"
                label={projects.find((project) => project.id === draft.projectId)?.name ?? "选择项目"}
                value={draft.projectId}
                options={projects}
                onChange={(projectId) => setDraft({ projectId })}
              />
              <Picker
                title="Runtime"
                label={runtimeLabel(runtimes, draft.runtimeId) + discoveryLabel(draftRuntime)}
                value={draft.runtimeId}
                options={runtimes.map((runtime) => ({
                  id: runtime.id,
                  name: `${runtime.harness}/${runtime.accountId}${discoveryLabel(runtime)}`,
                  detail: runtime.discoveryError,
                }))}
                onChange={(runtimeId) => setDraft({ runtimeId })}
              />
            </>
          )}
          <span className="ml-auto flex items-center gap-1 pr-1 text-[11px] text-fg-subtle">
            <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> 换行
          </span>
          {running && selectedId ? (
            <Button variant="secondary" size="icon-sm" aria-label="停止" onClick={() => void stopTurn(selectedId)}>
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button variant="primary" size="icon-sm" aria-label="发送" disabled={!canSend} onClick={submit}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
