// 插件详情：贡献（即权限）、视图、动作表单、失败原因和重试、跨电脑通道和移除。
// 只渲染清单和 daemon 返回的数据，渲染层不执行任何插件代码。移除只限本机，
// 其他电脑的内置插件在协商到 builtinPlugins 后可以启停、重试和改跨电脑开关，其余只读，视图和动作照常。
import type { PluginAction, PluginActionField, PluginInfo, SetPluginEnabled } from "@tenonade/protocol";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { fieldDefault, pluginPurpose } from "@/lib/plugins";
import {
  errorText, invokePluginAction, loadPluginView, removePlugin, setPluginEnabled, unsubscribePluginView,
} from "@/state/actions";
import { canTogglePlugin, composerHost, isScratch, useApp } from "@/state/store";
import { Contributions } from "./contributions";
import { PluginStatus } from "./plugin-status";

/** 插件视图：原生列表，打开时订阅，收到 PluginViewChanged 后由 actions 重新读取。 */
function PluginView({ pluginId, title }: { pluginId: string; title: string }) {
  const t = useT();
  const hostId = useApp((state) => composerHost(state).id);
  const items = useApp((state) => composerHost(state).pluginViews[pluginId]);

  useEffect(() => {
    void loadPluginView(hostId, pluginId, true);
    return () => unsubscribePluginView(hostId, pluginId);
  }, [hostId, pluginId]);

  return (
    <div className="text-xs">
      <div className="mb-1 text-fg-muted">{t("plugin.viewLabel", { title })}</div>
      {!items ? <p className="text-fg-subtle">{t("plugin.viewLoading")}</p> : items.length === 0 ? <p className="text-fg-subtle">{t("plugin.viewEmpty")}</p> : (
        <ul aria-label={t("plugin.viewOf", { title })} className="flex flex-col gap-1">
          {items.map((item, index) => (
            <li key={index} className="rounded-md bg-sunken px-2 py-1">
              <span className="text-[13px]">{item.title}</span>
              {item.detail && <span className="selectable block whitespace-pre-wrap text-fg-muted">{item.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const inputClass = "h-7 min-w-0 flex-1 rounded-md border border-line bg-sunken px-2 text-xs outline-none focus:border-line-strong";

/** 宿主选择器的候选项来自桌面端已有的任务、项目和已配对电脑。 */
function useSelectorOptions(source: PluginActionField["source"]): { id: string; name: string }[] {
  const hostId = useApp((state) => composerHost(state).id);
  const sessions = useApp((state) => state.sessions);
  const order = useApp((state) => state.sessionOrder);
  const projects = useApp((state) => composerHost(state).projects);
  const peers = useApp((state) => composerHost(state).peers);
  if (source === "session") return order.filter((id) => sessions[id]?.hostId === hostId).map((id) => ({ id, name: sessions[id]?.session?.title || id }));
  if (source === "project") return projects.filter((project) => !isScratch(project)).map(({ id, name }) => ({ id, name }));
  if (source === "peer") return peers.map((peer) => ({ id: peer.peerId, name: peer.name }));
  return [];
}

function Field({ field, value, onChange }: {
  field: PluginActionField; value: string | boolean; onChange(value: string | boolean): void;
}) {
  const t = useT();
  const options = useSelectorOptions(field.type === "selector" ? field.source : undefined);
  if (field.type === "boolean") {
    return <Toggle label={field.title} checked={value === true} onChange={onChange} />;
  }
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-20 shrink-0 truncate text-fg-muted">{field.title}</span>
      {field.type === "text" ? (
        <input aria-label={field.title} className={cn(inputClass, "selectable")} value={value as string}
          onChange={(event) => onChange(event.target.value)} />
      ) : (
        <select aria-label={field.title} className={inputClass} value={value as string}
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

/** 动作表单：只有文本、布尔、枚举和宿主选择器，按清单字段原生渲染。 */
function ActionForm({ pluginId, action }: { pluginId: string; action: PluginAction }) {
  const t = useT();
  const hostId = useApp((state) => composerHost(state).id);
  const [values, setValues] = useState(() => Object.fromEntries(action.fields.map((field) => [field.id, fieldDefault(field)])));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>();
  const ready = action.fields.every((field) => field.type !== "selector" || values[field.id] !== "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(undefined);
    try {
      setResult((await invokePluginAction(hostId, pluginId, action.id, values)).text);
    } catch (error) {
      toastError(t("plugin.actionFailed", { title: action.title }), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={t("plugin.actionLabel", { title: action.title })} onSubmit={(event) => void submit(event)} className="flex flex-col gap-1.5 rounded-md border border-line-subtle p-2">
      {action.fields.map((field) => (
        <Field key={field.id} field={field} value={values[field.id] ?? fieldDefault(field)}
          onChange={(value) => setValues((current) => ({ ...current, [field.id]: value }))} />
      ))}
      <div className="flex items-center gap-2">
        {result !== undefined && <p role="status" className="selectable min-w-0 flex-1 text-xs whitespace-pre-wrap text-fg-muted">{result}</p>}
        <Button type="submit" size="sm" className="ml-auto" disabled={busy || !ready}>
          {busy && <Spinner />}{action.title}
        </Button>
      </div>
    </form>
  );
}

/** 单个插件的详情。移除成功后回到列表。 */
export function PluginDetail({ plugin, local, onBack }: { plugin: PluginInfo; local: boolean; onBack(): void }) {
  const t = useT();
  const { manifest } = plugin;
  const hostId = useApp((state) => composerHost(state).id);
  const canToggle = useApp((state) => canTogglePlugin(composerHost(state), plugin));
  const canAutoBind = useApp((state) => composerHost(state).features.builtinPlugins) && plugin.autoBind !== undefined;
  const [confirm, setConfirm] = useState<"peer" | "remove">();
  const [busy, setBusy] = useState(false);
  const purpose = pluginPurpose(manifest.id);
  const running = plugin.status === "running";
  const actions = manifest.contributes.actions ?? [];

  async function run(title: string, task: () => Promise<unknown>) {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toastError(title, errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const enable = (enabled: boolean, change?: Pick<SetPluginEnabled, "peer" | "autoBind">) =>
    run(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), () => setPluginEnabled(hostId, manifest.id, enabled, change));

  return (
    <div className="mx-auto max-w-[760px] px-6 pt-1 pb-6 @max-[480px]:px-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="min-w-0 truncate text-[20px] leading-7 font-medium tracking-[-0.01em] text-fg">{manifest.name}</h2>
        {plugin.builtin && <Pill>{t("plugin.builtin")}</Pill>}
        <span className="shrink-0 text-xs text-fg-subtle">v{manifest.version}</span>
        <PluginStatus status={plugin.status} />
        {canToggle && (
          <span className="ml-auto flex gap-1">
            {plugin.status === "failed" && (
              <Button size="sm" disabled={busy} onClick={() => void enable(true)}>{t("common.retry")}</Button>
            )}
            {local && !plugin.builtin && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("remove")}>{t("common.remove")}</Button>}
          </span>
        )}
      </div>
      {plugin.error && <p role="alert" className="mt-2 text-xs text-status-error">{plugin.error}</p>}

      {purpose && (
        <section className="mt-4">
          <h3 className="mb-1 text-xs text-fg-muted">{t("pages.purpose")}</h3>
          <p className="text-[13px] text-fg-body">{purpose}</p>
        </section>
      )}

      {canToggle ? (
        <div className="mt-3">
          <Toggle
            label={t("plugin.enable")}
            description={t(plugin.autoBind !== undefined ? "plugin.memoryDesc"
              : plugin.builtin && manifest.contributes.workspaceProvider ? "plugin.mirrorDesc" : "plugin.enableDesc")}
            checked={plugin.enabled}
            disabled={busy}
            onChange={(enabled) => void enable(enabled)}
          />
          {canAutoBind && (
            <Toggle
              label={t("plugin.autoBind")}
              description={t("plugin.autoBindDesc")}
              checked={!!plugin.autoBind}
              disabled={busy || !plugin.enabled}
              onChange={(autoBind) => void enable(true, { autoBind })}
            />
          )}
          {manifest.contributes.peer && (
            <Toggle
              label={t("plugin.peer")}
              description={plugin.peer ? t("plugin.peerMeaning") : t("plugin.peerOffDesc")}
              checked={plugin.peer}
              disabled={busy}
              onChange={(peer) => (peer ? setConfirm("peer") : void enable(plugin.enabled, { peer: false }))}
            />
          )}
        </div>
      ) : (
        manifest.contributes.peer && <p className="mt-3 text-xs text-fg-muted">{t(plugin.peer ? "plugin.peerIsOn" : "plugin.peerIsOff")}</p>
      )}

      <section className="mt-4 border-t border-line-subtle pt-4">
        <Contributions manifest={manifest} />
      </section>
      {manifest.contributes.view && (
        <section className="mt-4 border-t border-line-subtle pt-4">
          {running
            ? <PluginView pluginId={manifest.id} title={manifest.contributes.view.title} />
            : <p className="text-xs text-fg-subtle">{t("plugin.viewNeedsRun", { title: manifest.contributes.view.title })}</p>}
        </section>
      )}
      {running && actions.length > 0 && (
        <section className="mt-4 border-t border-line-subtle pt-4">
          <div className="mb-1.5 text-xs text-fg-muted">{t("plugin.actions")}</div>
          <div className="flex flex-col gap-2">
            {actions.map((action) => <ActionForm key={action.id} pluginId={manifest.id} action={action} />)}
          </div>
        </section>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "peer" ? (
          <DialogPopup title={t("plugin.peerConfirmTitle", { name: manifest.name })} description={t("plugin.peerMeaning")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void enable(plugin.enabled, { peer: true }); }}>{t("plugin.open")}</Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup title={t("plugin.removeTitle", { name: manifest.name })} description={t("plugin.removeDesc")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => {
                setConfirm(undefined);
                void run(t("plugin.removeFailed"), async () => { await removePlugin(manifest.id); onBack(); });
              }}>{t("common.remove")}</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </div>
  );
}
