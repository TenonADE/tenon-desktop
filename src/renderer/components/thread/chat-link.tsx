// 回复里指向其他对话的链接，写作 tenon://delegation/<ID> 或 tenon://session/<ID>。
import { CheckIcon } from "@/components/ui/icons.gen";
import { createContext, useContext, type ReactNode } from "react";
import { StatusMark } from "@/components/sidebar/status-slot";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { needsGrant } from "@/lib/peers";
import type { RowStatus } from "@/lib/row-status";
import { openDelegation, openSession } from "@/state/actions";
import { readSlice, sessionOnline, useApp, useRowStatus, useSlice } from "@/state/store";
import { ThreadContext } from "./scope";

const LINK = /^tenon:\/\/(delegation|session)\/([\w:.~!'()*%-]+)$/;

export function parseChatLink(href: string) {
  const [, kind, id] = LINK.exec(href) ?? [];
  return kind && id ? { kind: kind as "delegation" | "session", id } : undefined;
}

type LinkStatus = Exclude<RowStatus, "idle" | "unread"> | "done" | "cancelled" | "unknown";

const LABELS = {
  waiting: "chatLink.waiting",
  error: "chatLink.error",
  running: "chatLink.running",
  stale: "chatLink.stale",
  background: "chatLink.background",
  starting: "status.starting",
  interrupted: "status.interrupted",
  done: "chatLink.done",
  cancelled: "delegation.cancelled",
  unknown: "delegation.unknown",
} as const;
const TONES: Partial<Record<LinkStatus, string>> = { waiting: "text-status-waiting", error: "text-status-error", done: "text-status-success" };

/** 行内小标签：标题和状态，点击打开。onOpen 省略时还没有可以打开的对话。 */
function Tag({ status, offline, title, onOpen, children }: {
  status: LinkStatus | undefined; offline?: boolean; title: string; onOpen?: (() => void) | undefined; children: ReactNode;
}) {
  const t = useT();
  return (
    <button
      type="button" title={title} disabled={!onOpen} onClick={onOpen} data-offline={offline || undefined}
      className="inline-flex max-w-full items-center gap-2 rounded-full bg-field px-2 text-left align-bottom outline-none enabled:hover:bg-[color-mix(in_srgb,var(--tn-surface-field),var(--tn-text-primary)_7%)] focus-visible:ring-2 focus-visible:ring-focus"
    >
      <span className={cn("min-w-0 truncate", onOpen && "text-link")}>{children}</span>
      {status && (
        <span className={cn("flex shrink-0 items-center gap-1 text-meta text-fg-muted", TONES[status])}>
          {status === "done" ? <CheckIcon aria-hidden className="size-icon-sm" />
            : <StatusMark status={status === "cancelled" || status === "unknown" ? "interrupted" : status} />}
          {t(LABELS[status])}
        </span>
      )}
    </button>
  );
}

function DelegationLink({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const item = useSlice(useContext(ThreadContext).sessionId, ({ items }) =>
    items.find((entry) => entry.type === "delegation" && (entry.delegation.id === id || encodeURIComponent(entry.delegation.id) === id)));
  if (item?.type !== "delegation") return children;
  const { state, childSessionId } = item.delegation;
  const status = item.pending?.length || state === "awaiting_input" || needsGrant(item) ? "waiting"
    : state === "completed" ? "done" : state === "failed" ? "error" : state === "cancelled" || state === "unknown" ? state : "running";
  return <Tag status={status} title={title} onOpen={childSessionId ? () => openDelegation(item) : undefined}>{children}</Tag>;
}

function OpenSessionLink({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const row = useRowStatus(id);
  const ended = useApp(state => !!readSlice(state, id)?.lastTurn);
  const online = useApp((state) => sessionOnline(state, id));
  const status = row === "unread" || row === "idle" ? (ended ? "done" : undefined) : row;
  return <Tag status={status} offline={!online} title={title} onOpen={() => openSession(id)}>{children}</Tag>;
}

/** 其他对话写的原文。委派 ID 只在写它的对话里有效，在这里查会对上别的任务。 */
export const Quoted = createContext(false);

/** 找不到对应的对话时只显示标题。 */
export function ChatLink({ kind, id, ...rest }: { kind: "delegation" | "session"; id: string; title: string; children: ReactNode }) {
  const known = useApp((state) => !!state.sessions[id]?.session);
  const quoted = useContext(Quoted);
  if (kind === "delegation") return quoted ? rest.children : <DelegationLink id={id} {...rest} />;
  return known ? <OpenSessionLink id={id} {...rest} /> : rest.children;
}
