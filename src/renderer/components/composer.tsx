import { ArrowUp, ChevronDown, RefreshCw, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger,
} from "@/components/ui/menu";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { toggleBinding } from "@/lib/plugins";
import { DISCOVERY_LABEL, discoveryHint, discoveryOf, runtimeDetail } from "@/lib/runtime-status";
import { errorText, refreshRuntime, sendMessage, setDraft, stopTurn } from "@/state/actions";
import { isScratch, runtimeLabel, useApp } from "@/state/store";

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

/** 新会话可选绑定的插件，默认不绑定，代批一律关闭，在会话设置里再打开。 */
function PluginPicker() {
  const supported = useApp((state) => state.features.plugins);
  const plugins = useApp((state) => state.plugins);
  const bound = useApp((state) => state.draft.plugins) ?? [];
  if (!supported || plugins.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" />}>
        {bound.length ? `插件 · ${bound.length}` : "插件"}
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>绑定插件</MenuLabel>
        {plugins.map(({ manifest }) => (
          <MenuCheckboxItem
            key={manifest.id}
            checked={bound.some((item) => item.pluginId === manifest.id)}
            onCheckedChange={(checked) => setDraft({ plugins: toggleBinding(bound, manifest.id, checked) })}
          >
            {manifest.name}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** 输入框：草稿时选择项目、Runtime 和插件；会话运行中时发送按钮变为停止。 */
export function Composer() {
  const [text, setText] = useState("");
  const selectedId = useApp((state) => state.selectedId);
  const connected = useApp((state) => state.connection.status === "open");
  const allProjects = useApp((state) => state.projects);
  // 临时工作区只在侧栏“无项目”下出现，不能当普通项目选。
  const projects = allProjects.filter((project) => !isScratch(project));
  const [refreshing, setRefreshing] = useState(false);
  const runtimes = useApp((state) => state.runtimes);
  const draft = useApp((state) => state.draft);
  const draftRuntime = runtimes.find((runtime) => runtime.id === draft.runtimeId);
  const sessionRuntime = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.runtimeId : undefined));
  const running = useApp((state) => (selectedId ? state.sessions[selectedId]?.activeTurnId !== undefined : false));
  // harness 子 agent 的会话只读，由 harness 驱动。
  const readOnly = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.readOnly === true : false));

  const canSend = connected && text.trim().length > 0 && !running && !readOnly;
  const draftStatus = draftRuntime && discoveryOf(draftRuntime);
  const hint = !selectedId && draftRuntime ? discoveryHint(draftRuntime) : undefined;
  const refresh = async () => {
    if (!draftRuntime) return;
    setRefreshing(true);
    try {
      await refreshRuntime(draftRuntime.id);
    } catch (error) {
      toastError("刷新失败", errorText(error));
    } finally {
      setRefreshing(false);
    }
  };
  const submit = () => {
    if (!canSend) return;
    void sendMessage(text.trim());
    setText("");
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-4">
      {hint && draftStatus && (
        <div role="note" className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-1.5 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">{draftStatus === "failed" ? `探测失败：${hint}` : hint}</span>
          <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? <Spinner /> : <RefreshCw />}刷新
          </Button>
        </div>
      )}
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
          disabled={readOnly || (!!selectedId && !connected)}
          placeholder={readOnly ? "子 agent 会话只读，不能发送消息"
            : selectedId && !connected ? "连接已断开，恢复后才能续聊"
              : selectedId ? "继续对话…" : "描述要做的事，开始一个新会话…"}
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
                label={runtimeLabel(runtimes, draft.runtimeId)
                  + (draftStatus && draftStatus !== "ready" ? ` · ${DISCOVERY_LABEL[draftStatus]}` : "")}
                value={draft.runtimeId}
                options={runtimes.map((runtime) => ({
                  id: runtime.id,
                  name: `${runtime.harness}/${runtime.accountId}`,
                  detail: runtimeDetail(runtime),
                }))}
                onChange={(runtimeId) => setDraft({ runtimeId })}
              />
              <PluginPicker />
            </>
          )}
          <span className="ml-auto flex items-center gap-1 pr-1 text-[11px] text-fg-subtle">
            <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> 换行
          </span>
          {running && selectedId ? (
            <Button variant="secondary" size="icon-sm" aria-label="停止" disabled={!connected} onClick={() => void stopTurn(selectedId)}>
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
