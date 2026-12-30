// 只有本机后台服务持有中转密钥。接入设备只需要一次性邀请。
import { DEFAULT_RELAY_URL, normalizeRelayUrl, parseRelayCredential, relayBackup } from "@tenonade/protocol/connection";
import type { RelayStatus, SetRelay } from "@tenonade/protocol";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorCode, errorText, exportRelayKey, getRelayStatus } from "@/state/actions";
import { useApp } from "@/state/store";

type Save = (change: Omit<SetRelay, "type">) => Promise<unknown>;

const STATE_CLASS = { connecting: undefined, online: "text-status-success", stopped: "text-status-error" };

function RelayForm({ saved, modern, busy, save, onClose }: { saved: RelayStatus; modern: boolean; busy: boolean; save: Save; onClose(): void }) {
  const t = useT();
  const savedUrl = saved.url;
  const initialUrl = modern ? (savedUrl ?? DEFAULT_RELAY_URL).replace(/^wss:\/\//, "") : savedUrl ?? "";
  const [url, setUrl] = useState(initialUrl);
  const enrollment = useApp(state => state.hosts.local.features.relayEnrollment);
  const [mode, setMode] = useState<"manual" | "basic" | "auto" | "import">(
    enrollment && (saved.autoIssue || !savedUrl) ? "auto" : !modern || savedUrl && saved.full !== false ? "manual" : "basic",
  );
  const full = mode === "manual";
  const [destination, setDestination] = useState("");
  const reuse = !!savedUrl && saved.full !== false && initialUrl === url.trim();
  const [error, setError] = useState("");
  // 令牌只留在输入框里，提交时取出并清空，不进组件状态。
  const token = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const accessToken = token.current?.value.trim() || undefined;
    if (token.current) token.current.value = "";
    setError("");
    setDestination("");
    try {
      if (mode === "import") {
        const command = parseRelayCredential(accessToken ?? "");
        await save(command);
        onClose();
        return;
      }
      if (modern && full && !accessToken && !reuse) return setError(t("relay.required"));
      if (modern && accessToken && !/^[a-zA-Z0-9_-]{32}$/.test(accessToken)) return setError(t("relay.invalidKey"));
      const address = modern ? normalizeRelayUrl(url) : url.trim();
      await save({ enabled: true, url: address, ...(mode === "auto" ? { autoIssue: true } : modern && { full }), ...(accessToken && { accessToken }) });
      onClose();
    } catch (cause) {
      if (mode === "import") return setError(t(cause instanceof TypeError ? "relay.invalidCredential" : "relay.redeemFailed"));
      setError(cause instanceof TypeError || errorCode(cause) === "InvalidArguments" ? t(modern ? "relay.invalidDomain" : "relay.invalid") : errorText(cause));
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
      {enrollment && <Select label={t("relay.method")} value={mode} disabled={busy}
        onChange={(method: typeof mode) => {
          if (token.current) token.current.value = "";
          setMode(method); setDestination(""); setError("");
        }}
        options={[
          { value: "auto", label: t("relay.auto") },
          { value: "import", label: t("relay.import") },
          { value: "manual", label: t("relay.manual") },
          { value: "basic", label: t("relay.onlyBasic") },
        ]} />}
      {mode === "import" ? <label key="credential" className="flex flex-col gap-1 text-meta text-fg-muted">
        {t("relay.import")}
        <input ref={token} type="password" autoComplete="off" spellCheck={false} className={inputClass} disabled={busy}
          onChange={event => {
            try { setDestination(parseRelayCredential(event.target.value).url!); }
            catch { setDestination(""); }
          }} />
        <span>{destination || t("relay.importHint")}</span>
      </label> : <label key="domain" className="flex flex-col gap-1 text-meta text-fg-muted">
        {t(modern ? "relay.domain" : "relay.url")}
        <input className={inputClass} spellCheck={false} autoComplete="off" placeholder={modern ? "relay.example.com" : "wss://relay.example.com"} value={url}
          onChange={(event) => {
            if (modern && token.current) token.current.value = "";
            setError("");
            setUrl(event.target.value);
          }} />
        {mode === "auto" && <span>{t("relay.autoHint")}</span>}
      </label>}
      {modern && !enrollment && <Toggle label={t("relay.full")} description={t("relay.fullHint")} checked={full}
        disabled={busy} onChange={(next) => { setError(""); setMode(next ? "manual" : "basic"); }} />}
      {full && <label className="flex flex-col gap-1 text-meta text-fg-muted">
        {t(modern ? "relay.key" : "relay.token")}
        <input ref={token} aria-label={t(modern ? "relay.key" : "relay.token")} className={inputClass} type="password" autoComplete="off" />
        <span>{t(reuse ? "relay.tokenSaved" : modern ? "relay.keyHint" : savedUrl ? "relay.tokenChanged" : "relay.tokenNew")}</span>
      </label>}
      {error && <p role="alert" className="text-meta text-status-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onClose}>{t("common.cancel")}</Button>
        <Button size="sm" type="submit" variant="primary" disabled={busy || mode !== "import" && !url.trim()}>{t("relay.save")}</Button>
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

function BackupKey() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => { setCopied(false); setOpen(true); }}>{t("relay.backup")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup title={t("relay.backup")} description={t("relay.backupRisk")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.close")}</DialogClose>
            <Button variant="primary" onClick={async () => {
              try {
                await navigator.clipboard.writeText(relayBackup(await exportRelayKey()));
                setCopied(true);
              } catch { toastError(t("relay.backupFailed")); }
            }}>{t(copied ? "relay.backupCopied" : "relay.copyBackup")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function RelayState({ status: { url, state, reason, tier, keyStatus, remainingBytes } }: { status: RelayStatus }) {
  const t = useT();
  return (
    <div role="status">
      <div className="flex min-w-0 items-center gap-2">
        <span title={url} className="selectable min-w-0 truncate font-mono text-code text-fg-muted">{url}</span>
        {state && <Pill className={STATE_CLASS[state]}>{t(`relay.state.${state}`)}</Pill>}
      </div>
      {state === "online" && tier && (
        <p className="mt-1 text-meta text-fg-muted">
          {t(keyStatus && keyStatus !== "valid" ? `relay.keyStatus.${keyStatus}` : `relay.tier.${tier}`)}
          {tier === "full" && remainingBytes !== undefined && t("relay.remaining", { amount: (remainingBytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 }) })}
        </p>
      )}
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
  const modern = useApp(state => state.hosts.local.features.relayService);
  const enrollment = useApp(state => state.hosts.local.features.relayEnrollment);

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
    if (next && !status?.url && !modern) return setEditing(true);
    try {
      await save({ enabled: next, ...(next && modern && !status?.url && { url: DEFAULT_RELAY_URL, ...(enrollment ? { autoIssue: true } : { full: false }) }) });
    } catch (error) {
      toastError(t("relay.changeFailed"), errorText(error));
      if (errorCode(error) === "RelayTokenRequired") setEditing(true);
    }
  }

  return (
    <div className="border-t border-line-subtle">
      <Toggle label={t("relay.allow")} description={t(modern ? "relay.serviceDesc" : "relay.desc")} checked={enabled} disabled={busy} className="py-3" onChange={(next) => void change(next)} />
      {status && (modern || status.url || editing) && (
        <div className="pt-1 pb-3">
          {editing ? <RelayForm saved={status} modern={modern} busy={busy} save={save} onClose={() => setEditing(false)} /> : (
            <div className="flex flex-col gap-2">
              <RelayState status={status.url ? status : { ...status, url: DEFAULT_RELAY_URL }} />
              <div className="flex flex-wrap gap-2">
                {status.state === "stopped" && <Button size="sm" disabled={busy} onClick={() => void change(true)}>{t("relay.retry")}</Button>}
                <Button size="sm" disabled={busy} onClick={() => setEditing(true)}>{t(modern ? "relay.configure" : "relay.edit")}</Button>
                {enrollment && status.full && <BackupKey />}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
