// 粘贴一次性邀请的表单。邀请只留在组件状态里，提交后清空，不写日志。
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";

export function PairLinkForm({ label, placeholder, submitLabel, onSubmit }: {
  label?: string;
  placeholder?: string;
  submitLabel: string;
  /** 返回错误文字时留在表单里显示。 */
  onSubmit(link: string): Promise<string | undefined | void>;
}) {
  const t = useT();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    try {
      const failure = await onSubmit(link.trim());
      if (failure) setError(failure);
      else setLink("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (link.trim() && !busy) void submit();
    }}>
      <input
        aria-label={label ?? t("pair.label")} type="password" autoComplete="off" placeholder={placeholder ?? t("pair.placeholder")}
        className="selectable h-9 rounded-md border border-line bg-sunken px-2.5 outline-none placeholder:text-fg-subtle focus:border-line-strong"
        value={link} disabled={busy} onChange={(event) => { setLink(event.target.value); setError(""); }}
      />
      {error && <p role="alert" className="text-meta text-status-error">{error}</p>}
      <Button type="submit" variant="primary" className="self-end" disabled={busy || !link.trim()}>
        {busy && <Spinner />}{busy ? t("pair.busy") : submitLabel}
      </Button>
    </form>
  );
}
