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
import { contributionRows, fieldDefault, PLUGIN_STATUS_LABEL, restartText } from "@/lib/plugins";
import {
  errorText, inspectPlugin, installPlugin, invokePluginAction, loadPluginView, removePlugin, setPluginEnabled,
  unsubscribePluginView,
} from "@/state/actions";
import { isScratch, useApp } from "@/state/store";

const STATUS_TONE: Record<PluginInfo["status"], string> = {
  disabled: "",
  starting: "text-status-running",
  running: "text-status-success",
  failed: "text-status-error",
};

const PEER_MEANING = "开启后，本插件可以经跨机通道与已配对机器上的同一插件互发请求。"
  + "对方也要启用同一插件并打开跨机开关，且对本机的授权须为完全档。插件以你的系统用户运行，没有系统级隔离。";

/** 清单的贡献即权限，预览和详情共用。 */
export function Contributions({ manifest }: { manifest: PluginManifest }) {
  const rows = contributionRows(manifest);
  return (
    <div className="text-xs">
      <div className="mb-1 text-fg-muted">权限（清单声明的贡献）· {restartText(manifest)}</div>
      {rows.length ? (
        <ul aria-label={`${manifest.name} 的贡献`} className="flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.label}>
              <span className="text-[13px]">{row.label}</span>
              {row.detail && <span className="block whitespace-pre-wrap text-fg-muted">{row.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-fg-subtle">没有声明任何贡献。</p>
      )}
    </div>
  );
}

function PreviewDialog({ path, preview, onClose }: { path: string; preview: PluginPreview; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const { manifest } = preview;

  async function install() {
    setBusy(true);
    try {
      await installPlugin(path, preview.digest);
      onClose();
    } catch (error) {
      toastError("安装失败", errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup title={`安装 ${manifest.name}？`} description={`来自 ${path}`}>
        <div className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
          <div className="text-xs text-fg-muted">
            <div>{manifest.id} · v{manifest.version} · 入口 {manifest.entry}</div>
            <div className="truncate font-mono" title={preview.digest}>目录摘要 {preview.digest}</div>
            <div>绑定到会话时估算注入约 <span className="text-fg tabular-nums">{preview.estimatedTokens}</span> tokens</div>
          </div>
          <Contributions manifest={manifest} />
          <p className="flex items-start gap-1 rounded-md bg-status-waiting-surface p-2 text-xs text-status-waiting">
            <ShieldAlert className="mt-px size-3.5 shrink-0" />
            安装即信任：插件以你的系统用户运行，没有系统级隔离。安装后默认停用，跨机开关默认关闭。
          </p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
          <Button variant="primary" disabled={busy} onClick={() => void install()}>
            {busy && <Spinner />}安装
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** 插件视图：原生列表，打开时订阅，收到 PluginViewChanged 后由 actions 重新读取。 */
function PluginView({ pluginId, title }: { pluginId: string; title: string }) {
  const items = useApp((state) => state.pluginViews[pluginId]);

  useEffect(() => {
    void loadPluginView(pluginId, true);
    return () => unsubscribePluginView(pluginId);
  }, [pluginId]);

  return (
    <div className="text-xs">
      <div className="mb-1 text-fg-muted">视图 · {title}</div>
      {!items ? <p className="text-fg-subtle">正在读取…</p> : items.length === 0 ? <p className="text-fg-subtle">暂无内容。</p> : (
        <ul aria-label={`${title} 视图`} className="flex flex-col gap-1">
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
          {field.type === "selector" && <option value="">请选择</option>}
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
      toastError(`${action.title}失败`, errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label={`动作 ${action.title}`} onSubmit={(event) => void submit(event)} className="flex flex-col gap-1.5 rounded-md border border-line-subtle p-2">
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
    run(enabled ? "启用失败" : "停用失败", () => setPluginEnabled(manifest.id, enabled, peer));
  const running = plugin.status === "running";
  const actions = manifest.contributes.actions ?? [];

  return (
    <li aria-label={`插件 ${manifest.name}`} className="rounded-lg border border-line p-3">
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label={expanded ? "收起详情" : "展开详情"} aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          <ChevronRight className={cn("transition-transform", expanded && "rotate-90")} />
        </Button>
        <span className="min-w-0 truncate font-medium">{manifest.name}</span>
        <span className="shrink-0 text-xs text-fg-subtle">v{manifest.version}</span>
        <Pill className={STATUS_TONE[plugin.status]}>
          {plugin.status === "starting" && <Spinner />}{PLUGIN_STATUS_LABEL[plugin.status]}
        </Pill>
        {local && (
          <span className="ml-auto flex gap-1">
            {plugin.status === "failed" && (
              <Button size="sm" disabled={busy} onClick={() => void enable(true)}>重试</Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("remove")}>移除</Button>
          </span>
        )}
      </div>
      {plugin.error && <p role="alert" className="mt-1 ml-8 text-xs text-status-error">{plugin.error}</p>}

      {local ? (
        <div className="ml-6">
          <Toggle
            label="启用"
            description="启用后插件以独立进程运行，绑定它的会话才会注入它的工具和说明。"
            checked={plugin.enabled}
            disabled={busy}
            onChange={(enabled) => void enable(enabled)}
          />
          {manifest.contributes.peer && (
            <Toggle
              label="跨机通道"
              description={plugin.peer ? PEER_MEANING : "默认关闭。打开前会说明含义。"}
              checked={plugin.peer}
              disabled={busy}
              onChange={(peer) => (peer ? setConfirm("peer") : void enable(plugin.enabled, false))}
            />
          )}
        </div>
      ) : (
        manifest.contributes.peer && <p className="mt-1 ml-8 text-xs text-fg-muted">跨机通道{plugin.peer ? "已打开" : "已关闭"}</p>
      )}

      {expanded && (
        <div className="mt-2 ml-8 flex flex-col gap-3 border-t border-line-subtle pt-2">
          <Contributions manifest={manifest} />
          {manifest.contributes.view && (running
            ? <PluginView pluginId={manifest.id} title={manifest.contributes.view.title} />
            : <p className="text-xs text-fg-subtle">启用并运行后可查看“{manifest.contributes.view.title}”视图。</p>)}
          {running && actions.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="text-xs text-fg-muted">动作</div>
              {actions.map((action) => <ActionForm key={action.id} pluginId={manifest.id} action={action} />)}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(undefined); }}>
        {confirm === "peer" ? (
          <DialogPopup title={`打开 ${manifest.name} 的跨机通道？`} description={PEER_MEANING}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void enable(plugin.enabled, true); }}>打开</Button>
            </div>
          </DialogPopup>
        ) : (
          <DialogPopup title={`移除 ${manifest.name}？`} description="停止插件进程并删除安装目录。已绑定的会话之后不再注入它。">
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button variant="secondary" />}>取消</DialogClose>
              <Button variant="primary" onClick={() => { setConfirm(undefined); void run("移除失败", () => removePlugin(manifest.id)); }}>移除</Button>
            </div>
          </DialogPopup>
        )}
      </Dialog>
    </li>
  );
}

export function PluginPanel() {
  const local = useApp((state) => state.host === null);
  const plugins = useApp((state) => state.plugins);
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<{ path: string; preview: PluginPreview }>();

  async function pick() {
    setPicking(true);
    try {
      const path = await window.tenon?.pickDirectory("选择插件目录");
      if (path) setPreview({ path, preview: await inspectPlugin(path) });
    } catch (error) {
      toastError("无法预览插件", errorText(error));
    } finally {
      setPicking(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {local ? (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-fg-muted">从本地目录安装。先预览清单和权限，不会运行插件代码。</span>
          <Button size="sm" disabled={picking} onClick={() => void pick()}>
            {picking ? <Spinner /> : <FolderOpen />}从目录安装…
          </Button>
        </div>
      ) : (
        <p role="note" className="text-xs text-fg-muted">插件只能在该主机本机上安装和启停。这里可以查看插件、视图和使用动作。</p>
      )}
      {plugins.length ? (
        <ul aria-label="已安装的插件" className="flex flex-col gap-2">
          {plugins.map((plugin) => <PluginRow key={plugin.manifest.id} plugin={plugin} local={local} />)}
        </ul>
      ) : (
        <p className="text-xs text-fg-subtle">还没有安装插件。</p>
      )}
      {preview && <PreviewDialog path={preview.path} preview={preview.preview} onClose={() => setPreview(undefined)} />}
    </div>
  );
}
