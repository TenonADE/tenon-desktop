import { AtSign, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { Popover, PopoverPopup } from "@/components/composer/popover";
import { ToolButton } from "@/components/composer/tool-button";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { openSession, refreshReferences } from "@/state/actions";
import { setInput, type Input } from "@/state/outbox";
import { composerHost, useApp } from "@/state/store";
import { useT } from "@/i18n";

const empty: Input = { text: "", mentions: [] };

export function mentionAt(text: string, caret: number) {
  const prefix = text.slice(0, caret);
  const start = prefix.lastIndexOf("@");
  if (start < 0 || (start && /[a-zA-Z0-9_.+-]/.test(prefix[start - 1]!))) return;
  const query = prefix.slice(start + 1);
  if (!/[\r\n]/.test(query) && query.length <= 120) return { start, caret, query };
}

/** 一段草稿的编辑：文字、引用查找和按键。文本里的 @ 只负责查找，选中后才附上 ID。onEnter 收到是否按着 ⌘，onTab 只在有建议时传入。 */
export function useMessageInput(key: string, { onEnter, onCycle, onTab }: {
  onEnter(meta: boolean): void; onCycle: (() => void) | undefined; onTab: (() => void) | undefined;
}) {
  const t = useT();
  const enabled = useApp((state) => composerHost(state).features.sessionCollaboration);
  const { text, mentions, attachments } = useApp((state) => composerHost(state).inputs[key]) ?? empty;
  const [lookup, setLookup] = useState<(NonNullable<ReturnType<typeof mentionAt>> & { key: string })>();
  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = enabled && lookup?.key === key;
  const sessions = useApp(useShallow((state) => open ? state.sessionOrder.flatMap((id) => {
    const session = state.sessions[id]?.session;
    return session && state.sessions[id]?.hostId === composerHost(state).id && id !== state.selectedId && !mentions.some((m) => m.id === id) ? [session] : [];
  }) : []));
  const projects = useApp((state) => composerHost(state).projects);
  const query = lookup?.query.trim().toLowerCase() ?? "";
  const options = sessions.filter((s) => s.id.toLowerCase().includes(query) || s.title?.toLowerCase().includes(query));
  const current = Math.min(index, Math.max(0, options.length - 1));

  // 打开页面就能写，有事等确认时焦点留给确认区；已在首页时再点“新任务”也回到输入框。
  useEffect(() => {
    const now = useApp.getState();
    if (!now.selectedId || !now.sessions[now.selectedId]?.pendingRequests.length) ref.current?.focus();
    return useApp.subscribe((state, before) => {
      if (state.draftOpened !== before.draftOpened) ref.current?.focus();
    });
  }, []);
  useEffect(() => { if (open) void refreshReferences(); }, [open]);
  useEffect(() => {
    if (open) document.getElementById("reference-" + current)?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  const change = (value: string, selected = mentions) => {
    setInput(key, { text: value, mentions: selected.filter((m) => value.includes("@" + m.title)), ...(attachments && { attachments }) });
  };
  function search(value: string, caret: number) {
    if (!enabled) return;
    const next = mentionAt(value, caret);
    const selected = next && mentions.some((m) => value.slice(next.start).startsWith("@" + m.title));
    setLookup(next && !selected ? { ...next, key } : undefined);
    setIndex(0);
  }
  /** 不给位置时光标放到末尾。 */
  function focus(position?: number) {
    requestAnimationFrame(() => {
      if (!ref.current) return;
      const at = position ?? ref.current.value.length;
      ref.current.focus();
      ref.current.setSelectionRange(at, at);
    });
  }
  function pick(at: number) {
    const session = options[at];
    if (!lookup || !session) return;
    const title = session.title?.replace(/\s+/g, " ").trim() || session.id;
    const before = text.slice(0, lookup.start) + "@" + title + " ";
    change(before + text.slice(lookup.caret), [...mentions, { id: session.id, title }]);
    setLookup(undefined);
    focus(before.length);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      setLookup(undefined);
    } else if (open && options.length && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(event.key) && !event.shiftKey) {
      event.preventDefault();
      if (event.key === "Enter" || event.key === "Tab") pick(current);
      else setIndex((current + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Tab" && event.shiftKey && onCycle) {
      event.preventDefault();
      onCycle();
    } else if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && onTab) {
      event.preventDefault();
      onTab();
      focus();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      setLookup(undefined);
      onEnter(event.metaKey || event.ctrlKey);
    }
  }

  // 焦点一直留在输入框里，弹层只负责定位：上方放不下时翻到下面。
  const popup = (
    <Popover open={open} onOpenChange={(next) => !next && setLookup(undefined)}>
      <PopoverPopup anchor={box} initialFocus={false} finalFocus={false} aria-label={t("composer.mention")} className="w-(--anchor-width) p-1.5">
        <p className="px-2 py-1 text-xs text-fg-muted">{t("composer.findSession")}</p>
        <div role="listbox" id="references" aria-label={t("composer.mention")} className="max-h-52 overflow-auto">
          {options.length === 0 && <p className="p-2 text-xs text-fg-muted">{t("composer.noMatches")}</p>}
          {options.map((s, at) => (
            <button key={s.id} type="button" role="option" aria-selected={at === current} id={"reference-" + at}
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(at)} title={s.id}
              className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover", at === current && "bg-selected")}>
              <span className="min-w-0 flex-1 truncate">{s.title || t("common.unnamedSession")}</span>
              <span className="max-w-36 truncate text-xs text-fg-muted">{projects.find((p) => p.id === s.projectId)?.name}</span>
              <span className="font-mono text-[11px] text-fg-subtle">{s.id.slice(0, 8)}</span>
            </button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
  const links = mentions.length > 0 && (
    <div className="flex flex-wrap gap-1 px-1 pb-2">
      {mentions.map(({ id, title }) => (
        <span key={id} className="flex max-w-56 items-center gap-1 rounded-md bg-hover pl-2 text-xs text-fg-muted">
          <button type="button" title={id} className="truncate hover:underline" onClick={() => openSession(id)}
            aria-label={t("composer.sessionLink", { title })}>@{title}</button>
          <Button size="icon-sm" variant="ghost" aria-label={t("composer.forgetLink", { title })}
            onClick={() => change(text.replace("@" + title, ""), mentions.filter((m) => m.id !== id))}><X /></Button>
        </span>
      ))}
    </div>
  );
  const trigger = enabled && (
    <Tooltip content={t("composer.mention")}>
      <ToolButton aria-label={t("composer.mention")} className="px-1.5" onClick={() => {
        const caret = ref.current?.selectionStart ?? text.length;
        const start = text.slice(0, caret) + (caret && !/\s$/.test(text.slice(0, caret)) ? " @" : "@");
        const value = start + text.slice(ref.current?.selectionEnd ?? caret);
        change(value);
        search(value, start.length);
        focus(start.length);
      }}><AtSign /></ToolButton>
    </Tooltip>
  );
  return { text, mentions, attachments, focus, box, popup, links, trigger, field: {
    ref, value: text, onKeyDown, onBlur: () => setLookup(undefined),
    "aria-controls": open ? "references" : undefined,
    "aria-activedescendant": open && options.length ? "reference-" + current : undefined,
    onChange: ({ currentTarget: el }: React.ChangeEvent<HTMLTextAreaElement>) => {
      change(el.value);
      search(el.value, el.selectionStart);
    },
    onClick: ({ currentTarget: el }: React.MouseEvent<HTMLTextAreaElement>) => search(el.value, el.selectionStart),
  } };
}
