// 用户反馈：发送文字和附件，压缩过大的录屏。接口约定见 tenon-feedback 仓库的 docs/api.md。
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { decodeFeedbackSubmission, FEEDBACK_MAX_FILE_BYTES, type FeedbackClient } from "@tenonade/protocol/feedback";
import { app, net, session } from "electron";
import type { CompressResult, FeedbackResult } from "../shared/bridge";

const platforms: Partial<Record<NodeJS.Platform, FeedbackClient["platform"]>> = { darwin: "macos", win32: "windows" };
const systems = { macos: "macOS", windows: "Windows", linux: "Linux", ios: "iOS", android: "Android" };

export function feedbackClient(): FeedbackClient {
  const platform = platforms[process.platform] ?? "linux";
  return { platform, version: app.getVersion(), os: `${systems[platform]} ${process.getSystemVersion()} (${process.arch})` };
}

/** 返回状态码，没连上时抛错。 */
export type Put = (url: string, body: Buffer, progress?: (percent: number) => void) => Promise<number>;

/** 只限制连续没有进展的时间，慢速网络也能传完大文件。 */
const put: Put = (url, body, progress) => new Promise((resolve, reject) => {
  // 默认会话禁用了联网，另用一个跟随系统代理的。
  const request = net.request({
    method: "PUT", url, session: session.fromPartition("tenon-feedback", { cache: false }), credentials: "omit", redirect: "error",
  });
  let sent = 0;
  const idle = setTimeout(() => request.abort(), 30_000);
  const timer = setInterval(() => {
    const { current } = request.getUploadProgress();
    if (!(current > sent)) return;
    sent = current;
    idle.refresh();
    progress?.(Math.min(100, Math.floor(sent * 100 / body.length)));
  }, 200);
  request.on("response", (response) => {
    response.on("data", () => {});
    resolve(response.statusCode);
  });
  request.on("abort", () => reject(new Error("Timed out")));
  request.on("error", reject);
  request.on("close", () => {
    clearTimeout(idle);
    clearInterval(timer);
  });
  request.end(body);
});

/** 没连上或服务出错时用同一个地址重试，服务端按 ID 去重。 */
async function send(path: string, body: Buffer, progress?: (percent: number) => void, request = put, delays = [1000, 3000]): Promise<FeedbackResult> {
  const url = (process.env.TENON_FEEDBACK_URL || "https://feedback.tenon.fans") + "/v1/feedback/" + path;
  for (let attempt = 0; ; attempt++) {
    const status = await request(url, body, progress).catch(() => 0);
    if (status === 200 || status === 201) return { ok: true };
    const again = !status || (status >= 500 && status !== 507);
    if (!again || attempt === delays.length) {
      return { ok: false, reason: !status ? "network" : status === 429 ? "busy" : status === 507 ? "full" : "failed" };
    }
    await sleep(delays[attempt]);
  }
}

export const sendFeedback = (id: string, submission: unknown, request?: Put, delays?: number[]) =>
  send(encodeURIComponent(id), Buffer.from(JSON.stringify(decodeFeedbackSubmission(submission))), undefined, request, delays);

export const sendFeedbackFile = (id: string, fileId: string, data: Uint8Array, progress?: (percent: number) => void, request?: Put, delays?: number[]) =>
  send(`${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, Buffer.from(data), progress, request, delays);

const jobs = new Map<string, { stop: AbortController; done: Promise<unknown> }>();

/** 用系统自带的工具压成 720p。临时文件用完就删。 */
export function compressVideo(id: string, source: string, progress: (percent: number) => void): Promise<CompressResult> {
  const stop = new AbortController();
  const done = (async (): Promise<CompressResult> => {
    const dir = await mkdtemp(join(app.getPath("temp"), "tenon-feedback-"));
    try {
      // 这个预设只能输出 m4v。
      const output = join(dir, "video.m4v");
      const child = spawn("/usr/bin/avconvert", ["--source", source, "--preset", "PresetAppleM4V720pHD", "--output", output, "--progress"], {
        signal: stop.signal, stdio: ["ignore", "pipe", "ignore"],
      });
      child.stdout.on("data", (chunk: Buffer) => {
        const percent = /([\d.]+)% complete/.exec(String(chunk))?.[1];
        if (percent) progress(Math.floor(Number(percent)));
      });
      const code = await new Promise<number | null>((resolve) => {
        child.once("error", () => {});
        child.once("close", resolve);
      });
      if (code !== 0) return "failed";
      if ((await stat(output)).size > FEEDBACK_MAX_FILE_BYTES.video) return "large";
      return await readFile(output);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })().finally(() => jobs.delete(id));
  jobs.set(id, { stop, done });
  return done;
}

export const cancelCompress = (id: string) => jobs.get(id)?.stop.abort();

/** 退出前停掉压缩，等临时文件删完。 */
export async function stopCompress(): Promise<void> {
  const running = [...jobs.values()];
  for (const { stop } of running) stop.abort();
  await Promise.allSettled(running.map(({ done }) => done));
}
