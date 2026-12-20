/** 原生复选框加说明，作为设置里的开关。 */
export function Toggle({ label, description, checked, disabled, onChange }: {
  label: string; description?: string; checked: boolean | undefined; disabled?: boolean; onChange(checked: boolean): void;
}) {
  return (
    <label className="flex items-start gap-2 py-1">
      <input
        type="checkbox" aria-label={label} className="mt-0.5 accent-accent" checked={checked ?? false}
        disabled={disabled || checked === undefined} onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-[13px]">{label}</span>
        {description && <span className="block text-xs text-fg-muted">{description}</span>}
      </span>
    </label>
  );
}
