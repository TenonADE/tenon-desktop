import type { PluginManifest } from "@tenonade/protocol";
import { localized, useT } from "@/i18n";
import { contributionRows, restartText } from "@/lib/plugins";

/** 清单的贡献即权限，安装预览和插件详情共用。 */
export function Contributions({ manifest, showHeading = true }: { manifest: PluginManifest; showHeading?: boolean }) {
  const t = useT();
  const rows = contributionRows(manifest);
  return (
    <div className="text-meta">
      {showHeading && <div className="mb-1 font-semibold text-fg-muted">{t("plugin.permissions")}</div>}
      {rows.length ? (
        <ul aria-label={t("plugin.contributionsOf", { name: localized(manifest.name) })} className="flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.label}>
              <span className="text-ui">{row.label}</span>
              {row.detail && <span className="block whitespace-pre-wrap text-fg-muted">{row.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-fg-subtle">{t("plugin.noContributions")}</p>
      )}
      <p className="mt-2 text-fg-muted">{restartText(manifest)}</p>
    </div>
  );
}
