// 设置里的插件页：从本地目录预览并安装，列表里启停、重试、移除和跨机开关，展开后看贡献、视图和动作。
// 只渲染清单和 daemon 返回的数据，渲染层不执行任何插件代码。安装、启停、重试、跨机开关和移除只限本机，
// 连远端主机时插件页只读，视图和动作照常。
import type {
  PluginAction, PluginActionField, PluginInfo, PluginManifest, PluginPreview,
} from "@tenonade/protocol";
import { ChevronRight, FolderOpen, ShieldAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/cn";
import { contributionRows, fieldDefault, pluginStatusLabel, restartText } from "@/lib/plugins";
import {
  errorText, inspectPlugin, installPlugin, invokePluginAction, loadPluginView, removePlugin, setPluginEnabled,
  unsubscribePluginView,
} from "@/state/actions";
import { isScratch, useApp } from "@/state/store";
import { useT } from "@/i18n";

const STATUS_TONE: Record<PluginInfo["status"], string> = {
  disabled: "",
  starting: "text-status-running",
  running: "text-status-success",
  failed: "text-status-error",
};

/** 清单的贡献即权限，预览和详情共用。 */
export function Contributions({ manifest }: { manifest: PluginManifest }) {
  const t = useT();
  const rows = contributionRows(manifest);
  return (
    <div className="text-xs">
      <div className="mb-1 text-fg-muted">{t("plugin.permissions", { restart: restartText(manifest) })}</div>
      {rows.length ? (
        <ul aria-label={t("plugin.contributionsOf", { name: manifest.name })} className="flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.label}>
              <span className="text-[13px]">{row.label}</span>
              {row.detail && <span className="block whitespace-pre-wrap text-fg-muted">{row.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-fg-subtle">{t("plugin.noContributions")}</p>
      )}
    </div>
  );
}

function PreviewDialog({ path, preview, onClose }: { path: string; preview: PluginPreview; onClose(): void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const { manifest } = preview;

  async function install() {
    setBusy(true);
    try {
      await installPlugin(path, preview.digest);
      onClose();
    } catch (error) {
      toastError(t("plugin.installFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup title={t("plugin.installTitle", { name: manifest.name })} description={t("plugin.from", { path })}>
        <div className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
          <div className="text-xs text-fg-muted">
            <div>{t("plugin.entry", { id: manifest.id, version: manifest.version, entry: manifest.entry })}</div>
            <div className="truncate font-mono" title={preview.digest}>{t("plugin.digest", { digest: preview.digest })}</div>
            <div>{t("plugin.estimateBefore")} <span className="text-fg tabular-nums">{preview.estimatedTokens}</span> {t("plugin.estimateAfter")}</div>
          </div>
          <Contributions manifest={manifest} />
          <p className="flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
            <ShieldAlert className="mt-px size-3.5 shrink-0" />
            {t("plugin.trust")}
          </p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
          <Button variant="primary" disabled={busy} onClick={() => void install()}>
            {busy && <Spinner />}{t("common.install")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** 插件视图：原生列表，打开时订阅，收到 PluginViewChanged 后由 actions 重新读取。 */
function PluginView({ pluginId, title }: { pluginId: string; title: string }) {
  const t = useT();
  const items = useApp((state) => state.pluginViews[pluginId]);

  useEffect(() => {
    void loadPluginView(pluginId, true);
    return () => unsubscribePluginView(pluginId);
  }, [pluginId]);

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

/** 宿主选择器的候选项来自桌面端已有的会话、项目和已配对机器。 */
function useSelectorOptions(source: PluginActionField["source"]): { id: string; name: string }[] {
  const sessions = useApp((state) => state.sessions);
  const order = useApp((state) => state.sessionOrder);
  const projects = useApp((state) => state.projects);
  const peers = useApp((state) => state.peers);
  if (source === "session") return order.map((id) => ({ id, name: sessions[id]?.session?.title || id }));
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
  const [values, setValues] = useState(() => Object.fromEntries(action.fields.map((field) => [field.id, fieldDefault(field)])));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>();
  const ready = action.fields.every((field) => field.type !== "selector" || values[field.id] !== "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(undefined);
    try {
      setResult((await invokePluginAction(pluginId, action.id, values)).text);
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

function PluginRow({ plugin, local }: { plugin: PluginInfo; local: boolean }) {
  const t = useT();
  const { manifest } = plugin;
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<"peer" | "remove">();
  const [busy, setBusy] = useState(false);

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
  const enable = (enabled: boolean, peer = plugin.peer) =>
    run(t(enabled ? "plugin.enableFailed" : "plugin.disableFailed"), () => setPluginEnabled(manifest.id, enabled, peer));
  const running = plugin.status === "running";
  const actions = manifest.contributes.actions ?? [];

  return (
    <li aria-label={t("plugin.itemLabel", { name: manifest.name })} className="rounded-lg border border-line p-3">
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label={t(expanded ? "plugin.collapse" : "plugin.expand")} aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          <ChevronRight className={cn("transition-transform", expanded && "rotate-90")} />
        </Button>
        <span className="min-w-0 truncate font-medium">{manifest.name}</span>
        {plugin.builtin && <Pill>{t("plugin.builtin")}</Pill>}
        <span className="shrink-0 text-xs text-fg-subtle">v{manifest.version}</span>
        <Pill className={STATUS_TONE[plugin.status]}>
          {plugin.status === "starting" && <Spinner />}{pluginStatusLabel(plugin.status)}
        </Pill>
        {local && (
          <span className="ml-auto flex gap-1">
            {plugin.status === "failed" && (
              <Button size="sm" disabled={busy} onClick={() => void enable(true)}>{t("common.retry")}</Button>
            )}
            {!plugin.builtin && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("remove")}>{t("common.remove")}</Button>}
          </span>
        )}
      </div>
      {plugin.error && <p role="alert" className="mt-1 ml-8 text-xs text-status-error">{plugin.error}</p>}

      {local ? (
        <div className="ml-6">
          <Toggle
            label={t("plugin.enable")}
            description={t(plugin.autoBind ? "plugin.memoryDesc" : "plugin.enableDesc")}
            checked={plugin.enabled}
            disabled={busy}
            onChange={(enabled) => void enable(enabled)}
          />
          {manifest.contributes.peer && (
            <Toggle
              label={t("plugin.peer")}
              description={plugin.peer ? t("plugin.peerMeaning") : t("plugin.peerOffDesc")}
              checked={plugin.peer}
              disabled={busy}
              onChange={(peer) => (peer ? setConfirm("peer") : void enable(plugin.enabled, false))}
            />
          )}
        </div>
      ) : (
        manifest.contributes.peer && <p className="mt-1 ml-8 text-xs text-fg-muted">{t(plugin.peer ? "plugin.peerIsOn" : "plugin.peerIsOff")}</p>
      )}

      {expanded && (
        <div className="mt-2 ml-8 flex flex-col gap-3 border-t border-line-subtle pt-2">
          <Contributions manifest={manifest} />
          {manifest.contributes.view && (running
            ? <PluginView pluginId={manifest.id} title={manifest.contributes.view.title} />
            : <p className="text-xs text-fg-subtle">{t("plugin.viewNeedsRun", { title: manifest.contributes.view.title })}</p>)}
          {running && actions.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="text-xs text-fg-muted">{t("plugin.actions")}</div>
              {actions.map((action) => <ActionForm key={action.id} pluginId={manifest.id} action={action} />)}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "peer" ? (
          <DialogPopup title={t("plugin.peerConfirmTitle", { name: manifest.name })} description={t("plugin.peerMeaning")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void enable(plugin.enabled, true); }}>{t("plugin.open")}</Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup title={t("plugin.removeTitle", { name: manifest.name })} description={t("plugin.removeDesc")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void run(t("plugin.removeFailed"), () => removePlugin(manifest.id)); }}>{t("common.remove")}</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </li>
  );
}

export function PluginPanel() {
  const t = useT();
  const local = useApp((state) => state.host === null);
  const plugins = useApp((state) => state.plugins);
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<{ path: string; preview: PluginPreview }>();

  async function pick() {
    setPicking(true);
    try {
      const path = await window.tenon?.pickDirectory(t("plugin.pickTitle"));
      if (path) setPreview({ path, preview: await inspectPlugin(path) });
    } catch (error) {
      toastError(t("plugin.previewFailed"), errorText(error));
    } finally {
      setPicking(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {local ? (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-fg-muted">{t("plugin.installHint")}</span>
          <Button size="sm" disabled={picking} onClick={() => void pick()}>
            {picking ? <Spinner /> : <FolderOpen />}{t("plugin.installFromDir")}
          </Button>
        </div>
      ) : (
        <p role="note" className="text-xs text-fg-muted">{t("plugin.readOnlyNote")}</p>
      )}
      {plugins.length ? (
        <ul aria-label={t("plugin.installedList")} className="flex flex-col gap-2">
          {plugins.map((plugin) => <PluginRow key={plugin.manifest.id} plugin={plugin} local={local} />)}
        </ul>
      ) : (
        <p className="text-xs text-fg-subtle">{t("plugin.none")}</p>
      )}
      {preview && <PreviewDialog path={preview.path} preview={preview.preview} onClose={() => setPreview(undefined)} />}
    </div>
  );
}
