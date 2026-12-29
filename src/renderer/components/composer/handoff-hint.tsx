import type { HandoffPreview } from "@tenonade/protocol";
import { ArrowsLeftRightIcon } from "@/components/ui/icons.gen";
import { useEffect, useState } from "react";
import { ContextSections } from "@/components/thread/brief";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { peerName } from "@/lib/remote";
import { compact } from "@/lib/usage";
import { cancelHandoff, errorText, previewHandoff } from "@/state/actions";
import { capitalize, runtimeLabel, sessionHost, switchesInPlace, useApp, useSlice } from "@/state/store";
import { useTarget } from "./target";

/** 会带到新对话的内容，每次打开都重新读。 */
function Preview({ id }: { id: string }) {
  const t = useT();
  const [preview, setPreview] = useState<HandoffPreview>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    previewHandoff(id).then(setPreview, (reason: unknown) => setError(errorText(reason)));
  }, [id]);
  return (
    <DialogPopup
      title={t("handoff.previewTitle")} className="flex max-h-[80vh] w-[min(640px,calc(100vw-48px))] flex-col"
      description={preview && t("handoff.previewHint", { tokens: compact(preview.estimatedTokens) })}
    >
      {error !== undefined ? <p role="alert" className="selectable wrap-break-word text-status-error">{t("handoff.previewFailed", { reason: error })}</p>
        : preview ? <div className="min-h-0 overflow-y-auto"><ContextSections sections={preview.sections} sessionId={id} /></div>
        : <Spinner />}
    </DialogPopup>
  );
}

/** 选了别的 Agent、还没发送时叠在输入框上方的说明。 */
export function HandoffHint({ id, busy }: { id: string; busy: boolean }) {
  const t = useT();
  const handoff = useApp((state) => state.handoffs[id]);
  const { runtime } = useTarget();
  const computer = useApp((state) => {
    const host = sessionHost(state, id);
    return handoff?.remote && host && peerName(handoff.remote.peerId, host.peers, host.remoteRuntimes);
  });
  const inPlace = useApp((state) => switchesInPlace(state, id));
  // 还没说过话的不用整理。更早的消息可能还没读进来。
  const spoken = useSlice(id, ({ items, before }) => !!before || items.some(({ type }) => type === "userMessage" || type === "agentMessage"));
  const [previewing, setPreviewing] = useState(false);
  if (!handoff) return null;
  const harness = runtime ? capitalize(runtime.harness) : runtimeLabel([], handoff.runtimeId);
  const name = computer ? t("handoff.remoteName", { name: harness, computer }) : harness;
  return (
    <div role="status" className="mb-2 flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-raised py-1 pr-2 pl-4 text-meta shadow-card">
      <ArrowsLeftRightIcon aria-hidden className={cn("size-icon shrink-0", busy ? "text-status-waiting" : "text-fg-subtle")} />
      <span className={cn("min-w-0 flex-1", busy ? "text-status-waiting" : "text-fg-muted")}>{t(busy ? "handoff.busy" : !inPlace ? "handoff.hint" : spoken ? "handoff.switch" : "handoff.switchBlank", { name })}</span>
      {!inPlace && <Button size="sm" variant="ghost" onClick={() => setPreviewing(true)}>{t("handoff.preview")}</Button>}
      <Button size="sm" disabled={handoff.sending} onClick={() => cancelHandoff(id)}>{t("common.cancel")}</Button>
      <Dialog open={previewing} onOpenChange={setPreviewing}><Preview id={id} /></Dialog>
    </div>
  );
}
