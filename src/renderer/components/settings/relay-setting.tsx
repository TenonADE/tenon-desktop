// 其他设备经用户自建的 relay 连接本机。开关、地址和访问令牌都存在后台服务里。
import type { RelayStatus, SetRelay } from "@tenonade/protocol";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorCode, errorText, getRelayStatus } from "@/state/actions";
import { useApp } from "@/state/store";
import { cardClass } from "./group";

type Save = (change: Omit<SetRelay, "type">) => Promise<unknown>;

const inputClass = "selectable h-button rounded-md border border-line bg-sunken px-2 text-ui text-fg outline-none placeholder:text-fg-subtle focus:border-line-strong";
const STATE_CLASS = { connecting: undefined, online: "text-status-success", stopped: "text-status-error" };

function RelayForm({ savedUrl, busy, save, onClose }: { savedUrl?: string; busy: boolean; save: Save; onClose(): void }) {
  const t = useT();
  const [url, setUrl] = useState(savedUrl ?? "");
  const [error, setError] = useState("");
  // 令牌只留在输入框里，提交时取出并清空，不进组件状态。
  const token = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const accessToken = token.current!.value.trim() || undefined;
    token.current!.value = "";
    setError("");
    try {
      await save({ enabled: true, url: url.trim(), accessToken });
      onClose();
    } catch (cause) {
      setError(errorCode(cause) === "InvalidArguments" ? t("relay.invalid") : errorText(cause));
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
      <label className="flex flex-col gap-1 text-meta text-fg-muted">
        {t("relay.url")}
        <input className={inputClass} spellCheck={false} autoComplete="off" placeholder="wss://relay.example.com" value={url} onChange={(event) => setUrl(event.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-meta text-fg-muted">
        {t("relay.token")}
        <input ref={token} aria-label={t("relay.token")} className={inputClass} type="password" autoComplete="off" />
        <span>{t(!savedUrl ? "relay.tokenNew" : url.trim() === savedUrl ? "relay.tokenSaved" : "relay.tokenChanged")}</span>
      </label>
      {error && <p role="alert" className="text-meta text-status-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={busy || !url.trim()}>{t("relay.save")}</Button>
      </div>
    </form>
  );
}

/** 连接失败时后台服务会一直重试，不报原因。等了一会儿还没连上才提示。 */
function Unreachable() {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, []);
  return slow && <p className="mt-2 text-meta text-status-error">{t("relay.unreachable")}</p>;
}

export function RelayState({ status: { url, state, reason } }: { status: RelayStatus }) {
  const t = useT();
  return (
    <div role="status">
      <div className="flex min-w-0 items-center gap-2">
        <span title={url} className="selectable min-w-0 truncate font-mono text-code">{url}</span>
        {state && <Pill className={STATE_CLASS[state]}>{t(`relay.state.${state}`)}</Pill>}
      </div>
      {state === "connecting" && <Unreachable key={url} />}
      {reason && <p className="mt-2 text-meta text-status-error">{t(`relay.reason.${reason}`)}</p>}
    </div>
  );
}

export function RelaySetting({ busy, save }: { busy: boolean; save: Save }) {
  const t = useT();
  const status = useApp((state) => state.hosts.local.relayStatus);
  const [editing, setEditing] = useState(false);
  const enabled = status?.enabled;

  // 状态没有推送。打开页面时查一次，开启期间定时查询。
  useEffect(() => {
    getRelayStatus().catch((error) => toastError(t("relay.statusFailed"), errorText(error)));
  }, [t]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void getRelayStatus().catch((error) => {
      clearInterval(timer);
      toastError(t("relay.statusFailed"), errorText(error));
    }), 2000);
    return () => clearInterval(timer);
  }, [enabled, t]);

  async function change(next: boolean) {
    if (next && !status?.url) return setEditing(true);
    try {
      await save({ enabled: next });
    } catch (error) {
      toastError(t("relay.changeFailed"), errorText(error));
      if (errorCode(error) === "RelayTokenRequired") setEditing(true);
    }
  }

  return (
    <>
      <Toggle label={t("relay.allow")} description={t("relay.desc")} checked={enabled} disabled={busy} onChange={(next) => void change(next)} />
      {status && (status.url || editing) && (
        <div className={`mt-2 ${cardClass}`}>
          {editing ? <RelayForm savedUrl={status.url} busy={busy} save={save} onClose={() => setEditing(false)} /> : (
            <>
              <RelayState status={status} />
              <div className="mt-3 flex gap-2">
                {status.state === "stopped" && <Button disabled={busy} onClick={() => void change(true)}>{t("relay.retry")}</Button>}
                <Button disabled={busy} onClick={() => setEditing(true)}>{t("relay.edit")}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
