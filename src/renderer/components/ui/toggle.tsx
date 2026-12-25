/** 说明在左、开关在右的一行。 */
export function Toggle({ label, description, checked, disabled, onChange }: {
  label: string; description?: string; checked: boolean | undefined; disabled?: boolean; onChange(checked: boolean): void;
}) {
  return (
    <label data-toggle className="flex min-h-row items-center gap-3 border-line-subtle py-1.5 [[data-toggle]+&]:border-t">
      <span className="min-w-0 flex-1">
        <span className="block text-ui">{label}</span>
        {description && <span className="block text-meta text-fg-muted">{description}</span>}
      </span>
      <input
        type="checkbox" aria-label={label} checked={checked ?? false}
        className="switch"
        disabled={disabled || checked === undefined} onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
