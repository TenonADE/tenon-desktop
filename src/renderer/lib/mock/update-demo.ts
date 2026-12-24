// 模拟可以远程更新的电脑。按电脑名演示不同情况：名字含 server 的只装后台服务，含 busy 的有任务在跑，
// 含 broken 的新版起不来。
import type { StartUpdate, UpdateRecord, UpdateStatus } from "@tenonade/protocol";
import { newerThan } from "../../../shared/version";
import { commandError, type CommandHandlers, type MockDaemon } from "./mock-daemon";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const DIGEST = "+f635b8ccfa03";
const SIZE = 50_000_000;

export function demoUpdates(name: string, remote: () => MockDaemon) {
  const daemon = { version: "0.2.0-alpha.1" + DIGEST, install: name.includes("server") ? "standalone" : "app" } as const;
  const installed: Omit<UpdateStatus, "type" | "update"> = {
    daemon, ...(daemon.install === "app" && { app: { version: "0.2.0-alpha.1", running: true } }),
  };
  const records = new Map<string, UpdateRecord>();
  let latest: UpdateRecord | undefined;
  const status = (update?: UpdateRecord): UpdateStatus => ({ type: "UpdateStatus", ...installed, ...(update && { update }) });

  async function run({ updateId, component, targetVersion }: StartUpdate) {
    const save = (step: Pick<UpdateRecord, "phase" | "downloadedBytes" | "totalBytes" | "result" | "message">) => {
      latest = { updateId, component, targetVersion, ...step, updatedAt: Date.now() };
      records.set(updateId, latest);
    };
    for (let part = 0; part <= 4; part++) {
      save({ phase: "downloading", downloadedBytes: SIZE * part / 4, totalBytes: SIZE });
      await sleep(500);
    }
    save({ phase: "installing" });
    await sleep(1200);
    save({ phase: "restarting" });
    if (component === "daemon") remote().setOnline(false);
    await sleep(2500);
    if (name.includes("broken")) save({ result: "rolledBack", message: "Daemon did not become ready within 30 seconds" });
    else {
      if (component === "daemon") installed.daemon = { ...daemon, version: targetVersion + DIGEST };
      else installed.app = { version: targetVersion, running: true };
      save({ result: "succeeded" });
    }
    remote().setOnline(true);
  }

  const commands: CommandHandlers = {
    GetUpdateStatus: ({ updateId }) => status(updateId ? records.get(updateId) : latest),
    StartUpdate: (command) => {
      const { updateId, component, targetVersion, interruptTasks } = command;
      const known = records.get(updateId);
      if (known) return status(known);
      if (latest?.phase) return status(latest);
      const current = installed[component];
      if (!current) throw commandError("UpdateUnavailable", "App is not installed");
      const result = !newerThan(targetVersion, current.version) ? "upToDate" : name.includes("busy") && !interruptTasks ? "busy" : undefined;
      if (result) {
        latest = { updateId, component, targetVersion, result, updatedAt: Date.now() };
        records.set(updateId, latest);
      } else void run(command);
      return status(records.get(updateId));
    },
  };
  return { commands, daemon: () => installed.daemon };
}
