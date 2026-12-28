// 粘贴一次性邀请的表单。邀请只留在组件状态里，提交后清空，不写日志。
import { EyeIcon, EyeSlashIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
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
  const [shown, setShown] = useState(false);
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
      <div className="relative">
        <input
          aria-label={label ?? t("pair.label")} type={shown ? "text" : "password"} autoComplete="off" spellCheck={false} placeholder={placeholder ?? t("pair.placeholder")}
          className={`${inputClass} w-full pr-9`}
          value={link} disabled={busy} onChange={(event) => { setLink(event.target.value); setError(""); }}
        />
        <Button
          variant="ghost" size="icon-sm" aria-label={t(shown ? "pair.hide" : "pair.show")} title={t(shown ? "pair.hide" : "pair.show")}
          onClick={() => setShown(!shown)} className="absolute inset-y-0 right-1 my-auto"
        >
          {shown ? <EyeSlashIcon /> : <EyeIcon />}
        </Button>
      </div>
      {error && <p role="alert" className="text-meta text-status-error">{error}</p>}
      <Button type="submit" variant="primary" className="self-end" disabled={busy || !link.trim()}>
        {busy && <Spinner />}{busy ? t("pair.busy") : submitLabel}
      </Button>
    </form>
  );
}
