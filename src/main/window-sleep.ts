import type { BrowserWindow } from "electron";
import { Channels, LOCAL_HOST, type SessionNotification } from "../shared/bridge";
import type { Monitor, StartMonitor, WatchHost } from "../shared/notification-monitor";
import monitorPath from "../renderer/state/notification-monitor?modulePath";
import { connectLink } from "./daemon-link";
import { failureOf, type HostDirectory } from "./hosts";
import { languageState, t } from "./language";

/** 关窗时先接好摘要，再让页面检查一次是否能退出。重开时顺序相反。 */
export class WindowSleep {
  private generation = 0;
  private closing?: BrowserWindow;
  private monitor?: Monitor;
  private abort?: AbortController;
  private saved?: string;
  private waiting = new Set<string>();
  private resumeTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private hosts: () => HostDirectory,
    private notify: (notice: SessionNotification) => void,
    private badge: (count: number) => void,
    private forget: (id: string, deleted?: string[]) => void,
    private wake: () => void,
  ) {}

  close(window: BrowserWindow) {
    this.cancel();
    this.closing = window;
    window.webContents.send(Channels.sleep, ++this.generation);
  }

  cancel() {
    if (!this.closing) return;
    this.closing = undefined;
    if (!this.waiting.size) this.stop();
  }

  private current(window: BrowserWindow, id: number) {
    return this.closing === window && this.generation === id && !window.isDestroyed() && !window.isVisible();
  }

  async prepare(window: BrowserWindow, id: number, hosts: WatchHost[]) {
    if (!this.current(window, id) || this.monitor) return false;
    const known = new Set([LOCAL_HOST, ...this.hosts().list().map(host => host.id)]);
    if (known.size !== hosts.length || !hosts.every(host => known.delete(host.id))) return false;
    const abort = this.abort = new AbortController();
    const { startMonitor } = require(monitorPath) as { startMonitor: StartMonitor };
    const monitor = this.monitor = startMonitor(hosts, {
      language: languageState(),
      open: async (hostId, route, receive, closed) => {
        const link = await connectLink(this.hosts, hostId, route, abort.signal);
        if (!link) return;
        if (abort.signal.aborted) {
          link.close();
          throw new Error(t("main.connectFailed"));
        }
        link.start(receive, closed);
        return link;
      },
      failure: failureOf,
      routes: (hostId, routes, direct) => this.hosts().saveRoutes(hostId, routes, direct),
      notify: this.notify, badge: this.badge, forget: this.forget, wake: this.wake,
    });
    const timeout = setTimeout(() => { if (monitor === this.monitor) this.stop(); }, 10_000);
    const ready = await monitor.ready;
    clearTimeout(timeout);
    if (monitor !== this.monitor) return false;
    if (!ready || !this.current(window, id)) {
      this.stop();
      return false;
    }
    return true;
  }

  commit(window: BrowserWindow, id: number, saved?: string) {
    if (!this.current(window, id)) return;
    if (!saved || !this.monitor?.activate()) {
      this.stop();
      return;
    }
    this.waiting = new Set([LOCAL_HOST, ...this.hosts().list().map(host => host.id)]);
    this.saved = saved;
    this.closing = undefined;
    window.destroy();
  }

  resume() {
    const saved = this.saved;
    this.saved = undefined;
    // 重开后某台电脑可能一直离线，不能让旧连接长期与页面并行重试。
    if (saved) this.resumeTimer = setTimeout(() => this.stop(true), 15_000);
    return saved;
  }

  get resuming() { return this.waiting.size > 0; }

  subscribed(hostId: string) {
    if (this.waiting.delete(hostId) && !this.waiting.size) this.stop(true);
  }

  stop(drain = false) {
    clearTimeout(this.resumeTimer);
    const { abort, monitor } = this;
    this.monitor = undefined;
    this.abort = undefined;
    this.waiting.clear();
    const finish = () => {
      abort?.abort();
      monitor?.stop();
    };
    if (!drain || !monitor) return finish();
    const timeout = setTimeout(finish, 3_000);
    void monitor.drain().finally(() => {
      clearTimeout(timeout);
      finish();
    });
  }
}
