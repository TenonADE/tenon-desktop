// 经已配对的连接更新其他电脑。更新在对方独立进行，这里只发起、查询和显示。
// 每次更新存在本机，断线重连或重开 App 后凭 updateId 接着查，不重复发起。
import type { StartUpdate, UpdateComponent, UpdateRecord, UpdateStatus } from "@tenonade/protocol";
import { RequestError } from "../lib/client";
import { clientFor } from "./connections";
import { LOCAL_HOST, updateHost, useApp, writeStored } from "./store";

export interface Attempt {
  request: Omit<StartUpdate, "type">;
  /** 对方的记录，收到回应前没有。 */
  record?: UpdateRecord;
  /** 没有得到结果的原因：missing 查不到这次更新，other 对方正在进行另一次更新，其余为错误码。 */
  error?: string;
  message?: string;
}

export interface PeerUpdates {
  /** 后台服务的安装方式，离线时据此决定能不能用 SSH 修复。 */
  install?: "app" | "standalone";
  /** 上次查到的版本，不存盘。 */
  status?: UpdateStatus;
  daemon?: Attempt;
  app?: Attempt;
  /** 因为有任务在跑没有更新，等用户决定要不要中断，不存盘。 */
  asking?: UpdateComponent;
}

const components = ["daemon", "app"] as const;
/** 本次打开 App 后发起的更新。没收到回应时只重发这些，不重发上次打开时留下的。 */
const started = new Set<string>();
const syncing = new Set<string>();

const isActive = (attempt?: Attempt) => !!attempt && !attempt.error && !attempt.record?.result;
const updatesOf = (hostId: string): PeerUpdates => useApp.getState().hosts[hostId]?.updates ?? {};

/** 正在更新的组件。对方同一时间只进行一次更新。 */
export const activeComponent = (updates: PeerUpdates) => components.find((component) => isActive(updates[component]));

function change(hostId: string, patch: PeerUpdates) {
  if (!useApp.getState().hosts[hostId]) return;
  updateHost(hostId, ({ updates }) => ({ updates: { ...updates, ...patch } }));
  const { install, daemon, app } = updatesOf(hostId);
  writeStored("updates", hostId, { install, daemon, app });
}

/** 别的设备发起的更新也显示进度，直到得出结果。 */
function follow(hostId: string, record: UpdateRecord) {
  const { updateId, component, targetVersion } = record;
  change(hostId, { [component]: { request: { updateId, component, targetVersion }, record } });
}

function receive(hostId: string, { request }: Attempt, status: UpdateStatus) {
  const { component, updateId } = request;
  const { update } = status;
  if (update?.updateId === updateId) {
    const asking = update.result === "busy" && started.has(updateId);
    return change(hostId, { status, [component]: { request, record: update }, ...(asking && { asking: component }) });
  }
  // 只有发起更新时才会收到别人的记录，查询时查不到就没有记录。
  change(hostId, { status, [component]: { request, error: update ? "other" : "missing" } });
  if (update) follow(hostId, update);
}

/** 连上后和打开设置页时调用：读版本，有没完成的更新就每秒查一次，直到有结果或断线。 */
export async function syncUpdates(hostId: string): Promise<void> {
  const client = clientFor(hostId);
  if (client.daemon?.install) change(hostId, { install: client.daemon.install });
  if (!client.features.remoteUpdate || syncing.has(hostId)) return;
  syncing.add(hostId);
  try {
    const status = await client.request({ type: "GetUpdateStatus" });
    change(hostId, { status });
    if (status.update?.phase && !activeComponent(updatesOf(hostId))) follow(hostId, status.update);
    for (let component; (component = activeComponent(updatesOf(hostId)));) {
      const attempt = updatesOf(hostId)[component]!;
      const { request, record } = attempt;
      const resend = !record && started.has(request.updateId);
      try {
        receive(hostId, attempt, await client.request(resend ? { type: "StartUpdate", ...request } : { type: "GetUpdateStatus", updateId: request.updateId }));
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        const code = error.error.type === "CommandError" ? error.error.code : error.error.type;
        change(hostId, { [component]: { request, error: code, message: error.message } });
        // 不能更新的原因在最新状态里。
        change(hostId, { status: await client.request({ type: "GetUpdateStatus" }) });
      }
      if (activeComponent(updatesOf(hostId))) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } catch {
    // 断线了，重新连上后接着查。
  } finally {
    syncing.delete(hostId);
  }
}

export function startUpdate(hostId: string, component: UpdateComponent, targetVersion: string, interruptTasks = false) {
  if (activeComponent(updatesOf(hostId))) return;
  const updateId = crypto.randomUUID();
  started.add(updateId);
  change(hostId, { asking: undefined, [component]: { request: { updateId, component, targetVersion, ...(interruptTasks && { interruptTasks }) } } });
  void syncUpdates(hostId);
}

export const stopAsking = (hostId: string) => change(hostId, { asking: undefined });

/** 重新检查更新后不再显示之前的结果，进行中的保留。 */
export function clearResults() {
  for (const { id, updates } of Object.values(useApp.getState().hosts)) {
    if (id === LOCAL_HOST) continue;
    change(id, { asking: undefined, daemon: isActive(updates.daemon) ? updates.daemon : undefined, app: isActive(updates.app) ? updates.app : undefined });
  }
}
