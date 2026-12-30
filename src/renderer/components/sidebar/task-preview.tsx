// 指针在任务行上停留后出现的预览卡。整个列表共用一张，换行时只换内容。
import { PreviewCard } from "@base-ui/react/preview-card";
import { useEffect } from "react";
import { CheckCircleIcon, CircleDashedIcon } from "@/components/ui/icons.gen";
import { HarnessMark } from "@/components/harness-mark";
import { HostIcon, HostPlace } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { excerpt } from "@/lib/text";
import { watchSession } from "@/state/actions";
import { belongsTo, readSlice, sessionHost, sessionRuntime, sessionRuntimeLabel, titleOf, useApp, useRowStatus, useSlice } from "@/state/store";
import { CacheInfo } from "./task-cache";
import { StatusMark, statusLabels } from "./status-slot";

export const previewHandle = PreviewCard.createHandle<string>();

function Status({ id }: { id: string }) {
  const t = useT();
  const status = useRowStatus(id);
  const done = useApp(state => !!readSlice(state, id)?.lastTurn);
  if (status !== "idle") {
    return <><span className="flex w-4 justify-center"><StatusMark status={status} /></span>{t(statusLabels[status])}</>;
  }
  return done ? <><CheckCircleIcon />{t("sidebar.done")}</> : <><CircleDashedIcon />{t("sidebar.notStarted")}</>;
}

function Preview({ id }: { id: string }) {
  const session = useSlice(id, (slice) => slice.session);
  const hostId = useApp((state) => sessionHost(state, id)?.id);
  useEffect(() => hostId ? watchSession(id, hostId) : undefined, [hostId, id]);
  const computer = useApp((state) => sessionHost(state, id)?.name);
  const place = useApp((state) => belongsTo(state, id));
  const agent = useApp((state) => sessionRuntimeLabel(state, id));
  const modelId = session?.config.modelId;
  const model = useApp((state) => session && sessionRuntime(state, session)?.models.find((item) => item.id === modelId)?.label) ?? modelId;
  const reply = useSlice(id, (slice) => {
    const last = slice.items.findLast((item) => item.type === "agentMessage");
    return last?.type === "agentMessage" ? excerpt(last.text) : "";
  });
  return (
    <>
      <div className="flex min-w-0 items-center gap-1.5 text-fg-subtle [&_svg]:size-icon [&_svg]:shrink-0">
        <HostIcon hostId={hostId} className="size-icon" />
        <HostPlace hostId={hostId} name={computer ?? ""} rest={` · ${place}`} />
      </div>
      <div className="my-1 line-clamp-2 text-ui font-medium text-fg">{titleOf(session)}</div>
      <div className="flex min-w-0 items-center gap-1.5 text-fg-muted">
        <HarnessMark name={agent} className="size-icon-toolbar shrink-0" />
        <span className="truncate">{agent}{model && ` · ${model}`}</span>
      </div>
      <div className="mt-1 text-fg-subtle tabular-nums"><CacheInfo key={id} id={id} /></div>
      <div className="mt-2.5 border-t border-line pt-2">
        <div className="flex items-center gap-1.5 text-fg-muted [&>svg]:size-icon"><Status id={id} /></div>
        {reply && <p className="mt-1 line-clamp-3 break-words text-fg-subtle">{reply}</p>}
      </div>
    </>
  );
}

export function TaskPreview() {
  return (
    <PreviewCard.Root handle={previewHandle}>
      {({ payload }) => (
        <PreviewCard.Portal>
          <PreviewCard.Positioner side="right" align="start" sideOffset={10} alignOffset={-6} collisionPadding={10} className="z-30">
            <PreviewCard.Popup className="w-[340px] origin-(--transform-origin) rounded-xl border border-line-strong bg-popover px-3.5 py-3 text-ui shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              {payload && <Preview id={payload} />}
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      )}
    </PreviewCard.Root>
  );
}
