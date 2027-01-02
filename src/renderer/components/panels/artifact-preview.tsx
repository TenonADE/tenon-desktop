import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { pageTheme } from "@/lib/artifact-theme";
import { previewImage } from "@/lib/preview-image";
import { useTheme } from "@/theme";

export function useArtifactTheme(artifactId: string | undefined) {
  const [css, setCss] = useState(() => artifactId ? pageTheme() : undefined);
  useEffect(() => {
    if (!artifactId) return;
    const sync = () => setCss(pageTheme());
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", sync);
    const unsubscribe = useTheme.subscribe(sync);
    sync();
    return () => {
      scheme.removeEventListener("change", sync);
      unsubscribe();
    };
  }, [artifactId]);
  return css;
}

export function ArtifactPreview({ hostId, artifactId, version, path, width, height }: {
  hostId: string; artifactId: string; version: number; path: string; width: number; height: number;
}) {
  const t = useT();
  const css = useArtifactTheme(artifactId);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    const source = { source: "artifact", hostId, artifactId, artifactVersion: version, entryPath: path, css } as const;
    void previewImage(source, width, height, controller.signal).then(image => {
      if (controller.signal.aborted) return;
      if (image) url = URL.createObjectURL(image);
      setSrc(url ?? null);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [hostId, artifactId, version, path, css, width, height]);
  if (src) return <img src={src} alt="" draggable={false} className="size-full" />;
  return <div className="grid size-full place-items-center text-meta text-fg-muted">
    {src === null ? t("artifacts.failed") : <Spinner />}
  </div>;
}
