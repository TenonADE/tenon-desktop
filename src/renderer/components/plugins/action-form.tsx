// 插件动作的表单和按钮，插件页和原生面板共用。
import type { InvokePluginAction, PluginAction, PluginActionField, PluginActionValues } from "@tenonade/protocol";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { inputClass, selectClass } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { fieldDefault } from "@/lib/plugins";
import { errorText, invokePluginAction } from "@/state/actions";
import { isScratch, useApp } from "@/state/store";


/** 宿主选择器的候选项来自桌面端已有的任务、项目和已配对电脑。 */
function useSelectorOptions(hostId: string, source: PluginActionField["source"]): { id: string; name: string }[] {
  const sessions = useApp((state) => state.sessions);
  const order = useApp((state) => state.sessionOrder);
  const projects = useApp((state) => state.hosts[hostId]?.projects) ?? [];
  const peers = useApp((state) => state.hosts[hostId]?.peers) ?? [];
  if (source === "session") return order.filter((id) => sessions[id]?.hostId === hostId).map((id) => ({ id, name: sessions[id]?.session?.title || id }));
  if (source === "project") return projects.filter((project) => !isScratch(project)).map(({ id, name }) => ({ id, name }));
  if (source === "peer") return peers.map((peer) => ({ id: peer.peerId, name: peer.name }));
  return [];
}

function Field({ hostId, field, value, onChange }: {
  hostId: string; field: PluginActionField; value: string | boolean; onChange(value: string | boolean): void;
}) {
  const t = useT();
  const title = localized(field.title);
  const options = useSelectorOptions(hostId, field.type === "selector" ? field.source : undefined);
  if (field.type === "boolean") {
    return <Toggle label={title} checked={value === true} onChange={onChange} />;
  }
  return (
    <label className="flex items-center gap-2 text-meta">
      <span className="w-20 shrink-0 truncate text-fg-muted">{title}</span>
      {field.type === "text" ? (
        <input aria-label={title} className={cn(inputClass, "flex-1")} value={value as string}
          onChange={(event) => onChange(event.target.value)} />
      ) : (
        <select aria-label={title} className={cn(selectClass, "flex-1")} value={value as string}
          onChange={(event) => onChange(event.target.value)}>
          {field.type === "selector" && <option value="">{t("plugin.choose")}</option>}
          {field.type === "enum"
            ? field.options?.map((option) => <option key={option} value={option}>{option}</option>)
            : options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      )}
    </label>
  );
}

interface ActionProps {
  action: PluginAction;
  hostId: string;
  /** 动作针对的条目名，写在确认框里。 */
  subject?: string;
  /** 动作作用的插件、视图、条目和任务。 */
  target: Pick<InvokePluginAction, "pluginId" | "viewId" | "itemId" | "sessionId" | "projectId">;
}

/** 执行一个动作。写了 confirm 的先问用户，返回的 dialog 要放进界面。 */
function useAction({ action, hostId, subject, target }: ActionProps) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>();
  const [asking, setAsking] = useState<PluginActionValues>();
  const title = localized(action.title);

  async function invoke(values: PluginActionValues) {
    setBusy(true);
    setResult(undefined);
    try {
      setResult((await invokePluginAction(hostId, { ...target, actionId: action.id, values })).text);
    } catch (error) {
      toastError(t("plugin.actionFailed", { title }), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return {
    busy, result, title,
    run: (values: PluginActionValues) => action.confirm ? setAsking(values) : void invoke(values),
    dialog: action.confirm && (
      <Dialog open={!!asking} onOpenChange={(open) => { if (!open) setAsking(undefined); }}>
        <DialogPopup title={title} description={<>{subject && <span className="mb-0.5 block font-semibold text-fg">{subject}</span>}{localized(action.confirm)}</>}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button variant="secondary" />}>{t("pages.back")}</DialogClose>
            <Button variant="primary" onClick={() => { setAsking(undefined); void invoke(asking!); }}>{title}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    ),
  };
}

/** 没有字段的动作只是一个按钮，结果在按钮下方另起一行。 */
export function ActionButton(props: ActionProps) {
  const { busy, result, title, run, dialog } = useAction(props);
  return (
    <>
      <Button size="sm" disabled={busy} onClick={() => run({})}>{busy && <Spinner />}{title}</Button>
      {result && <p role="status" className="selectable order-last basis-full text-meta whitespace-pre-wrap text-fg-muted">{result}</p>}
      {dialog}
    </>
  );
}

/** 动作表单：只有文本、布尔、枚举和宿主选择器，按清单字段原生渲染。 */
export function ActionForm({ initial, className, ...props }: ActionProps & { initial?: PluginActionValues; className?: string }) {
  const { action } = props;
  const { busy, result, title, run, dialog } = useAction(props);
  const t = useT();
  const [values, setValues] = useState<PluginActionValues>(() => Object.fromEntries(action.fields.map((field) => [field.id, initial?.[field.id] ?? fieldDefault(field)])));
  const ready = action.fields.every((field) => field.type !== "selector" || values[field.id] !== "");

  function submit(event: FormEvent) {
    event.preventDefault();
    run(values);
  }

  return (
    <form aria-label={t("plugin.actionLabel", { title })} onSubmit={submit} className={cn("flex flex-col gap-1.5 rounded-md bg-sunken p-2.5", className)}>
      {action.fields.map((field) => (
        <Field key={field.id} hostId={props.hostId} field={field} value={values[field.id] ?? fieldDefault(field)}
          onChange={(value) => setValues((current) => ({ ...current, [field.id]: value }))} />
      ))}
      <div className="flex items-center gap-2">
        {result && <p role="status" className="selectable min-w-0 flex-1 text-meta whitespace-pre-wrap text-fg-muted">{result}</p>}
        <Button type="submit" size="sm" className="ml-auto" disabled={busy || !ready}>
          {busy && <Spinner />}{title}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
