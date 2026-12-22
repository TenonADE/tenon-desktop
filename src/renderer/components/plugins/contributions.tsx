import type { PluginManifest } from "@tenonade/protocol";
import { localized, useT } from "@/i18n";
import { contributionRows, restartText } from "@/lib/plugins";

/** 清单的贡献即权限，安装预览和插件详情共用。 */
export function Contributions({ manifest }: { manifest: PluginManifest }) {
  const t = useT();
  const rows = contributionRows(manifest);
  return (
    <div className="text-xs">
      <div className="mb-1 text-fg-muted">{t("plugin.permissions", { restart: restartText(manifest) })}</div>
      {rows.length ? (
        <ul aria-label={t("plugin.contributionsOf", { name: localized(manifest.name) })} className="flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.label}>
              <span className="text-[13px]">{row.label}</span>
              {row.detail && <span className="block whitespace-pre-wrap text-fg-muted">{row.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-fg-subtle">{t("plugin.noContributions")}</p>
      )}
    </div>
  );
}
