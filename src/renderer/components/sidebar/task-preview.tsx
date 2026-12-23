// 指针在任务行上停留后出现的预览卡。整个列表共用一张，换行时只换内容。
import { PreviewCard } from "@base-ui/react/preview-card";
import { CircleCheck, CircleDashed } from "lucide-react";
import { HarnessMark } from "@/components/harness-mark";
import { ComputerIcon, computerKind } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { excerpt } from "@/lib/text";
import { runHostId, runHostName, sessionProject, sessionRuntime, isScratch, sessionRuntimeLabel, useApp, useRowStatus, useSlice } from "@/state/store";
import { StatusMark, statusLabels } from "./status-slot";

export const previewHandle = PreviewCard.createHandle<string>();

function Status({ id }: { id: string }) {
  const t = useT();
  const status = useRowStatus(id);
  const done = useSlice(id, (slice) => slice.lastTurn !== undefined);
  if (status !== "idle") {
    return <><span className="flex w-4 justify-center"><StatusMark status={status} /></span>{t(statusLabels[status])}</>;
  }
  return done ? <><CircleCheck />{t("sidebar.done")}</> : <><CircleDashed />{t("sidebar.notStarted")}</>;
}

function Preview({ id }: { id: string }) {
  const t = useT();
  const session = useSlice(id, (slice) => slice.session);
  const hostId = useApp((state) => runHostId(state, id));
  const computer = useApp((state) => runHostName(state, id));
  const project = useApp((state) => sessionProject(state, id));
  const agent = useApp((state) => sessionRuntimeLabel(state, id));
  const modelId = session?.config.modelId;
  const model = useApp((state) => session && sessionRuntime(state, session)?.models.find((item) => item.id === modelId)?.label) ?? modelId;
  const reply = useSlice(id, (slice) => {
    const last = slice.items.findLast((item) => item.type === "agentMessage");
    return last?.type === "agentMessage" ? excerpt(last.text) : "";
  });
  return (
    <>
      <div className="flex min-w-0 items-center gap-1.5 text-fg-subtle [&_svg]:size-3.5 [&_svg]:shrink-0">
        <ComputerIcon kind={computerKind(hostId)} />
        <span className="truncate">{computer} · {!project || isScratch(project) ? t("sessions.noProject") : project.name}</span>
      </div>
      <div className="my-1 line-clamp-2 text-[13.5px] font-medium text-fg">{session?.title || t("common.unnamedSession")}</div>
      <div className="flex min-w-0 items-center gap-1.5 text-fg-muted">
        <HarnessMark name={agent} className="size-4 shrink-0" />
        <span className="truncate">{agent}{model && ` · ${model}`}</span>
      </div>
      <div className="mt-2.5 border-t border-line pt-2">
        <div className="flex items-center gap-1.5 text-fg-muted [&>svg]:size-3.5"><Status id={id} /></div>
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
            <PreviewCard.Popup className="w-[340px] origin-(--transform-origin) rounded-xl bg-popover px-3.5 py-3 text-[12.5px] shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              {payload && <Preview id={payload} />}
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      )}
    </PreviewCard.Root>
  );
}
